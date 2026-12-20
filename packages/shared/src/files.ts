import { z } from 'zod';
import type { JobCost } from './cost';
import { printerTagSchema } from './printer';
import type { SpoolUsageEntry } from './spools';

export const FAILURE_REASONS = [
    'spaghetti',
    'adhesion',
    'clog',
    'filament_runout',
    'layer_shift',
    'power_loss',
    'user_cancel',
    'quality',
    'other',
] as const;
export type FailureReason = (typeof FAILURE_REASONS)[number];

export interface GcodeFilament {
    slotIndex: number;
    colorHex: string;
    material: string;
    isUsed: boolean;
    usedMm?: number | null;
    usedG?: number | null;
}

export interface GcodeFileDto {
    id: string;
    printerId: string | null;
    filename: string;
    sizeBytes: number;
    md5: string;
    estPrintTimeSec: number;
    layerHeight: number;
    firstLayerHeight: number;
    thumbnail: string | null;
    filaments: GcodeFilament[];
    objects: string[];
    hasSvg: boolean;
    webUnverified: boolean;
    copyInfo: CopyInfo | null;
    tags: string[];
    createdAt: string;
    lastJob: { status: string; startedAt: string; durationSec: number | null } | null;
}

export interface PrintJobDto {
    id: string;
    printerId: string;
    fileId: string | null;
    filename: string;
    status: 'printing' | 'completed' | 'cancelled' | 'error';
    startedAt: string;
    finishedAt: string | null;
    durationSec: number | null;
    estimatedSec: number;
    filamentMm: number;
    spoolUsage: SpoolUsageEntry[];
    thumbnail: string | null;
    errorCode: number;
    errorMsg: string;
    failureReason: FailureReason | '';
    note: string;
    hasSnapshot: boolean;
    pausedAt: string | null;
    energyKwh: number | null;
    cost: JobCost | null;
}

export const updatePrintJobSchema = z.object({
    failureReason: z.union([z.literal(''), z.enum(FAILURE_REASONS)]).optional(),
    note: z.string().trim().max(500).optional(),
});
export type UpdatePrintJobInput = z.infer<typeof updatePrintJobSchema>;

export const cancelPrintSchema = z
    .object({ reason: z.union([z.literal(''), z.enum(FAILURE_REASONS)]).optional() })
    .optional()
    .transform((v) => ({ reason: v?.reason ?? '' }));
export type CancelPrintInput = z.input<typeof cancelPrintSchema>;

export const COPY_BLOCKERS = [
    'no_objects',
    'by_object',
    'absolute_e',
    'relative_xy',
    'malformed',
    'shared_features',
] as const;
export type CopyBlocker = (typeof COPY_BLOCKERS)[number];

export interface CopyRect {
    minX: number;
    minY: number;
    maxX: number;
    maxY: number;
}

export interface CopyInfo {
    blocker: CopyBlocker | null;
    bounds: CopyRect | null;
    obstacles: CopyRect[];
    bed: { x: number; y: number } | null;
    timeShare: number;
    segmentMm: number[];
}

export const MAX_COPIES = 50;
export const COPY_GAP_MM = 8;

function copyCandidates(info: CopyInfo, bed: { x: number; y: number }): { dx: number; dy: number }[] {
    const b = info.bounds;
    if (!b || info.blocker) return [];
    const sx = b.maxX - b.minX + COPY_GAP_MM;
    const sy = b.maxY - b.minY + COPY_GAP_MM;
    const out: { dx: number; dy: number; d: number }[] = [];
    for (let i = -Math.floor(b.minX / sx); i <= Math.floor((bed.x - b.maxX) / sx); i++) {
        for (let j = -Math.floor(b.minY / sy); j <= Math.floor((bed.y - b.maxY) / sy); j++) {
            if (i === 0 && j === 0) continue;
            const dx = i * sx;
            const dy = j * sy;
            const hit = info.obstacles.some(
                (o) =>
                    b.minX + dx - COPY_GAP_MM / 2 <= o.maxX &&
                    o.minX <= b.maxX + dx + COPY_GAP_MM / 2 &&
                    b.minY + dy - COPY_GAP_MM / 2 <= o.maxY &&
                    o.minY <= b.maxY + dy + COPY_GAP_MM / 2,
            );
            if (!hit) out.push({ dx, dy, d: dx * dx + dy * dy });
        }
    }
    return out.sort((a, b) => a.d - b.d || a.dy - b.dy || a.dx - b.dx).map(({ dx, dy }) => ({ dx, dy }));
}

export function copyOffsets(
    info: CopyInfo,
    bed: { x: number; y: number },
    quantity: number,
): { dx: number; dy: number }[] | null {
    if (quantity <= 1) return [];
    const all = copyCandidates(info, bed);
    return all.length >= quantity - 1 ? all.slice(0, quantity - 1) : null;
}

