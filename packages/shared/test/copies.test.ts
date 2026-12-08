import { describe, expect, it } from 'bun:test';
import { type CopyInfo, copyOffsets, MAX_COPIES, maxCopies, withCopies } from '../src/files';

const info: CopyInfo = {
    blocker: null,
    bounds: { minX: 100, minY: 100, maxX: 120, maxY: 120 },
    obstacles: [],
    bed: { x: 260, y: 260 },
    timeShare: 0.9,
    segmentMm: [0, 0, 1000],
};
const bed = { x: 260, y: 260 };

describe('copyOffsets', () => {
    it('places copies next to the original first, inside the bed', () => {
        const offsets = copyOffsets(info, bed, 3) ?? [];
        expect(offsets).toEqual([
            { dx: 0, dy: -28 },
            { dx: -28, dy: 0 },
        ]);
        for (const n of [2, 10, 40]) {
            for (const { dx, dy } of copyOffsets(info, bed, n) ?? []) {
                expect(100 + dx).toBeGreaterThanOrEqual(0);
                expect(120 + dx).toBeLessThanOrEqual(260);
                expect(100 + dy).toBeGreaterThanOrEqual(0);
                expect(120 + dy).toBeLessThanOrEqual(260);
            }
        }
    });

    it('keeps away from obstacles and says when it does not fit', () => {
        const blocked = { ...info, obstacles: [{ minX: 95, minY: 60, maxX: 125, maxY: 95 }] };
        expect(copyOffsets(blocked, bed, 2)).toEqual([{ dx: -28, dy: 0 }]);
        expect(maxCopies(info, bed)).toBe(MAX_COPIES);
        expect(maxCopies({ ...info, bounds: { minX: 0, minY: 0, maxX: 200, maxY: 200 } }, bed)).toBe(1);
        expect(copyOffsets({ ...info, bounds: { minX: 0, minY: 0, maxX: 200, maxY: 200 } }, bed, 2)).toBeNull();
        expect(maxCopies({ ...info, blocker: 'no_objects' }, bed)).toBe(1);
    });
});

describe('withCopies', () => {
    it('scales time and the filament printed in the objects', () => {
        const file = {
            estPrintTimeSec: 1000,
            copyInfo: info,
            filaments: [
                { slotIndex: 0, colorHex: '#000', material: 'PLA', isUsed: false, usedMm: 0, usedG: 0 },
                { slotIndex: 2, colorHex: '#fff', material: 'PLA', isUsed: true, usedMm: 1200, usedG: 3 },
            ],
        };
        const out = withCopies(file, 3);
        expect(out.estPrintTimeSec).toBe(2800);
        expect(out.filaments[1]).toMatchObject({ usedMm: 3200, usedG: 8 });
        expect(out.filaments[0]).toBe(file.filaments[0]);
        expect(withCopies(file, 1)).toBe(file);
    });
});
