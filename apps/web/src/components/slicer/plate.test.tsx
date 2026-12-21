import { SLICE_SETTINGS } from '@kobralink/shared';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { BoxGeometry, Group, Mesh } from 'three';
import { describe, expect, it, vi } from 'vitest';
import { m } from '@/lib/i18n';
import { slicerPlateStore } from '@/stores/slicer-plate';
import { renderWithProviders } from '@/test/render';
import {
    arranged,
    bake,
    baseOutline,
    colliding,
    coplanarFace,
    geometryFromObject,
    grown,
    hull,
    laidOnFace,
    outOfPlate,
    overlaps,
    type PlateObject,
    platePreview,
    rotated,
    toBinaryStl,
} from './plate';
import { optionLabel, SettingsPanel, settingLabel } from './settings-panel';

const PLATE = { x: 250, y: 250, z: 250 };

function box(id: string, w: number, d: number, h: number, x = 125, y = 125): PlateObject {
    return {
        id,
        name: id,
        geometry: geometryFromObject(new Mesh(new BoxGeometry(w, d, h))),
        rotation: [0, 0, 0, 1],
        scale: 1,
        x,
        y,
    };
}

describe('plate geometry', () => {
    it('bakes rotation and scale, sits the object on the plate and centres it', () => {
        const o = { ...box('a', 10, 20, 30), rotation: rotated([0, 0, 0, 1], 'x', 90), scale: 2 };
        const { geometry, size } = bake(o);
        expect([size.x, size.y, size.z].map((v) => Math.round(v))).toEqual([20, 60, 40]);
        const b = geometry.boundingBox;
        expect(Math.round((b?.min.z ?? 1) * 1000)).toBe(0);
        expect(Math.round(((b?.min.x ?? 0) + (b?.max.x ?? 1)) * 1000)).toBe(0);
        expect(bake(o)).toBe(bake(o));
    });

    it('merges every mesh of a model into one geometry', () => {
        const group = new Group();
        const left = new Mesh(new BoxGeometry(10, 10, 10));
        left.position.x = -20;
        group.add(left, new Mesh(new BoxGeometry(10, 10, 10)));
        const g = geometryFromObject(group);
        expect(g.getAttribute('position').count).toBe(72);
        expect(bake({ geometry: g, rotation: [0, 0, 0, 1], scale: 1 }).size.x).toBeCloseTo(30);
    });

    it('lays the clicked face on the plate', () => {
        const o = box('a', 10, 20, 30);
        const flat = { ...o, rotation: laidOnFace(o.rotation, { x: 1, y: 0, z: 0 }) };
        expect(Math.round(bake(flat).size.z)).toBe(10);
    });

    it('arranges objects inside the plate without overlaps', () => {
        const objects = ['a', 'b', 'c', 'd', 'e'].map((id) => box(id, 60, 50, 10));
        const out = arranged(objects, PLATE);
        for (const o of out) expect(outOfPlate(o, PLATE)).toBe(false);
        for (let i = 0; i < out.length; i++)
            for (let j = i + 1; j < out.length; j++) expect(overlaps(out[i], out[j])).toBe(false);
        expect(outOfPlate(box('big', 300, 10, 10), PLATE)).toBe(true);
        expect(outOfPlate(box('tall', 10, 10, 300), PLATE)).toBe(true);
    });

    it('writes a binary STL with one record per triangle', () => {
        const stl = toBinaryStl(box('a', 10, 10, 10));
        const view = new DataView(stl);
        expect(view.getUint32(80, true)).toBe(12);
        expect(stl.byteLength).toBe(84 + 12 * 50);
        expect(view.getFloat32(84 + 12 + 8, true)).toBeGreaterThanOrEqual(0);
    });
});

describe('plate store', () => {
    it('spreads new objects out when they would overlap and forgets the last slice on change', () => {
        const { actions } = slicerPlateStore;
        actions.clear();
        actions.setJob('j1');
        const { x: _x, y: _y, ...a } = box('a', 50, 50, 10);
        const { x: _x2, y: _y2, ...b } = box('b', 50, 50, 10);
        actions.add([a, b], PLATE);
        const [oa, ob] = slicerPlateStore.state.objects;
        expect(overlaps(oa, ob)).toBe(false);
        expect(slicerPlateStore.state.jobId).toBeNull();
        expect(slicerPlateStore.state.selected).toBe('b');
        actions.duplicate('a', PLATE);
        expect(slicerPlateStore.state.objects).toHaveLength(3);
        actions.remove('b');
        expect(slicerPlateStore.state.objects.map((o) => o.name)).toEqual(['a', 'a']);
        actions.clear();
    });
});

