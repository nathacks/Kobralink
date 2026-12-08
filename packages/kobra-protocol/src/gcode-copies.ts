export type CopyBlocker = 'no_objects' | 'by_object' | 'absolute_e' | 'relative_xy' | 'malformed' | 'shared_features';

export interface CopyRect {
    minX: number;
    minY: number;
    maxX: number;
    maxY: number;
}

export interface CopyAnalysis {
    blocker: CopyBlocker | null;
    bounds: CopyRect | null;
    obstacles: CopyRect[];
    bed: { x: number; y: number } | null;
    timeShare: number;
    segmentMm: number[];
}

export interface CopyOffset {
    dx: number;
    dy: number;
}

export const MAX_COPY_BYTES = 1024 * 1024 * 1024;

const OBJECT_START = /^EXCLUDE_OBJECT_START\s+NAME=(\S+)/;
const OBJECT_END = /^EXCLUDE_OBJECT_END\b/;
const OBJECT_DEFINE = /^EXCLUDE_OBJECT_DEFINE\b/;
const BRIM = /^;\s*TYPE:\s*Brim/i;
const TYPE = /^;\s*TYPE:\s*(.*)$/i;
const BRIM_END = /^(EXCLUDE_OBJECT_START\b|;\s*LAYER_CHANGE|;\s*TYPE:|T\d)/i;
const OBJECT_FEATURE = /wall|infill|surface|support|bridge|ironing|gap|overhang|perimeter/i;

export function copyObjectName(name: string, instance: number): string {
    return `${name}_${instance}`;
}

type Kind = 'outside' | 'object' | 'brim';

interface Machine {
    x: number;
    y: number;
    z: number;
    f: number;
    absPos: boolean;
    absE: boolean;
    tool: number;
}

function newMachine(): Machine {
    return { x: 0, y: 0, z: 0, f: 0, absPos: true, absE: true, tool: 0 };
}

function codeOf(line: string): string {
    const sc = line.indexOf(';');
    return (sc < 0 ? line : line.slice(0, sc)).trim();
}

const PARAMS = Object.fromEntries(
    ['X', 'Y', 'Z', 'E', 'F'].map((l) => [l, new RegExp(`(?:^|\\s)${l}(-?\\d*\\.?\\d+)`, 'i')]),
);

function param(code: string, letter: 'X' | 'Y' | 'Z' | 'E' | 'F'): number | null {
    const m = PARAMS[letter].exec(code);
    return m ? Number.parseFloat(m[1]) : null;
}

interface Step {
    move: boolean;
    from: { x: number; y: number };
    e: number;
    sec: number;
}

function step(m: Machine, raw: string): Step {
    const code = codeOf(raw);
    const none = { move: false, from: { x: m.x, y: m.y }, e: 0, sec: 0 };
    if (!code) return none;
    const head = code.split(/\s+/, 1)[0].toUpperCase();
    if (head === 'G0' || head === 'G1' || head === 'G2' || head === 'G3') {
        const from = { x: m.x, y: m.y };
        const fromZ = m.z;
        const x = param(code, 'X');
        const y = param(code, 'Y');
        const z = param(code, 'Z');
        const e = param(code, 'E') ?? 0;
        const f = param(code, 'F');
        if (f !== null && f > 0) m.f = f;
        if (x !== null) m.x = m.absPos ? x : m.x + x;
        if (y !== null) m.y = m.absPos ? y : m.y + y;
        if (z !== null) m.z = m.absPos ? z : m.z + z;
        const dist = Math.hypot(m.x - from.x, m.y - from.y, m.z - fromZ) || Math.abs(e);
        return { move: true, from, e: m.absE ? 0 : e, sec: m.f > 0 ? (dist / m.f) * 60 : 0 };
    }
    if (head === 'G90') m.absPos = true;
    else if (head === 'G91') m.absPos = false;
    else if (head === 'M82') m.absE = true;
    else if (head === 'M83') m.absE = false;
    else if (/^T\d+$/.test(head)) m.tool = Number(head.slice(1));
    return none;
}

