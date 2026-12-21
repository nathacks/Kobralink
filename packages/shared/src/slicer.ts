import { z } from 'zod';

export const SLICE_MODEL_EXTENSIONS = ['.stl', '.3mf', '.obj', '.step', '.stp'] as const;
export const SLICE_MAX_BYTES = 100 * 1024 * 1024;

export function isModelFilename(name: string): boolean {
    const lower = name.toLowerCase();
    return SLICE_MODEL_EXTENSIONS.some((e) => lower.endsWith(e));
}

export const ORCA_INSTALL_STATES = ['idle', 'downloading', 'extracting', 'error'] as const;
export type OrcaInstallState = (typeof ORCA_INSTALL_STATES)[number];

export interface SlicerStatusDto {
    available: boolean;
    path: string | null;
    version: string | null;
    problem: string | null;
    managed: boolean;
    installable: boolean;
    install: { state: OrcaInstallState; progress: number; error: string | null };
}

export interface SliceProfileDto {
    id: string;
    name: string;
    printerModel: string;
    printerPreset: string;
    processPreset: string;
    filamentPresets: string[];
    layerHeight: number;
    infill: number;
    supports: boolean;
    brim: boolean;
    settings: SliceSettingValues;
    createdAt: string;
}

export const sliceOverridesSchema = z.object({
    supports: z.boolean().optional(),
    infill: z.number().int().min(0).max(100).optional(),
    brim: z.boolean().optional(),
});
export type SliceOverrides = z.infer<typeof sliceOverridesSchema>;

export const createSliceJobSchema = z.object({
    printerId: z.string().min(1),
    profileId: z.string().min(1).nullable(),
    overrides: sliceOverridesSchema.default({}),
});
export type CreateSliceJobInput = z.input<typeof createSliceJobSchema>;

export const SLICE_JOB_STATES = ['queued', 'converting', 'slicing', 'saving', 'done', 'error'] as const;
export type SliceJobState = (typeof SLICE_JOB_STATES)[number];

export interface SliceJobDto {
    id: string;
    printerId: string;
    modelName: string;
    profileName: string | null;
    state: SliceJobState;
    error: string | null;
    fileIds: string[];
    createdAt: string;
    finishedAt: string | null;
}

export function modelProfileMismatch(printerModel: string, specName: string | null | undefined): boolean {
    if (!specName || !printerModel) return false;
    return !printerModel.toLowerCase().endsWith(specName.toLowerCase());
}

export const SLICE_SETTING_GROUPS = ['quality', 'strength', 'support', 'adhesion'] as const;
export type SliceSettingGroup = (typeof SLICE_SETTING_GROUPS)[number];

type SettingDef =
    | { key: string; group: SliceSettingGroup; kind: 'number'; min: number; max: number; step: number; unit: string }
    | { key: string; group: SliceSettingGroup; kind: 'int' | 'percent'; min: number; max: number; unit?: string }
    | { key: string; group: SliceSettingGroup; kind: 'bool' }
    | { key: string; group: SliceSettingGroup; kind: 'enum'; options: readonly string[] };

