import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { buildVolume, detectMoonraker, MoonrakerClient } from '../src/bridge/moonraker-client';
import { type BridgePrinterConfig, PrinterBridge } from '../src/bridge/printer-bridge';
import type { GcodeService } from '../src/gcode/gcode.service';

interface Call {
    method: string;
    url: string;
    body: string;
    apiKey: string | undefined;
}

const calls: Call[] = [];
const fake = {
    klippy: 'ready',
    printState: 'printing',
    scriptError: '',
    macros: true,
    klippyDown: false,
};

const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
        const url = req.url ?? '';
        const body = Buffer.concat(chunks).toString('utf8');
        calls.push({ method: req.method ?? '', url, body, apiKey: req.headers['x-api-key'] as string | undefined });
        const send = (status: number, payload: unknown) => {
            res.writeHead(status, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify(payload));
        };
        const path = url.split('?')[0];
        if (path === '/server/info') return send(200, { result: { klippy_state: fake.klippy } });
        if (path === '/printer/info')
            return send(200, { result: { hostname: 'voron', software_version: 'v0.12.0', state: 'ready' } });
        if (path === '/server/webcams/list')
            return send(200, {
                result: { webcams: [{ stream_url: '/webcam/?action=stream', service: 'mjpegstreamer' }] },
            });
        if (path === '/printer/objects/list') {
            const macros = fake.macros ? ['gcode_macro KOBRALINK_LIGHT', 'gcode_macro kobralink_print_options'] : [];
            return send(200, { result: { objects: ['print_stats', 'gcode_macro PRINT_START', ...macros] } });
        }
        if (path === '/printer/objects/query') {
            if (fake.klippyDown) return send(503, { error: { code: 503, message: 'Klippy Disconnected' } });
            return send(200, {
                result: {
                    status: {
                        print_stats: {
                            state: fake.printState,
                            filename: 'cube.gcode',
                            print_duration: 600,
                            filament_used: 1234.5,
                            info: { current_layer: 12, total_layer: 100 },
                        },
                        virtual_sdcard: { progress: 0.25 },
                        extruder: { temperature: 214.6, target: 215 },
                        heater_bed: { temperature: 59.8, target: 60 },
                        fan: { speed: 0.5 },
                        gcode_move: { speed_factor: 1.3 },
                        motion_report: { live_position: [10.5, 20.25, 1.2, 0] },
                        toolhead: { axis_minimum: [-5, 0, 0, 0], axis_maximum: [300, 300, 280, 0] },
                        exclude_object: { excluded_objects: ['PART_A'] },
                        'gcode_macro KOBRALINK_LIGHT': { on: 1, brightness: 70 },
                        'gcode_macro kobralink_print_options': { auto_leveling: 0, flow_calibration: 0 },
                    },
                },
            });
        }
        if (path === '/printer/gcode/script') {
            if (fake.scriptError) return send(400, { error: { code: 400, message: fake.scriptError } });
            return send(200, { result: 'ok' });
        }
        if (path.startsWith('/printer/print/')) return send(200, { result: 'ok' });
        if (path === '/server/files/upload') return send(201, { result: { item: { path: 'cube.gcode' } } });
        if (path === '/server/files/list')
            return send(200, {
                result: [
                    { path: 'cube.gcode', size: 1200, modified: 1700000000.5 },
                    { path: 'sub/other.gcode', size: 10, modified: 1 },
                ],
            });
        send(404, { error: { message: 'Not Found' } });
    });
});

let port = 0;
const target = () => ({ host: '127.0.0.1', port, apiKey: 'secret' });
const quiet = { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} };
const scripts = () => calls.filter((c) => c.url === '/printer/gcode/script').map((c) => JSON.parse(c.body).script);
const until = async (ok: () => boolean) => {
    for (let i = 0; i < 100 && !ok(); i++) await new Promise((r) => setTimeout(r, 20));
};

beforeAll(async () => {
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    port = (server.address() as AddressInfo).port;
});

afterAll(() => {
    server.close();
});

beforeEach(() => {
    calls.length = 0;
    fake.klippy = 'ready';
    fake.printState = 'printing';
    fake.scriptError = '';
    fake.macros = true;
    fake.klippyDown = false;
});

