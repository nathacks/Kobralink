import { EventEmitter } from 'node:events';
import type {
    KobraAxisData,
    KobraFileData,
    KobraInfoData,
    KobraLogger,
    KobraMessage,
    KobraMqttEvents,
    KobraMultiColorBoxData,
    KobraPrintData,
    KobraSkipData,
    PrintStartPayload,
} from '@kobralink/kobra-protocol';
import type { BuildVolume } from '@kobralink/shared';
import { speedFactor } from '../moonraker/speed';

const TIMEOUT_MS = 5000;
const UPLOAD_TIMEOUT_MS = 300_000;
const TERMINAL_HOLD_MS = 15_000;
const SPEED_MODES = [1, 2, 3, 4];
const KLIPPER_TO_KOBRA: Record<string, string> = {
    standby: 'free',
    printing: 'printing',
    paused: 'paused',
    complete: 'finished',
    cancelled: 'canceled',
    error: 'failed',
};
const HOME_AXES: Record<number, string> = { 5: 'G28', 4: 'G28 X Y', 3: 'G28 Z' };
const MOVE_AXES: Record<number, string> = { 1: 'X', 2: 'Y', 3: 'Z' };
export const LIGHT_MACRO = 'KOBRALINK_LIGHT';
export const PRINT_OPTIONS_MACRO = 'KOBRALINK_PRINT_OPTIONS';
const PRINT_OPTION_VARIABLES = ['auto_leveling', 'vibration_compensation', 'flow_calibration'] as const;

export interface MoonrakerTarget {
    host: string;
    port: number;
    apiKey?: string;
}

interface KlipperStatus {
    print_stats?: {
        state?: string;
        filename?: string;
        print_duration?: number;
        filament_used?: number;
        info?: { current_layer?: number | null; total_layer?: number | null };
    };
    virtual_sdcard?: { progress?: number };
    extruder?: { temperature?: number; target?: number };
    heater_bed?: { temperature?: number; target?: number };
    fan?: { speed?: number };
    gcode_move?: { speed_factor?: number };
    motion_report?: { live_position?: number[] };
    toolhead?: { position?: number[]; axis_minimum?: number[]; axis_maximum?: number[] };
    exclude_object?: { excluded_objects?: string[] };
    [macro: `gcode_macro ${string}`]: Record<string, unknown> | undefined;
}

interface MoonrakerFile {
    path: string;
    size?: number;
    modified?: number;
}

export class MoonrakerError extends Error {
    constructor(
        message: string,
        readonly status: number,
    ) {
        super(message);
    }
}

async function moonraker<T>(
    t: MoonrakerTarget,
    method: string,
    path: string,
    body?: unknown,
    timeoutMs = TIMEOUT_MS,
): Promise<T> {
    const form = body instanceof FormData;
    const res = await fetch(`http://${t.host}:${t.port}${path}`, {
        method,
        headers: {
            ...(t.apiKey ? { 'X-Api-Key': t.apiKey } : {}),
            ...(body && !form ? { 'Content-Type': 'application/json' } : {}),
        },
        body: form ? body : body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(timeoutMs),
    });
    const json = (await res.json().catch(() => ({}))) as { result?: T; error?: { message?: string } };
    if (!res.ok) throw new MoonrakerError(json.error?.message ?? `HTTP ${res.status}`, res.status);
    return json.result as T;
}

function queryPath(objects: string[]): string {
    return `/printer/objects/query?${objects.map(encodeURIComponent).join('&')}`;
}

function filePath(name: string): string {
    return name.replace(/^\/+/, '').split('/').map(encodeURIComponent).join('/');
}

export interface MoonrakerPrinterInfo {
    hostname: string;
    version: string;
    buildVolumeMm: BuildVolume | null;
}

export async function detectMoonraker(t: MoonrakerTarget): Promise<MoonrakerPrinterInfo> {
    const info = await moonraker<{ hostname?: string; software_version?: string }>(t, 'GET', '/printer/info');
    const st = await moonraker<{ status: KlipperStatus }>(t, 'GET', queryPath(['toolhead']))
        .then((r) => r.status)
        .catch(() => ({}) as KlipperStatus);
    return {
        hostname: info.hostname ?? '',
        version: info.software_version ?? '',
        buildVolumeMm: buildVolume(st.toolhead?.axis_minimum, st.toolhead?.axis_maximum),
    };
}

