import { z } from 'zod';

export const SHARE_MAX_HOURS = 24 * 30;

export const createShareLinkSchema = z.object({
    hours: z.number().int().min(1).max(SHARE_MAX_HOURS),
    label: z.string().trim().max(64).default(''),
});
export type CreateShareLinkInput = z.input<typeof createShareLinkSchema>;

export interface ShareLinkDto {
    id: string;
    label: string;
    expiresAt: string;
    createdAt: string;
}

export interface CreatedShareLinkDto extends ShareLinkDto {
    token: string;
}

export interface SharedPrinterDto {
    printerName: string;
    connected: boolean;
    printState: string;
    progress: number;
    currLayer: number;
    totalLayers: number;
    printDurationSec: number;
    remainTimeSec: number;
    nozzleTemp: number;
    nozzleTarget: number;
    bedTemp: number;
    bedTarget: number;
    filename: string;
    thumbnail: string;
    hasCamera: boolean;
    expiresAt: string;
}
