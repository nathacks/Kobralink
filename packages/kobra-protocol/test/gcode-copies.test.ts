import { describe, expect, it } from 'bun:test';
import { parseGcodeMetadata } from '../src/gcode';
import { analyzeCopies, duplicateGcode } from '../src/gcode-copies';

const layer = (z: number, last: boolean) => [
    'EXCLUDE_OBJECT_START NAME=cube',
    `G1 X10 Y10 Z${z + 0.4} F18000`,
    `G1 Z${z}`,
    'G1 E.8 F1800',
    ';TYPE:Outer wall',
    'G1 F3000',
    'G1 X20 Y10 E1',
    'G1 X20 Y20 E1',
    'G2 X10 Y20 I-5 J0 E1',
    'M73 P50 R5',
    'G1 E-.8 F1800',
    ...(last ? [] : [';LAYER_CHANGE', `;Z:${z + 0.2}`, ';HEIGHT:0.2']),
    'EXCLUDE_OBJECT_END NAME=cube',
];

const gcode = (extra: string[] = []) =>
    Buffer.from(
        [
            '; HEADER_BLOCK_START',
            '; first_layer_print_min = 10,10',
            '; first_layer_print_max = 20,20',
            '; HEADER_BLOCK_END',
            'EXCLUDE_OBJECT_DEFINE NAME=cube CENTER=15,15 POLYGON=[[10,10],[20,10],[20,20],[10,20]]',
            ...extra,
            'G90',
            'M83',
            'M73 P0 R10',
            ';LAYER_CHANGE',
            ';Z:0.2',
            ';HEIGHT:0.2',
            ...layer(0.2, false),
            ';TYPE:Prime tower',
            'G1 X100 Y100 F6000',
            'G1 X110 Y100 E2',
            ...layer(0.4, true),
            '; filament used [mm] = 3.00, 6.00',
            '; filament used [g] = 1.00, 2.00',
            '; total filament used [g] = 3.00',
            '; estimated printing time (normal mode) = 10m 0s',
            '; printable_area = 0x0,200x0,200x200,0x200',
            '; retraction_length = 0.8',
            '',
        ].join('\n'),
        'latin1',
    );

describe('analyzeCopies', () => {
    it('reads the footprint, obstacles and duplicated share', () => {
        const a = analyzeCopies(gcode());
        expect(a.blocker).toBeNull();
        expect(a.bounds).toEqual({ minX: 10, minY: 10, maxX: 20, maxY: 20 });
        expect(a.obstacles).toEqual([{ minX: 100, minY: 100, maxX: 110, maxY: 100 }]);
        expect(a.bed).toEqual({ x: 200, y: 200 });
        expect(a.segmentMm[0]).toBeCloseTo(6);
        expect(a.timeShare).toBeGreaterThan(0);
        expect(a.timeShare).toBeLessThan(1);
    });

    it('refuses what it cannot copy safely', () => {
        expect(analyzeCopies(Buffer.from('G90\nM83\nG1 X1 Y1 E1\n')).blocker).toBe('no_objects');
        expect(analyzeCopies(gcode(['; print_sequence = by object'])).blocker).toBe('by_object');
        expect(analyzeCopies(Buffer.from(gcode().toString('latin1').replace('M83', 'M82'))).blocker).toBe('absolute_e');
        expect(analyzeCopies(Buffer.from('M83\nEXCLUDE_OBJECT_START NAME=a\nG1 X1 Y1 E1\n')).blocker).toBe('malformed');
        const shared = gcode().toString('latin1').replace(';TYPE:Prime tower', ';TYPE:Support');
        expect(analyzeCopies(Buffer.from(shared)).blocker).toBe('shared_features');
    });
});

describe('duplicateGcode', () => {
    const out = duplicateGcode(gcode(), [{ dx: 30, dy: 0 }]).toString('latin1');
    const lines = out.split('\n');

    it('adds a renamed, shifted copy of every object block', () => {
        expect(out).toContain(
            'EXCLUDE_OBJECT_DEFINE NAME=cube_2 CENTER=45,15 POLYGON=[[40,10],[50,10],[50,20],[40,20]]',
        );
        expect(lines.filter((l) => l === 'EXCLUDE_OBJECT_START NAME=cube_2')).toHaveLength(2);
        expect(out).toContain('G1 X50 Y20 E1');
        expect(out).toContain('G2 X40 Y20 I-5 J0 E1');
        expect(parseGcodeMetadata(Buffer.from(out, 'latin1')).objects).toEqual(['cube', 'cube_2']);
    });

    it('keeps one layer marker per layer, after every copy of the layer', () => {
        expect(lines.filter((l) => l === ';LAYER_CHANGE')).toHaveLength(2);
        const marker = lines.indexOf(';Z:0.4');
        expect(marker).toBeGreaterThan(lines.lastIndexOf('EXCLUDE_OBJECT_END NAME=cube_2', marker));
        expect(lines.lastIndexOf('EXCLUDE_OBJECT_END NAME=cube_2', marker)).toBeGreaterThan(0);
        expect(lines.filter((l) => l.startsWith('M73 P50'))).toHaveLength(2);
    });

    it('travels lifted to the copy and back to where the original ended', () => {
        const start = lines.indexOf('EXCLUDE_OBJECT_START NAME=cube_2');
        expect(lines.slice(start - 4, start)).toEqual([
            'G1 E-0.8 F2400',
            'G1 Z0.6 F12000',
            'G1 X30 Y0 F12000',
            'G1 E0.8 F2400',
        ]);
        const end = lines.indexOf('EXCLUDE_OBJECT_END NAME=cube_2');
        expect(lines.slice(end + 1, end + 7)).toEqual([
            'G1 E-0.8 F2400',
            'G1 Z0.6 F12000',
            'G1 X10 Y20 F12000',
            'G1 Z0.2 F12000',
            'G1 E0.8 F2400',
            'G1 F1800',
        ]);
    });

    it('rewrites usage, time and first layer area', () => {
        expect(out).toContain('; filament used [mm] = 9.00, 6.00');
        expect(out).toContain('; filament used [g] = 3.00, 2.00');
        expect(out).toContain('; total filament used [g] = 5.00');
        expect(out).toContain('; first_layer_print_max = 50,20');
        expect(parseGcodeMetadata(Buffer.from(out, 'latin1')).estimatedTimeSec).toBeGreaterThan(600);
    });

    it('leaves the file untouched without copies, apart from marker order', () => {
        const same = duplicateGcode(gcode(), []).toString('latin1');
        expect(same.split('\n').sort()).toEqual(gcode().toString('latin1').split('\n').sort());
    });
});