export function buildVolume(min: number[] | undefined, max: number[] | undefined): BuildVolume | null {
    if (!min || !max) return null;
    const [x, y, z] = [0, 1, 2].map((i) => Math.round((max[i] ?? 0) - Math.min(0, min[i] ?? 0)));
    return [x, y, z].every((v) => v >= 1 && v <= 2000) ? { x, y, z } : null;
}

export class MoonrakerClient extends EventEmitter<KobraMqttEvents> {
    private online = false;
    private version = '';
    private webcamUrl = '';
    private terminalSince = 0;
    private macros = new Map<string, string>();
    private lastLight = '';

    constructor(
        private readonly target: MoonrakerTarget,
        private readonly log: KobraLogger,
    ) {
        super();
    }

    get connected(): boolean {
        return this.online;
    }

    private async call<T>(method: string, path: string, body?: unknown, timeoutMs?: number): Promise<T> {
        try {
            return await moonraker<T>(this.target, method, path, body, timeoutMs);
        } catch (e) {
            const lost = !(e instanceof MoonrakerError) || e.status === 503;
            if (lost && this.online) {
                this.online = false;
                this.emit('disconnected', (e as Error).message);
            }
            throw e;
        }
    }

    async connect(): Promise<void> {
        const server = await moonraker<{ klippy_state?: string }>(this.target, 'GET', '/server/info');
        if (server.klippy_state !== 'ready') throw new Error(`Klipper ${server.klippy_state ?? 'unknown'}`);
        const info = await detectMoonraker(this.target);
        this.version = info.version;
        this.webcamUrl = await this.findWebcam();
        this.macros = await this.findMacros();
        this.lastLight = '';
        this.online = true;
        this.emit('connected');
    }

    async disconnect(): Promise<void> {
        this.online = false;
    }

    private async findWebcam(): Promise<string> {
        const res = await moonraker<{ webcams?: { stream_url?: string; service?: string; enabled?: boolean }[] }>(
            this.target,
            'GET',
            '/server/webcams/list',
        ).catch(() => ({ webcams: [] }));
        const cams = (res.webcams ?? []).filter((c) => c.stream_url && c.enabled !== false);
        const cam = cams.find((c) => /mjpeg/i.test(c.service ?? '')) ?? cams[0];
        return cam?.stream_url ? new URL(cam.stream_url, `http://${this.target.host}/`).href : '';
    }

    private async findMacros(): Promise<Map<string, string>> {
        const res = await moonraker<{ objects?: string[] }>(this.target, 'GET', '/printer/objects/list').catch(() => ({
            objects: [],
        }));
        const found = new Map<string, string>();
        for (const name of [LIGHT_MACRO, PRINT_OPTIONS_MACRO]) {
            const object = res.objects?.find((o) => o.toLowerCase() === `gcode_macro ${name.toLowerCase()}`);
            if (object) found.set(name, object);
        }
        if (found.size) this.log.info(`Kobralink macros found in Klipper: ${[...found.keys()].join(', ')}`);
        return found;
    }

    private macroObjects(): `gcode_macro ${string}`[] {
        return [...this.macros.values()] as `gcode_macro ${string}`[];
    }

    private macroVars(st: KlipperStatus, name: string): Record<string, unknown> | null {
        const object = this.macros.get(name) as `gcode_macro ${string}` | undefined;
        return object ? (st[object] ?? {}) : null;
    }

    private features(st: KlipperStatus): Record<string, boolean> {
        const options = this.macroVars(st, PRINT_OPTIONS_MACRO) ?? {};
        return {
            light_support: this.macros.has(LIGHT_MACRO),
            auto_leveling_support: 'auto_leveling' in options,
            vibration_compensation_support: 'vibration_compensation' in options,
            flow_calibration_support: 'flow_calibration' in options,
        };
    }

    private reportLight(st: KlipperStatus): void {
        const vars = this.macroVars(st, LIGHT_MACRO);
        if (!vars) return;
        const status = Number(vars.on) ? 1 : 0;
        const brightness = Math.round(Number(vars.brightness) || 0);
        const key = `${status}:${brightness}`;
        if (key === this.lastLight) return;
        this.lastLight = key;
        this.reply('light/report', {
            type: 'light',
            action: 'query',
            state: 'done',
            data: { type: 3, status, brightness },
        });
    }

