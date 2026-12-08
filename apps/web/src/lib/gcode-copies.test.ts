import { describe, expect, it } from 'vitest';
import { parsedWithCopies } from './gcode-copies';

describe('parsedWithCopies', () => {
    const data = {
        layers: [{ z: 0.2, segs: Float32Array.from([10, 10, 20, 10, 1, 0, 100, 100, 110, 100, 1, 1]) }],
        minX: 10,
        maxX: 110,
        minY: 10,
        maxY: 100,
    };
    const bounds = { minX: 10, minY: 10, maxX: 20, maxY: 20 };

    it('copies only the object segments, shifted', () => {
        const out = parsedWithCopies(data, bounds, [{ dx: 30, dy: 5 }]);
        expect(Array.from(out.layers[0].segs.slice(12))).toEqual([40, 15, 50, 15, 1, 0]);
        expect(out.layers[0].segs).toHaveLength(18);
        expect(out.maxY).toBe(100);
        expect(out.minX).toBe(10);
    });

    it('returns the same data without copies', () => {
        expect(parsedWithCopies(data, bounds, [])).toBe(data);
    });
});