describe('MoonrakerClient', () => {
    it('refuses to connect while Klipper is not ready', async () => {
        fake.klippy = 'shutdown';
        const c = new MoonrakerClient(target(), quiet);
        await expect(c.connect()).rejects.toThrow('Klipper shutdown');
        expect(c.connected).toBe(false);
    });

    it('translates Klipper status into a Kobra info report and sends the API key', async () => {
        const c = new MoonrakerClient(target(), quiet);
        await c.connect();
        const info = await c.queryInfo();
        expect(info?.data).toMatchObject({
            version: 'v0.12.0',
            state: 'printing',
            temp: { curr_nozzle_temp: 214.6, target_nozzle_temp: 215, curr_hotbed_temp: 59.8, target_hotbed_temp: 60 },
            fan_speed_pct: 50,
            print_speed_mode: 3,
            urls: { rtspUrl: 'http://127.0.0.1/webcam/?action=stream' },
            project: { filename: 'cube.gcode', progress: 25, print_time: 10, remain_time: 30, curr_layer: 12 },
        });
        expect(calls.every((call) => call.apiKey === 'secret')).toBe(true);
    });

    it('reports a finished print, then idle once the hold is over', async () => {
        fake.printState = 'complete';
        const c = new MoonrakerClient(target(), quiet);
        expect((await c.queryPrint())?.state).toBe('finished');
        (c as unknown as { terminalSince: number }).terminalSince = Date.now() - 60_000;
        expect((await c.queryPrint())?.state).toBe('free');
        fake.printState = 'printing';
        expect((await c.queryPrint())?.state).toBe('printing');
    });

    it('turns Kobra commands into G-code', async () => {
        const c = new MoonrakerClient(target(), quiet);
        c.setIdleTemperature(200, 60);
        c.setFan(100);
        c.setPrintSpeedMode('-1', 1);
        await c.moveAxis(1, 0, 10);
        await c.moveAxis(3, 2);
        c.disableSteppers();
        await until(() => scripts().length === 6);
        expect(scripts()).toEqual([
            'M104 S200\nM140 S60',
            'M106 S255',
            'M220 S50',
            'G91\nG1 X-10 F3000\nG90',
            'G28 Z',
            'M84',
        ]);
    });

    it('reports a G-code refusal as a failed Kobra report', async () => {
        fake.scriptError = 'Must home axis first';
        const c = new MoonrakerClient(target(), quiet);
        const reports: string[] = [];
        c.on('report', (suffix, msg) => reports.push(`${suffix}:${msg.state}:${msg.msg}`));
        const res = await c.moveAxis(2, 1, 5);
        expect(res).toMatchObject({ state: 'failed', msg: 'Must home axis first' });
        expect(reports).toEqual(['axis/report:failed:Must home axis first']);
    });

    it('uploads, starts, pauses and cancels through the Moonraker print API', async () => {
        const c = new MoonrakerClient(target(), quiet);
        await c.uploadFile('cube.gcode', Buffer.from('G28\n'));
        const upload = calls.find((call) => call.url === '/server/files/upload');
        expect(upload?.body).toContain('filename="cube.gcode"');
        expect(upload?.body).toContain('G28');
        const start = await c.startPrint({ filename: 'my cube.gcode', filepath: null } as never);
        expect(start).toMatchObject({ state: 'done', code: 0 });
        await c.pausePrint();
        await c.stopPrint();
        expect(calls.map((call) => call.url)).toContain('/printer/print/start?filename=my%20cube.gcode');
        expect(calls.map((call) => call.url)).toContain('/printer/print/pause');
        expect(calls.map((call) => call.url)).toContain('/printer/print/cancel');
    });

    it('lists root files as a Kobra file report and excludes objects not yet skipped', async () => {
        const c = new MoonrakerClient(target(), quiet);
        const reports: unknown[] = [];
        c.on('report', (_suffix, msg) => reports.push(msg));
        c.listLocalFiles();
        await until(() => reports.length === 1);
        expect(reports[0]).toMatchObject({
            action: 'listLocal',
            code: 200,
            data: { records: [{ filename: 'cube.gcode', size: 1200, timestamp: 1700000001 }] },
        });
        const skip = await c.skipObjects(['PART_A', 'PART_B']);
        expect(scripts()).toEqual(['EXCLUDE_OBJECT NAME=PART_B']);
        expect(skip?.data.objects_skip_parts).toEqual(['PART_A']);
    });

    it('detects the build volume from the toolhead limits', async () => {
        expect(await detectMoonraker(target())).toEqual({
            hostname: 'voron',
            version: 'v0.12.0',
            buildVolumeMm: { x: 305, y: 300, z: 280 },
        });
        expect(buildVolume([0, 0, 0], [0, 0, 0])).toBeNull();
    });
});

