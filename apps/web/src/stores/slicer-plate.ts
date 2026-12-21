import type { SliceSettingKey, SliceSettingValue, SliceSettingValues } from '@kobralink/shared';
import { createStore } from '@tanstack/react-store';
import { arranged, overlaps, type Plate, type PlateObject } from '@/components/slicer/plate';

export interface SlicerPlateState {
    printerId: string | null;
    profileId: string | null;
    objects: PlateObject[];
    selected: string | null;
    settings: SliceSettingValues;
    jobId: string | null;
    layFlat: boolean;
}

const initial: SlicerPlateState = {
    printerId: null,
    profileId: null,
    objects: [],
    selected: null,
    settings: {},
    jobId: null,
    layFlat: false,
};

let nextId = 0;
export const plateObjectId = () => `o${++nextId}`;

export const slicerPlateStore = createStore(initial, ({ setState }) => ({
    setPrinter: (printerId: string) => setState((s) => ({ ...s, printerId, jobId: null })),
    setProfile: (profileId: string) => setState((s) => ({ ...s, profileId, settings: {}, jobId: null })),
    add: (added: Omit<PlateObject, 'x' | 'y'>[], plate: Plate) =>
        setState((s) => {
            const fresh = added.map((o) => ({ ...o, x: plate.x / 2, y: plate.y / 2 }));
            const all = [...s.objects, ...fresh];
            const crowded = all.some((a, i) => all.some((b, j) => i < j && overlaps(a, b)));
            return {
                ...s,
                objects: crowded ? arranged(all, plate) : all,
                selected: fresh.at(-1)?.id ?? s.selected,
                jobId: null,
            };
        }),
    update: (id: string, patch: Partial<Omit<PlateObject, 'id' | 'geometry'>>) =>
        setState((s) => ({
            ...s,
            objects: s.objects.map((o) => (o.id === id ? { ...o, ...patch } : o)),
            jobId: null,
        })),
    remove: (id: string) =>
        setState((s) => ({
            ...s,
            objects: s.objects.filter((o) => o.id !== id),
            selected: s.selected === id ? null : s.selected,
            jobId: null,
        })),
    duplicate: (id: string, plate: Plate) =>
        setState((s) => {
            const source = s.objects.find((o) => o.id === id);
            if (!source) return s;
            const copy = { ...source, id: plateObjectId() };
            return { ...s, objects: arranged([...s.objects, copy], plate), selected: copy.id, jobId: null };
        }),
    arrange: (plate: Plate) => setState((s) => ({ ...s, objects: arranged(s.objects, plate), jobId: null })),
    select: (selected: string | null) => setState((s) => ({ ...s, selected })),
    setSetting: (key: SliceSettingKey, value: SliceSettingValue | undefined) =>
        setState((s) => {
            const settings = { ...s.settings };
            if (value === undefined) delete settings[key];
            else settings[key] = value;
            return { ...s, settings, jobId: null };
        }),
    resetSettings: () => setState((s) => ({ ...s, settings: {}, jobId: null })),
    setJob: (jobId: string | null) => setState((s) => ({ ...s, jobId })),
    setLayFlat: (layFlat: boolean) => setState((s) => ({ ...s, layFlat })),
    clear: () => setState((s) => ({ ...s, objects: [], selected: null, jobId: null })),
}));
