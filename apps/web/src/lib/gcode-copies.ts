import type { CopyRect } from '@kobralink/shared';
import type { ParsedGcode } from '@/lib/gcode-parser.worker';

const STRIDE = 6;
const MARGIN = 0.5;

export function parsedWithCopies(data: ParsedGcode, bounds: CopyRect, offsets: { dx: number; dy: number }[]) {
    if (!offsets.length) return data;
    const inside = (x: number, y: number) =>
        x >= bounds.minX - MARGIN &&
        x <= bounds.maxX + MARGIN &&
        y >= bounds.minY - MARGIN &&
        y <= bounds.maxY + MARGIN;
    let { minX, maxX, minY, maxY } = data;
    for (const { dx, dy } of offsets) {
        minX = Math.min(minX, bounds.minX + dx);
        maxX = Math.max(maxX, bounds.maxX + dx);
        minY = Math.min(minY, bounds.minY + dy);
        maxY = Math.max(maxY, bounds.maxY + dy);
    }
    const layers = data.layers.map((layer) => {
        const s = layer.segs;
        const own: number[] = [];
        for (let i = 0; i < s.length; i += STRIDE) {
            if (inside(s[i], s[i + 1]) && inside(s[i + 2], s[i + 3])) own.push(i);
        }
        const out = new Float32Array(s.length + own.length * STRIDE * offsets.length);
        out.set(s);
        let o = s.length;
        for (const { dx, dy } of offsets) {
            for (const i of own) {
                out.set(s.subarray(i, i + STRIDE), o);
                out[o] += dx;
                out[o + 1] += dy;
                out[o + 2] += dx;
                out[o + 3] += dy;
                o += STRIDE;
            }
        }
        return { z: layer.z, segs: out };
    });
    return { layers, minX, maxX, minY, maxY };
}
