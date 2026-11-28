import { measuredKwh } from '@kobralink/shared';
import { Injectable, Logger } from '@nestjs/common';
import type { PrinterBridge } from '../bridge/printer-bridge';
import { PrismaService } from '../prisma/prisma.service';
import { PowerService } from './power.service';

@Injectable()
export class EnergyService {
    private readonly log = new Logger(EnergyService.name);
    private readonly detached = new Map<string, () => void>();

    constructor(
        private readonly prisma: PrismaService,
        private readonly power: PowerService,
    ) {}

    attach(bridge: PrinterBridge): void {
        const onJob = (phase: 'start' | 'end', jobId: string) => {
            const task = phase === 'start' ? this.onStart(bridge, jobId) : this.onEnd(bridge, jobId);
            void task.catch((e) => this.log.warn(`Energy of ${bridge.config.name}: ${(e as Error).message}`));
        };
        bridge.on('job', onJob);
        this.detached.set(bridge.id, () => bridge.off('job', onJob));
    }

    detach(printerId: string): void {
        this.detached.get(printerId)?.();
        this.detached.delete(printerId);
    }

    async onStart(bridge: PrinterBridge, jobId: string): Promise<void> {
        if (!jobId || !this.power.measuresEnergy(bridge.settings)) return;
        const kwh = await this.power.readKwh(bridge.settings);
        if (kwh === null) return;
        await this.prisma.client.printJob.update({ where: { id: jobId }, data: { energyStartKwh: kwh } });
    }

    async onEnd(bridge: PrinterBridge, jobId: string): Promise<void> {
        if (!jobId || !this.power.measuresEnergy(bridge.settings)) return;
        const job = await this.prisma.client.printJob.findUnique({ where: { id: jobId } });
        if (!job || job.energyStartKwh === null) return;
        const used = measuredKwh(job.energyStartKwh, await this.power.readKwh(bridge.settings));
        if (used === null) return;
        await this.prisma.client.printJob.update({ where: { id: jobId }, data: { energyKwh: used } });
        this.log.log(`Energy of ${job.filename} on ${bridge.config.name}: ${used} kWh`);
    }
}