export const SLICE_SETTINGS = [
    { key: 'layer_height', group: 'quality', kind: 'number', min: 0.04, max: 0.6, step: 0.02, unit: 'mm' },
    {
        key: 'initial_layer_print_height',
        group: 'quality',
        kind: 'number',
        min: 0.08,
        max: 0.6,
        step: 0.02,
        unit: 'mm',
    },
    { key: 'seam_position', group: 'quality', kind: 'enum', options: ['aligned', 'nearest', 'back', 'random'] },
    { key: 'ironing_type', group: 'quality', kind: 'enum', options: ['no ironing', 'top', 'topmost', 'solid'] },
    { key: 'wall_loops', group: 'strength', kind: 'int', min: 1, max: 20 },
    { key: 'top_shell_layers', group: 'strength', kind: 'int', min: 0, max: 30 },
    { key: 'bottom_shell_layers', group: 'strength', kind: 'int', min: 0, max: 30 },
    { key: 'sparse_infill_density', group: 'strength', kind: 'percent', min: 0, max: 100, unit: '%' },
    {
        key: 'sparse_infill_pattern',
        group: 'strength',
        kind: 'enum',
        options: [
            'grid',
            'gyroid',
            'cubic',
            'adaptivecubic',
            'honeycomb',
            '3dhoneycomb',
            'triangles',
            'tri-hexagon',
            'rectilinear',
            'alignedrectilinear',
            'line',
            'concentric',
            'crosshatch',
            'lightning',
        ],
    },
    { key: 'enable_support', group: 'support', kind: 'bool' },
    { key: 'support_type', group: 'support', kind: 'enum', options: ['normal(auto)', 'tree(auto)'] },
    { key: 'support_threshold_angle', group: 'support', kind: 'int', min: 0, max: 90, unit: '°' },
    { key: 'support_on_build_plate_only', group: 'support', kind: 'bool' },
    {
        key: 'brim_type',
        group: 'adhesion',
        kind: 'enum',
        options: ['auto_brim', 'outer_only', 'inner_only', 'outer_and_inner', 'brim_ears', 'no_brim'],
    },
    { key: 'brim_width', group: 'adhesion', kind: 'number', min: 0, max: 20, step: 0.5, unit: 'mm' },
    { key: 'skirt_loops', group: 'adhesion', kind: 'int', min: 0, max: 10 },
    { key: 'raft_layers', group: 'adhesion', kind: 'int', min: 0, max: 10 },
] as const satisfies readonly SettingDef[];

export type SliceSettingDef = (typeof SLICE_SETTINGS)[number];
export type SliceSettingKey = SliceSettingDef['key'];
export type SliceSettingValue = number | boolean | string;
export type SliceSettingValues = Partial<Record<SliceSettingKey, SliceSettingValue>>;

function settingSchema(def: SettingDef): z.ZodType<SliceSettingValue> {
    if (def.kind === 'bool') return z.boolean();
    if (def.kind === 'enum') return z.enum(def.options as [string, ...string[]]);
    const n = z.number().min(def.min).max(def.max);
    return def.kind === 'number' ? n : n.int();
}

export const sliceSettingsSchema = z
    .object(Object.fromEntries(SLICE_SETTINGS.map((d) => [d.key, settingSchema(d).optional()])))
    .strict() as unknown as z.ZodType<SliceSettingValues>;

export function toOrcaValue(def: SliceSettingDef, value: SliceSettingValue): string {
    if (def.kind === 'bool') return value ? '1' : '0';
    if (def.kind === 'percent') return `${value}%`;
    return String(value);
}

export function fromOrcaValue(def: SliceSettingDef, raw: unknown): SliceSettingValue | undefined {
    const text = Array.isArray(raw) ? String(raw[0] ?? '') : typeof raw === 'string' ? raw : undefined;
    if (text === undefined || text === '') return undefined;
    if (def.kind === 'bool') return text === '1' || text === 'true';
    if (def.kind === 'enum') return (def.options as readonly string[]).includes(text) ? text : undefined;
    const n = Number.parseFloat(text);
    return Number.isFinite(n) ? n : undefined;
}

export const PLATE_MAX_OBJECTS = 64;

export const slicePlateSchema = z.object({
    printerId: z.string().min(1),
    profileId: z.string().min(1),
    name: z.string().trim().min(1).max(80),
    settings: sliceSettingsSchema.default({}),
    objects: z
        .array(
            z.object({
                x: z.number().min(-2000).max(2000),
                y: z.number().min(-2000).max(2000),
                name: z.string().trim().min(1).max(80).optional(),
            }),
        )
        .min(1)
        .max(PLATE_MAX_OBJECTS),
});
export type SlicePlateInput = z.input<typeof slicePlateSchema>;
