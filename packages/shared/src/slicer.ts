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