    private reply<T>(suffix: string, msg: KobraMessage<T>): KobraMessage<T> {
        this.emit('report', suffix, msg);
        return msg;
    }

    private async exec(type: string, action: string, script: string): Promise<KobraMessage> {
        try {
            await this.call('POST', '/printer/gcode/script', { script });
            return { type, action, state: 'done', code: 0, data: null };
        } catch (e) {
            this.log.warn(`${type}/${action} refused by Klipper: ${(e as Error).message}`);
            return this.reply(`${type}/report`, {
                type,
                action,
                state: 'failed',
                code: 1,
                msg: (e as Error).message,
                data: null,
            });
        }
    }

    private async request(type: string, action: string, path: string): Promise<KobraMessage> {
        try {
            await this.call('POST', path);
            return { type, action, state: 'done', code: 0, data: null };
        } catch (e) {
            return { type, action, state: 'failed', code: 1, msg: (e as Error).message, data: null };
        }
    }

    private status(objects: string[]): Promise<KlipperStatus | null> {
        return this.call<{ status: KlipperStatus }>('GET', queryPath(objects))
            .then((r) => r.status)
            .catch((e) => {
                this.log.debug(`objects/query: ${(e as Error).message}`);
                return null;
            });
    }

    private kobraState(klipper: string | undefined): string {
        const state = KLIPPER_TO_KOBRA[klipper ?? ''] ?? 'busy';
        if (!['finished', 'canceled', 'failed'].includes(state)) {
            this.terminalSince = 0;
            return state;
        }
        this.terminalSince ||= Date.now();
        return Date.now() - this.terminalSince > TERMINAL_HOLD_MS ? 'free' : state;
    }

    private project(st: KlipperStatus): KobraPrintData & { state: string } {
        const ps = st.print_stats ?? {};
        const progress = st.virtual_sdcard?.progress ?? 0;
        const duration = ps.print_duration ?? 0;
        return {
            state: this.kobraState(ps.state),
            filename: ps.filename ?? '',
            progress: progress * 100,
            print_time: duration / 60,
            remain_time: progress > 0 ? (duration * (1 - progress)) / progress / 60 : 0,
            taskid: '-1',
            ...(ps.filament_used != null ? { supplies_usage: ps.filament_used } : {}),
            ...(ps.info?.current_layer != null ? { curr_layer: ps.info.current_layer } : {}),
            ...(ps.info?.total_layer != null ? { total_layers: ps.info.total_layer } : {}),
        };
    }

    private speedMode(factor = 1): number {
        return SPEED_MODES.reduce((best, m) =>
            Math.abs(speedFactor(m) - factor) < Math.abs(speedFactor(best) - factor) ? m : best,
        );
    }

    async queryInfo(): Promise<KobraMessage<KobraInfoData> | null> {
        const st = await this.status([
            'print_stats',
            'virtual_sdcard',
            'extruder',
            'heater_bed',
            'fan',
            'gcode_move',
            ...this.macroObjects(),
        ]);
        if (!st) return null;
        this.reportLight(st);
        const project = this.project(st);
        return {
            type: 'info',
            action: 'query',
            state: 'done',
            data: {
                model: 'Klipper',
                version: this.version,
                state: project.state,
                project,
                temp: {
                    curr_nozzle_temp: st.extruder?.temperature ?? 0,
                    target_nozzle_temp: st.extruder?.target ?? 0,
                    curr_hotbed_temp: st.heater_bed?.temperature ?? 0,
                    target_hotbed_temp: st.heater_bed?.target ?? 0,
                },
                fan_speed_pct: Math.round((st.fan?.speed ?? 0) * 100),
                print_speed_mode: this.speedMode(st.gcode_move?.speed_factor),
                features: this.features(st),
                ...(this.webcamUrl ? { urls: { rtspUrl: this.webcamUrl } } : {}),
            },
        };
    }

    async queryPrint(): Promise<KobraMessage<KobraPrintData> | null> {
        const st = await this.status(['print_stats', 'virtual_sdcard']);
        if (!st) return null;
        const { state, ...data } = this.project(st);
        return { type: 'print', action: 'query', state, data };
    }

    async queryMultiColorBox(): Promise<KobraMessage<KobraMultiColorBoxData> | null> {
        return { type: 'multiColorBox', action: 'getInfo', state: 'done', data: { multi_color_box: [] } };
    }