describe('Kobralink macros in Klipper', () => {
    it('reads the light and the print options declared by the macros', async () => {
        const c = new MoonrakerClient(target(), quiet);
        await c.connect();
        const reports: unknown[] = [];
        c.on('report', (suffix, msg) => reports.push({ suffix, ...msg }));
        const info = await c.queryInfo();
        expect(info?.data.features).toEqual({
            light_support: true,
            auto_leveling_support: true,
            vibration_compensation_support: false,
            flow_calibration_support: true,
        });
        expect(reports).toEqual([
            {
                suffix: 'light/report',
                type: 'light',
                action: 'query',
                state: 'done',
                data: { type: 3, status: 1, brightness: 70 },
            },
        ]);
        await c.queryInfo();
        expect(reports).toHaveLength(1);
        const query = calls.find((call) => call.url.startsWith('/printer/objects/query?print_stats'));
        expect(query?.url).toContain('gcode_macro%20KOBRALINK_LIGHT');
    });

    it('drives the light macro and sets the print options before starting', async () => {
        const c = new MoonrakerClient(target(), quiet);
        await c.connect();
        c.setLight(false);
        await until(() => scripts().length === 1);
        await c.startPrint({
            filename: 'cube.gcode',
            filepath: null,
            task_settings: { auto_leveling: 1, vibration_compensation: 1, flow_calibration: 0 },
        } as never);
        expect(scripts()).toEqual([
            'KOBRALINK_LIGHT ON=0 BRIGHTNESS=80',
            'SET_GCODE_VARIABLE MACRO=kobralink_print_options VARIABLE=auto_leveling VALUE=1\n' +
                'SET_GCODE_VARIABLE MACRO=kobralink_print_options VARIABLE=flow_calibration VALUE=0',
        ]);
        const urls = calls.map((call) => call.url);
        expect(urls.indexOf('/printer/print/start?filename=cube.gcode')).toBeGreaterThan(
            urls.findIndex((u) => u === '/printer/gcode/script'),
        );
    });

    it('hides the light and the print options without the macros', async () => {
        fake.macros = false;
        const c = new MoonrakerClient(target(), quiet);
        await c.connect();
        const info = await c.queryInfo();
        expect(Object.values(info?.data.features ?? {}).some(Boolean)).toBe(false);
        c.setLight(true);
        await c.startPrint({ filename: 'cube.gcode', filepath: null, task_settings: { auto_leveling: 1 } } as never);
        expect(scripts()).toEqual([]);
    });

    it('reports filament use, an external spool and the camera', async () => {
        const c = new MoonrakerClient(target(), quiet);
        await c.connect();
        const reports: unknown[] = [];
        c.on('report', (_suffix, msg) => reports.push(msg));
        expect((await c.queryPrint())?.data.supplies_usage).toBe(1234.5);
        expect((await c.queryMultiColorBox())?.data.multi_color_box).toEqual([]);
        c.queryPeripherals();
        expect(reports).toContainEqual(expect.objectContaining({ data: { camera: 1, udisk: 0, multiColorBox: 0 } }));
    });

    it('goes offline when Klipper restarts so the macros are looked up again', async () => {
        const c = new MoonrakerClient(target(), quiet);
        await c.connect();
        const reasons: string[] = [];
        c.on('disconnected', (r) => reasons.push(r));
        fake.klippyDown = true;
        expect(await c.queryInfo()).toBeNull();
        expect(c.connected).toBe(false);
        expect(reasons).toEqual(['Klippy Disconnected']);
    });
});

describe('PrinterBridge over Moonraker', () => {
    it('comes online and publishes the Klipper state without any Kobra credentials', async () => {
        const config = {
            id: 'diy-1',
            name: 'Voron',
            ip: '127.0.0.1',
            mqttPort: port,
            username: '',
            password: 'secret',
            deviceId: 'moonraker@127.0.0.1',
            modeId: 'moonraker',
            model: 'Klipper',
            protocol: 'moonraker',
            httpPort: 0,
            settings: { pollIntervalSec: 1, cameraAlwaysOn: false, alerts: {} },
        } as unknown as BridgePrinterConfig;
        const gcode = {
            getByFilename: async () => null,
            findActiveJob: async () => null,
            startJob: async () => ({ id: 'job-1' }),
            findLatestByName: async () => null,
            closeOpenJobs: async () => 0,
        } as unknown as GcodeService;
        const b = new PrinterBridge(config, gcode, { cert: Buffer.alloc(0), key: Buffer.alloc(0) });
        b.start();
        try {
            await until(() => b.snapshot().connected && b.snapshot().nozzleTemp > 0);
            expect(b.snapshot()).toMatchObject({
                connected: true,
                printState: 'printing',
                nozzleTemp: 214.6,
                bedTarget: 60,
                filename: 'cube.gcode',
                progress: 0.25,
                currLayer: 12,
            });
        } finally {
            await b.stop();
        }
    });
});