function* lines(text: string): Generator<string> {
    let pos = 0;
    while (pos < text.length) {
        let end = text.indexOf('\n', pos);
        if (end < 0) end = text.length;
        yield text.slice(pos, end);
        pos = end + 1;
    }
}

function* segmented(text: string): Generator<{ line: string; kind: Kind; edge: 'start' | 'end' | null }> {
    let kind: Kind = 'outside';
    for (const raw of lines(text)) {
        const line = raw.replace(/\r$/, '');
        const t = line.trim();
        if (kind === 'brim' && BRIM_END.test(t) && !BRIM.test(t)) {
            yield { line: '', kind: 'brim', edge: 'end' };
            kind = 'outside';
        }
        if (kind === 'outside') {
            if (OBJECT_START.test(t)) {
                kind = 'object';
                yield { line, kind, edge: 'start' };
                continue;
            }
            if (BRIM.test(t)) {
                kind = 'brim';
                yield { line, kind, edge: 'start' };
                continue;
            }
            yield { line, kind, edge: null };
            continue;
        }
        if (kind === 'object' && OBJECT_END.test(t)) {
            yield { line, kind, edge: 'end' };
            kind = 'outside';
            continue;
        }
        if (kind === 'object' && OBJECT_START.test(t)) throw new Error('malformed');
        yield { line, kind, edge: null };
    }
    if (kind === 'object') throw new Error('malformed');
    if (kind === 'brim') yield { line: '', kind: 'brim', edge: 'end' };
}

function grow(r: CopyRect | null, x: number, y: number): CopyRect {
    if (!r) return { minX: x, minY: y, maxX: x, maxY: y };
    r.minX = Math.min(r.minX, x);
    r.minY = Math.min(r.minY, y);
    r.maxX = Math.max(r.maxX, x);
    r.maxY = Math.max(r.maxY, y);
    return r;
}

function overlaps(a: CopyRect, b: CopyRect, margin = 0): boolean {
    return (
        a.minX - margin <= b.maxX && b.minX - margin <= a.maxX && a.minY - margin <= b.maxY && b.minY - margin <= a.maxY
    );
}

function addObstacle(list: CopyRect[], rect: CopyRect): void {
    let r = { ...rect };
    for (let i = list.length - 1; i >= 0; i--) {
        if (!overlaps(list[i], r, 1)) continue;
        const o = list.splice(i, 1)[0];
        r = {
            minX: Math.min(o.minX, r.minX),
            minY: Math.min(o.minY, r.minY),
            maxX: Math.max(o.maxX, r.maxX),
            maxY: Math.max(o.maxY, r.maxY),
        };
        i = list.length;
    }
    list.push(r);
}

function headerValue(text: string, key: string): string | null {
    const m = new RegExp(`^[ \\t]*;[ \\t]*${key}[ \\t]*[=:][ \\t]*(.*)$`, 'm').exec(text);
    return m ? m[1].trim() : null;
}

function areaRect(raw: string | null): CopyRect | null {
    if (!raw) return null;
    let r: CopyRect | null = null;
    for (const p of raw.split(',')) {
        const [x, y] = p.split('x').map(Number);
        if (Number.isFinite(x) && Number.isFinite(y)) r = grow(r, x, y);
    }
    return r && r.maxX > r.minX && r.maxY > r.minY ? r : null;
}

const round3 = (v: number) => Math.round(v * 1000) / 1000;