    async queryAxis(): Promise<KobraMessage<KobraAxisData> | null> {
        const st = await this.status(['motion_report', 'toolhead']);
        const [x, y, z] = st?.motion_report?.live_position ?? st?.toolhead?.position ?? [];
        if (x === undefined) return null;
        return this.reply('axis/report', { type: 'axis', action: 'query', state: 'done', data: { x, y, z } });
    }

    queryLight(): void {
        this.lastLight = '';
    }

    queryPeripherals(): void {
        this.reply('peripherie/report', {
            type: 'peripherie',
            action: 'query',
            state: 'done',
            data: { camera: this.webcamUrl ? 1 : 0, udisk: 0, multiColorBox: 0 },
        });
    }

    send(type: string, action: string): void {
        this.log.debug(`${type}/${action} not supported by Klipper, ignored`);
    }

    setLight(on: boolean, brightness = 80): void {
        if (!this.macros.has(LIGHT_MACRO)) {
            this.log.warn(`No ${LIGHT_MACRO} macro in Klipper, light command ignored`);
            return;
        }
        this.lastLight = `${on ? 1 : 0}:${on ? brightness : 0}`;
        void this.exec('light', 'control', `${LIGHT_MACRO} ON=${on ? 1 : 0} BRIGHTNESS=${Math.round(brightness)}`);
    }

    setAmsSlotInfo(): void {}

    feedFilament(): void {}

    setAutoFeed(): void {}

    setDry(): void {}

    async startCamera(): Promise<KobraMessage | null> {
        return { type: 'video', action: 'startCapture', state: this.webcamUrl ? 'done' : 'failed', data: null };
    }

    async stopCamera(): Promise<KobraMessage | null> {
        return null;
    }

    setIdleTemperature(nozzle?: number, bed?: number): void {
        const lines = [
            nozzle !== undefined ? `M104 S${Math.round(nozzle)}` : '',
            bed !== undefined ? `M140 S${Math.round(bed)}` : '',
        ].filter(Boolean);
        if (lines.length) void this.exec('tempature', 'set', lines.join('\n'));
    }

    setPrintingTemperature(_taskid: string, nozzle?: number, bed?: number): void {
        this.setIdleTemperature(nozzle, bed);
    }

    setFan(pct: number): void {
        void this.exec('fan', 'setSpeed', `M106 S${Math.round(Math.min(100, Math.max(0, pct)) * 2.55)}`);
    }

    setPrintSpeedMode(_taskid: string, mode: number): void {
        void this.exec('print', 'update', `M220 S${Math.round(speedFactor(mode) * 100)}`);
    }

    moveAxis(axis: number, moveType: number, distance = 0): Promise<KobraMessage> {
        if (moveType === 2) return this.exec('axis', 'move', HOME_AXES[axis] ?? 'G28');
        const letter = MOVE_AXES[axis];
        if (!letter) return Promise.resolve({ type: 'axis', action: 'move', state: 'failed', code: 1, data: null });
        const mm = (moveType === 1 ? 1 : -1) * Math.abs(distance);
        const feed = letter === 'Z' ? 600 : 3000;
        return this.exec('axis', 'move', `G91\nG1 ${letter}${mm} F${feed}\nG90`);
    }

    disableSteppers(): void {
        void this.exec('axis', 'turnOff', 'M84');
    }

    pausePrint(): Promise<KobraMessage> {
        return this.request('print', 'pause', '/printer/print/pause');
    }

    resumePrint(): Promise<KobraMessage> {
        return this.request('print', 'resume', '/printer/print/resume');
    }

    stopPrint(): Promise<KobraMessage> {
        return this.request('print', 'stop', '/printer/print/cancel');
    }

    async startPrint(payload: PrintStartPayload): Promise<KobraMessage> {
        const options = await this.applyPrintOptions(payload.task_settings);
        if (options?.state === 'failed') return options;
        const file = filePath(payload.filepath ?? payload.filename);
        return this.request('print', 'start', `/printer/print/start?filename=${file}`);
    }