export function maxCopies(info: CopyInfo | null, bed: { x: number; y: number } | null): number {
    if (!info || !bed) return 1;
    return Math.min(MAX_COPIES, copyCandidates(info, bed).length + 1);
}

export function withCopies<T extends Pick<GcodeFileDto, 'estPrintTimeSec' | 'filaments' | 'copyInfo'>>(
    file: T,
    quantity: number,
): T {
    const info = file.copyInfo;
    if (quantity <= 1 || !info) return file;
    const extra = quantity - 1;
    return {
        ...file,
        estPrintTimeSec: Math.round(file.estPrintTimeSec * (1 + extra * info.timeShare)),
        filaments: file.filaments.map((f) => {
            const add = extra * (info.segmentMm[f.slotIndex] ?? 0);
            if (!add || f.usedMm == null) return f;
            const usedMm = f.usedMm + add;
            const usedG = f.usedG == null || f.usedMm <= 0 ? f.usedG : (f.usedG * usedMm) / f.usedMm;
            return { ...f, usedMm, usedG: usedG == null ? usedG : Math.round(usedG * 100) / 100 };
        }),
    };
}

export const filamentAssignmentSchema = z.object({
    paintIndex: z.number().int().min(0).max(63),
    slotIndex: z.number().int().min(-1).max(63),
    isUsed: z.boolean().default(true),
});
export type FilamentAssignment = z.input<typeof filamentAssignmentSchema>;

export const startPrintSchema = z.object({
    fileId: z.string(),
    autoLeveling: z.boolean().optional(),
    excludedObjects: z.array(z.string().min(1)).max(500).default([]),
    filamentAssignments: z.array(filamentAssignmentSchema).max(64).optional(),
    vibrationCompensation: z.boolean().optional(),
    flowCalibration: z.boolean().optional(),
    timelapse: z.boolean().optional(),
    failureDetection: z.boolean().optional(),
    quantity: z
        .number()
        .int()
        .min(1)
        .max(MAX_COPIES)
        .optional()
        .describe('Number of identical pieces printed side by side on the bed, 1 by default'),
    pauseLayers: z
        .array(z.number().int().min(2).max(100_000))
        .max(20)
        .optional()
        .describe('Layers (2 and up) before which the printer pauses, to swap filament or insert magnets or nuts'),
});

export const setFileTagsSchema = z.object({ tags: z.array(printerTagSchema).max(20) });
export type SetFileTagsInput = z.infer<typeof setFileTagsSchema>;

export const skipObjectsSchema = z.object({ names: z.array(z.string().min(1)).min(1).max(500) });
export type SkipObjectsInput = z.infer<typeof skipObjectsSchema>;

export interface FileObjectsDto {
    names: string[];
    svgB64: string;
}

export interface SkipStateDto {
    filename: string;
    objects: string[];
    skipped: string[];
    svgB64: string;
    ts: number;
}
export type StartPrintInput = z.input<typeof startPrintSchema>;

export const TEST_MODEL_FOLDER = 'test_model';
export const PRINTER_FILE_LIST_LIMIT = 256;

export interface PrinterFileDto {
    filename: string;
    sizeBytes: number;
    timestamp: number;
    folder: string | null;
}

export interface PrinterFileListDto {
    files: PrinterFileDto[];
    testModels: PrinterFileDto[];
    truncated: boolean;
}

export function printerFilePath(file: Pick<PrinterFileDto, 'filename' | 'folder'>): string {
    return file.folder ? `${file.folder}/${file.filename}` : file.filename;
}

export function splitPrinterFilePath(path: string): { folder: string | null; filename: string } | null {
    const parts = path.replace(/^\/+/, '').split('/');
    if (parts.length === 1 && parts[0]) return { folder: null, filename: parts[0] };
    if (parts.length === 2 && parts[0] === TEST_MODEL_FOLDER && parts[1]) {
        return { folder: TEST_MODEL_FOLDER, filename: parts[1] };
    }
    return null;
}

const rootPrinterFile = z
    .string()
    .min(1)
    .refine((name) => !name.includes('/'));

export const deletePrinterFilesSchema = z.object({ filenames: z.array(rootPrinterFile).min(1).max(200) });
export type DeletePrinterFilesInput = z.infer<typeof deletePrinterFilesSchema>;

export const printPrinterFileSchema = z.object({
    filename: z
        .string()
        .min(1)
        .refine((path) => splitPrinterFilePath(path) !== null),
    sizeBytes: z.number().int().min(0).default(0),
    autoLeveling: z.boolean().optional(),
});
export type PrintPrinterFileInput = z.input<typeof printPrinterFileSchema>;
