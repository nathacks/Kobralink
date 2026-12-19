import { describe, expect, it } from 'bun:test';
import { insertPauses, layerStarts, PauseLayerError, slicerPauseCommand } from '../src/gcode-pause';

const layer = (n: number, z: number) => `;LAYER_CHANGE\n;Z:${z}\n;HEIGHT:0.2\nG1 Z${z}\nG1 X${n} E1\n`;
const gcode = Buffer.from(
    `; HEADER\nG28\n${layer(1, 0.2)}${layer(2, 0.4)}${layer(3, 0.6)}; CONFIG_BLOCK_START\n; layer_change_gcode = ; AFTER_LAYER_CHANGE\n; machine_pause_gcode = M600\n`,
    'latin1',
);

describe('pause at layer', () => {
    it('reads the pause command of the slicer profile, multi-line included', () => {
        expect(slicerPauseCommand(gcode)).toBe('M600');
        expect(slicerPauseCommand(Buffer.from('; machine_pause_gcode = M400 U1\\nM601\n'))).toBe('M400 U1\nM601');
        expect(slicerPauseCommand(Buffer.from('; machine_pause_gcode = \nG1\n'))).toBeNull();
        expect(slicerPauseCommand(Buffer.from('G1 X1\n'))).toBeNull();
    });

    it('inserts the command at the start of each chosen layer, after its markers', () => {
        const out = insertPauses(gcode, [3, 2, 3], 'M601').toString('latin1');
        expect(out).toContain(';HEIGHT:0.2\n; KOBRALINK_PAUSE before layer 2\nM601\nG1 Z0.4\n');
        expect(out).toContain(';HEIGHT:0.2\n; KOBRALINK_PAUSE before layer 3\nM601\nG1 Z0.6\n');
        expect(out.match(/M601/g)).toHaveLength(2);
        expect(out.replace(/; KOBRALINK_PAUSE[^\n]*\nM601\n/g, '')).toBe(gcode.toString('latin1'));
        expect(layerStarts(gcode.toString('latin1'))).toHaveLength(3);
    });

    it('refuses the first layer, layers past the end and files without markers', () => {
        expect(() => insertPauses(gcode, [1], 'M600')).toThrow(PauseLayerError);
        expect(() => insertPauses(gcode, [4], 'M600')).toThrow('outside 2-3');
        expect(() => insertPauses(Buffer.from('G1 X1\n'), [2], 'M600')).toThrow('no layer markers');
    });
});