describe('settings panel', () => {
    it('labels every setting and option', () => {
        for (const def of SLICE_SETTINGS) {
            expect(settingLabel(def.key)).not.toBe('');
            if (def.kind === 'enum') for (const o of def.options) expect(optionLabel(o)).not.toBe(o);
        }
    });

    it('shows the profile values and reports only real changes', async () => {
        const onChange = vi.fn();
        const onReset = vi.fn();
        await renderWithProviders(
            <SettingsPanel
                base={{ layer_height: 0.2, wall_loops: 2, enable_support: false }}
                overrides={{ wall_loops: 3 }}
                onChange={onChange}
                onReset={onReset}
            />,
        );
        const layer = screen.getByLabelText(settingLabel('layer_height')) as HTMLInputElement;
        expect(layer.value).toBe('0.2');
        expect((screen.getByLabelText(settingLabel('wall_loops')) as HTMLInputElement).value).toBe('3');
        await userEvent.clear(layer);
        await userEvent.type(layer, '0.9{Enter}');
        expect(onChange).toHaveBeenLastCalledWith('layer_height', 0.6);
        await userEvent.click(screen.getByRole('switch', { name: settingLabel('enable_support') }));
        expect(onChange).toHaveBeenLastCalledWith('enable_support', true);
        await userEvent.click(screen.getByRole('button', { name: m.plate_settings_reset({ count: 1 }) }));
        expect(onReset).toHaveBeenCalled();
    });
});

describe('plate preview', () => {
    it('picks every triangle of the hovered flat face, not just one', () => {
        const { geometry } = bake(box('a', 10, 20, 30));
        const p = geometry.getAttribute('position').array as Float32Array;
        const bottom = [...Array(p.length / 9).keys()].find((t) => [2, 5, 8].every((k) => p[t * 9 + k] === 0));
        const face = coplanarFace(geometry, bottom as number);
        expect(face.length / 9).toBe(2);
        expect([2, 5, 8, 11, 14, 17].every((k) => face[k] === 0)).toBe(true);
    });

    it('grows the base outline for the brim', () => {
        const outline = baseOutline(bake(box('a', 10, 20, 30)).geometry);
        const xs = (pts: [number, number][]) => Math.max(...pts.map((q) => q[0]));
        expect(xs(outline)).toBeCloseTo(5);
        expect(xs(grown(outline, 3))).toBeCloseTo(8);
        expect(
            hull([
                [0, 0],
                [1, 0],
                [0.5, 0.2],
                [1, 1],
                [0, 1],
            ]),
        ).toHaveLength(4);
    });

    it('reads the effective settings', () => {
        expect(
            platePreview({
                brim_type: 'outer_only',
                brim_width: 5,
                raft_layers: 2,
                layer_height: 0.2,
                skirt_loops: 1,
            }),
        ).toEqual({
            brim: 5,
            skirt: true,
            raft: 0.4,
        });
        expect(platePreview({ brim_type: 'no_brim', brim_width: 5 })).toMatchObject({
            brim: 0,
            skirt: false,
            raft: 0,
        });
    });
});

describe('plate collisions', () => {
    it('flags overlapping objects but not ones whose boxes only touch diagonally', () => {
        expect([...colliding([box('a', 10, 10, 10, 100, 100), box('b', 10, 10, 10, 105, 100)])]).toEqual(['a', 'b']);
        expect(colliding([box('a', 10, 10, 10, 100, 100), box('b', 10, 10, 10, 111, 100)]).size).toBe(0);
        const diamond = (id: string, x: number) => ({
            ...box(id, 10, 10, 10, x, x),
            rotation: rotated([0, 0, 0, 1], 'z', 45),
        });
        expect(colliding([diamond('a', 100), diamond('b', 111)]).size).toBe(0);
        expect(colliding([diamond('a', 100), diamond('b', 106)]).size).toBe(2);
    });
});