export function analyzeCopies(data: Buffer): CopyAnalysis {
    const text = data.toString('latin1');
    const bedArea = areaRect(headerValue(text, 'printable_area'));
    const result: CopyAnalysis = {
        blocker: null,
        bounds: null,
        obstacles: [],
        bed: bedArea ? { x: bedArea.maxX, y: bedArea.maxY } : null,
        timeShare: 0,
        segmentMm: [],
    };
    if (/^[ \t]*;[ \t]*print_sequence[ \t]*=[ \t]*by object/m.test(text)) return { ...result, blocker: 'by_object' };
    const excluded = areaRect(headerValue(text, 'bed_exclude_area'));
    if (excluded) result.obstacles.push(excluded);

    const m = newMachine();
    let bounds: CopyRect | null = null;
    let outside: CopyRect | null = null;
    let outsideType = '';
    let objects = 0;
    let layered = false;
    let total = 0;
    let inSegments = 0;
    const flush = () => {
        if (outside) addObstacle(result.obstacles, outside);
        outside = null;
    };
    try {
        for (const { line, kind, edge } of segmented(text)) {
            const t = line.trim();
            if (kind === 'outside') {
                if (/^;\s*LAYER_CHANGE/i.test(t)) layered = true;
                const type = TYPE.exec(t);
                if (type) {
                    flush();
                    outsideType = type[1];
                }
            } else {
                flush();
                if (edge === 'start' && kind === 'object') objects += 1;
                if (m.absE) return { ...result, blocker: 'absolute_e' };
                if (!m.absPos || /^G92\b.*[XY]/i.test(codeOf(t))) return { ...result, blocker: 'relative_xy' };
            }
            const s = step(m, line);
            total += s.sec;
            if (kind !== 'outside') {
                inSegments += s.sec;
                if (s.move) result.segmentMm[m.tool] = (result.segmentMm[m.tool] ?? 0) + s.e;
            }
            if (!s.move || s.e <= 0 || (s.from.x === m.x && s.from.y === m.y)) continue;
            if (kind !== 'outside') {
                bounds = grow(grow(bounds, s.from.x, s.from.y), m.x, m.y);
            } else if (layered) {
                if (OBJECT_FEATURE.test(outsideType)) return { ...result, blocker: 'shared_features' };
                outside = grow(grow(outside, s.from.x, s.from.y), m.x, m.y);
            }
        }
    } catch {
        return { ...result, blocker: 'malformed' };
    }
    flush();
    if (!objects || !bounds) return { ...result, blocker: 'no_objects' };
    const b: CopyRect = bounds;
    return {
        ...result,
        bounds: { minX: round3(b.minX), minY: round3(b.minY), maxX: round3(b.maxX), maxY: round3(b.maxY) },
        obstacles: result.obstacles.map((o) => ({
            minX: round3(o.minX),
            minY: round3(o.minY),
            maxX: round3(o.maxX),
            maxY: round3(o.maxY),
        })),
        timeShare: total > 0 ? Math.min(1, inSegments / total) : 0,
        segmentMm: Array.from(result.segmentMm, (v) => round3(Math.max(0, v ?? 0))),
    };
}

function num(v: number): string {
    return String(round3(v));
}

function shiftMove(line: string, d: CopyOffset): string {
    const sc = line.indexOf(';');
    const code = sc < 0 ? line : line.slice(0, sc);
    const rest = sc < 0 ? '' : line.slice(sc);
    return (
        code.replace(/(^|\s)([XYxy])(-?\d*\.?\d+)/g, (_, sp: string, a: string, v: string) => {
            const delta = a === 'X' || a === 'x' ? d.dx : d.dy;
            return `${sp}${a}${num(Number.parseFloat(v) + delta)}`;
        }) + rest
    );
}

function renameObject(line: string, instance: number): string {
    return line.replace(/NAME=(\S+)/, (_, n: string) => `NAME=${copyObjectName(n, instance)}`);
}

function shiftDefine(line: string, d: CopyOffset, instance: number): string {
    return renameObject(line, instance)
        .replace(
            /CENTER=(-?[\d.]+),(-?[\d.]+)/,
            (_, x: string, y: string) => `CENTER=${num(+x + d.dx)},${num(+y + d.dy)}`,
        )
        .replace(
            /\[\s*(-?[\d.]+)\s*,\s*(-?[\d.]+)\s*\]/g,
            (_, x: string, y: string) => `[${num(+x + d.dx)},${num(+y + d.dy)}]`,
        );
}