    private async applyPrintOptions(settings: PrintStartPayload['task_settings'] | undefined) {
        const object = this.macros.get(PRINT_OPTIONS_MACRO);
        if (!object || !settings) return null;
        const st = await this.status([object]);
        const vars = st ? this.macroVars(st, PRINT_OPTIONS_MACRO) : null;
        const macro = object.slice('gcode_macro '.length);
        const script = PRINT_OPTION_VARIABLES.filter((v) => vars && v in vars)
            .map((v) => `SET_GCODE_VARIABLE MACRO=${macro} VARIABLE=${v} VALUE=${settings[v] ? 1 : 0}`)
            .join('\n');
        return script ? this.exec('print', 'start', script) : null;
    }

    async uploadFile(filename: string, data: Buffer): Promise<unknown> {
        const form = new FormData();
        form.append('root', 'gcodes');
        form.append('file', new Blob([new Uint8Array(data)]), filename);
        return this.call('POST', '/server/files/upload', form, UPLOAD_TIMEOUT_MS);
    }

    private fileReply(action: string, work: Promise<KobraFileData>): void {
        void work
            .then((data) => this.reply('file/report', { type: 'file', action, state: 'success', code: 200, data }))
            .catch((e) =>
                this.reply('file/report', {
                    type: 'file',
                    action,
                    state: 'failed',
                    code: 500,
                    msg: (e as Error).message,
                    data: {},
                }),
            );
    }

    listLocalFiles(path = '/'): void {
        this.fileReply(
            'listLocal',
            path === '/'
                ? this.call<MoonrakerFile[]>('GET', '/server/files/list?root=gcodes').then((files) => ({
                      records: files
                          .filter((f) => !f.path.includes('/'))
                          .map((f) => ({
                              filename: f.path,
                              size: f.size ?? 0,
                              timestamp: Math.round(f.modified ?? 0),
                          })),
                  }))
                : Promise.resolve({ records: [] }),
        );
    }

    deleteLocalFiles(filenames: string[]): void {
        this.fileReply(
            'deleteBatch',
            Promise.all(filenames.map((f) => this.call('DELETE', `/server/files/gcodes/${filePath(f)}`))).then(
                () => ({}),
            ),
        );
    }

    requestFileDetails(filename: string): void {
        this.fileReply(
            'fileDetails',
            this.thumbnail(filename).then((thumbnail) => ({ filename, file_details: { filename, thumbnail } })),
        );
    }

    private async thumbnail(filename: string): Promise<string> {
        const meta = await this.call<{ thumbnails?: { width?: number; relative_path?: string }[] }>(
            'GET',
            `/server/files/metadata?filename=${filePath(filename)}`,
        ).catch(() => null);
        const best = (meta?.thumbnails ?? [])
            .filter((t) => t.relative_path)
            .sort((a, b) => (b.width ?? 0) - (a.width ?? 0))[0];
        if (!best?.relative_path) return '';
        const dir = filename.includes('/') ? `${filename.slice(0, filename.lastIndexOf('/'))}/` : '';
        const t = this.target;
        const res = await fetch(
            `http://${t.host}:${t.port}/server/files/gcodes/${filePath(dir + best.relative_path)}`,
            {
                headers: t.apiKey ? { 'X-Api-Key': t.apiKey } : {},
                signal: AbortSignal.timeout(TIMEOUT_MS),
            },
        );
        return res.ok ? Buffer.from(await res.arrayBuffer()).toString('base64') : '';
    }

    private async skipReport(action: string): Promise<KobraMessage<KobraSkipData> | null> {
        const st = await this.status(['exclude_object']);
        if (!st) return null;
        const skipped = st.exclude_object?.excluded_objects ?? [];
        return this.reply('skip/report', {
            type: 'skip',
            action,
            state: 'done',
            data: { objects_skip_parts: skipped },
        });
    }

    querySkipObjects(): Promise<KobraMessage<KobraSkipData> | null> {
        return this.skipReport('query_obj');
    }

    async skipObjects(names: string[]): Promise<KobraMessage<KobraSkipData> | null> {
        const st = await this.status(['exclude_object']);
        const done = new Set(st?.exclude_object?.excluded_objects ?? []);
        const script = names
            .filter((n) => !done.has(n))
            .map((n) => `EXCLUDE_OBJECT NAME=${n}`)
            .join('\n');
        if (script) {
            const res = await this.exec('skip', 'start', script);
            if (res.state === 'failed') return res as KobraMessage<KobraSkipData>;
        }
        return this.skipReport('start');
    }
}
