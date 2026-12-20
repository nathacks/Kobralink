import { createHash, randomBytes } from 'node:crypto';
import type {
    CreatedShareLinkDto,
    CreateShareLinkInput,
    PrinterLiveState,
    SharedPrinterDto,
    ShareLinkDto,
} from '@kobralink/shared';
import { Injectable, NotFoundException } from '@nestjs/common';
import { BridgeRegistry } from '../bridge/bridge.registry';
import type { PrinterBridge } from '../bridge/printer-bridge';
import { PrismaService } from '../prisma/prisma.service';

const TOKEN_FORMAT = /^[A-Za-z0-9_-]{32}$/;

export function hashToken(token: string): string {
    return createHash('sha256').update(token).digest('hex');
}

function toDto(r: { id: string; label: string; expiresAt: Date; createdAt: Date }): ShareLinkDto {
    return { id: r.id, label: r.label, expiresAt: r.expiresAt.toISOString(), createdAt: r.createdAt.toISOString() };
}

export function sharedView(name: string, s: PrinterLiveState, expiresAt: Date): SharedPrinterDto {
    return {
        printerName: name,
        connected: s.connected,
        printState: s.printState,
        progress: s.progress,
        currLayer: s.currLayer,
        totalLayers: s.totalLayers,
        printDurationSec: s.printDurationSec,
        remainTimeSec: s.remainTimeSec,
        nozzleTemp: s.nozzleTemp,
        nozzleTarget: s.nozzleTarget,
        bedTemp: s.bedTemp,
        bedTarget: s.bedTarget,
        filename: s.filename,
        thumbnail: s.thumbnail,
        hasCamera: Boolean(s.cameraUrl),
        expiresAt: expiresAt.toISOString(),
    };
}

@Injectable()
export class ShareService {
    constructor(
        private readonly prisma: PrismaService,
        private readonly registry: BridgeRegistry,
    ) {}

    async create(printerId: string, input: Required<CreateShareLinkInput>): Promise<CreatedShareLinkDto> {
        if (!this.registry.has(printerId)) throw new NotFoundException();
        const token = randomBytes(24).toString('base64url');
        const row = await this.prisma.client.shareLink.create({
            data: {
                printerId,
                tokenHash: hashToken(token),
                label: input.label,
                expiresAt: new Date(Date.now() + input.hours * 3600_000),
            },
        });
        return { ...toDto(row), token };
    }

    async list(printerId: string): Promise<ShareLinkDto[]> {
        await this.prisma.client.shareLink.deleteMany({ where: { expiresAt: { lte: new Date() } } });
        const rows = await this.prisma.client.shareLink.findMany({
            where: { printerId },
            orderBy: { createdAt: 'desc' },
        });
        return rows.map(toDto);
    }

    async remove(printerId: string, id: string): Promise<void> {
        const done = await this.prisma.client.shareLink.deleteMany({ where: { id, printerId } });
        if (!done.count) throw new NotFoundException();
    }

    async resolve(token: string): Promise<{ bridge: PrinterBridge; expiresAt: Date }> {
        if (!TOKEN_FORMAT.test(token)) throw new NotFoundException();
        const row = await this.prisma.client.shareLink.findUnique({ where: { tokenHash: hashToken(token) } });
        if (!row || row.expiresAt.getTime() <= Date.now() || !this.registry.has(row.printerId)) {
            throw new NotFoundException();
        }
        return { bridge: this.registry.get(row.printerId), expiresAt: row.expiresAt };
    }
}