function formatTime(sec: number): string {
    const s = Math.round(sec);
    const h = Math.floor(s / 3600);
    const min = Math.floor((s % 3600) / 60);
    const parts = [h ? `${h}h` : '', h || min ? `${min}m` : '', `${s % 60}s`];
    return parts.filter(Boolean).join(' ');
}

function parseTime(raw: string): number {
    let secs = 0;
    for (const p of raw.matchAll(/(\d+)\s*([dhms])/g)) {
        secs += Number(p[1]) * { d: 86400, h: 3600, m: 60, s: 1 }[p[2] as 'd' | 'h' | 'm' | 's'];
    }
    return secs;
}

function numbers(raw: string): number[] {
    return raw
        .split(/[;,]/)
        .map((s) => Number.parseFloat(s.trim()))
        .filter((n) => Number.isFinite(n));
}

function listLine(prefix: string, values: number[], decimals: number): string {
    return `${prefix}${values.map((v) => v.toFixed(decimals)).join(', ')}`;
}

function firstNumber(text: string, key: string, fallback: number): number {
    const v = numbers(headerValue(text, key) ?? '')[0];
    return Number.isFinite(v) ? v : fallback;
}

export function duplicateGcode(data: Buffer, offsets: CopyOffset[]): Buffer {
    const analysis = analyzeCopies(data);
    if (analysis.blocker) throw new Error(`G-code cannot be duplicated: ${analysis.blocker}`);
    const text = data.toString('latin1');
    const copies = offsets.length;
    const scale = 1 + copies * analysis.timeShare;
    const retract = firstNumber(text, 'retraction_length', 0.8);
    const retractF = firstNumber(text, 'retraction_speed', 40) * 60;
    const travelF = firstNumber(text, 'travel_speed', 200) * 60;
    const hop = Math.max(0.4, firstNumber(text, 'z_hop', 0.4));
    const usedMm = numbers(headerValue(text, 'filament used \\[mm\\]') ?? '');
    const newMm = usedMm.map((v, i) => v + copies * (analysis.segmentMm[i] ?? 0));
    const ratio = usedMm.map((v, i) => (v > 0 ? newMm[i] / v : 1));
    const scaled: Record<string, number[]> = {};

    const out: Buffer[] = [];
    let chunk: string[] = [];
    let chunkLen = 0;
    let size = 0;
    const emit = (line: string) => {
        chunk.push(line);
        chunkLen += line.length + 1;
        if (chunkLen > 1 << 20) flushChunk();
    };
    const flushChunk = () => {
        if (!chunk.length) return;
        const buf = Buffer.from(`${chunk.join('\n')}\n`, 'latin1');
        size += buf.length;
        if (size > MAX_COPY_BYTES) throw new Error('G-code too large once duplicated');
        out.push(buf);
        chunk = [];
        chunkLen = 0;
    };

    const m = newMachine();
    let segment: string[] = [];
    let start = { x: 0, y: 0, z: 0, f: 0 };
    const isMove = (line: string) => /^G[0-3](\s|$)/i.test(codeOf(line));
    const travel = (x: number, y: number, z: number, lift: number, f: number) => {
        if (retract > 0) emit(`G1 E-${num(retract)} F${num(retractF)}`);
        emit(`G1 Z${num(lift)} F${num(travelF)}`);
        emit(`G1 X${num(x)} Y${num(y)} F${num(travelF)}`);
        if (z > 0) emit(`G1 Z${num(z)} F${num(travelF)}`);
        if (retract > 0) emit(`G1 E${num(retract)} F${num(retractF)}`);
        if (f > 0) emit(`G1 F${num(f)}`);
    };

    const outsideLine = (line: string): string => {
        const t = line.trim();
        if (/^M73\b/i.test(t)) {
            return line.replace(/(\sR)(\d+)/i, (_, p: string, r: string) => `${p}${Math.round(Number(r) * scale)}`);
        }
        if (!t.startsWith(';')) return line;
        const time = /^(;\s*(?:estimated printing time \(normal mode\)|total estimated time)\s*[=:]\s*)(.*)$/i.exec(t);
        if (time) return `${time[1]}${formatTime(parseTime(time[2]) * scale)}`;
        const mm = /^(;\s*filament used \[mm\]\s*=\s*)/i.exec(t);
        if (mm && newMm.length) return listLine(mm[1], newMm, 2);
        const per = /^(;\s*(filament used \[(?:cm3|g)\]|filament cost)\s*=\s*)(.*)$/i.exec(t);
        if (per) {
            const values = numbers(per[3]).map((v, i) => v * (ratio[i] ?? 1));
            scaled[per[2].toLowerCase()] = values;
            return listLine(per[1], values, 2);
        }
        const tot = /^(;\s*total (filament used \[g\]|filament cost)\s*=\s*)/i.exec(t);
        if (tot) {
            const key = tot[2].toLowerCase().startsWith('filament used') ? 'filament used [g]' : 'filament cost';
            const values = scaled[key];
            if (values) return `${tot[1]}${values.reduce((a, b) => a + b, 0).toFixed(2)}`;
        }
        const first = /^(;\s*first_layer_print_(min|max|size)\s*=\s*)(.*)$/i.exec(t);
        if (first && analysis.bounds) {
            const v = numbers(first[3]);
            if (v.length !== 2) return line;
            const dxs = [0, ...offsets.map((o) => o.dx)];
            const dys = [0, ...offsets.map((o) => o.dy)];
            const kind = first[2].toLowerCase();
            if (kind === 'min') return `${first[1]}${num(v[0] + Math.min(...dxs))},${num(v[1] + Math.min(...dys))}`;
            if (kind === 'max') return `${first[1]}${num(v[0] + Math.max(...dxs))},${num(v[1] + Math.max(...dys))}`;
            return `${first[1]}${num(v[0] + Math.max(...dxs) - Math.min(...dxs))},${num(v[1] + Math.max(...dys) - Math.min(...dys))}`;
        }
        return line;
    };

    const closeSegment = () => {
        const end = { x: m.x, y: m.y, z: m.z, f: m.f };
        const markers: string[] = [];
        const body: string[] = [];
        let afterLayer = false;
        for (const line of segment) {
            const t = line.trim();
            if (/^;\s*LAYER_CHANGE/i.test(t) || (afterLayer && /^;\s*(Z|HEIGHT):/i.test(t))) {
                markers.push(line);
                afterLayer = true;
                continue;
            }
            afterLayer = false;
            body.push(line);
        }
        for (const line of body) emit(line);
        offsets.forEach((d, k) => {
            const instance = k + 2;
            travel(start.x + d.dx, start.y + d.dy, start.z, Math.max(end.z, start.z) + hop, start.f);
            for (const line of body) {
                const t = line.trim();
                if (/^M73\b/i.test(t)) continue;
                if (OBJECT_START.test(t) || OBJECT_END.test(t)) emit(renameObject(line, instance));
                else emit(isMove(line) ? shiftMove(line, d) : line);
            }
        });
        if (offsets.length) travel(end.x, end.y, end.z, Math.max(end.z, start.z) + hop, end.f);
        for (const line of markers) emit(line);
        segment = [];
    };

    for (const { line, kind, edge } of segmented(text)) {
        if (kind === 'outside') {
            const t = line.trim();
            if (OBJECT_DEFINE.test(t)) {
                emit(line);
                for (const [k, d] of offsets.entries()) emit(shiftDefine(line, d, k + 2));
            } else {
                emit(outsideLine(line));
            }
            step(m, line);
            continue;
        }
        if (edge === 'start') start = { x: m.x, y: m.y, z: m.z, f: m.f };
        if (edge === 'end' && kind === 'brim') {
            closeSegment();
            continue;
        }
        segment.push(line);
        step(m, line);
        if (edge === 'end') closeSegment();
    }
    flushChunk();
    const joined = Buffer.concat(out);
    return text.endsWith('\n') ? joined : joined.subarray(0, joined.length - 1);
}
