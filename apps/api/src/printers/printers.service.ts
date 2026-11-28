import { fetchPrinterCredentials } from '@kobralink/kobra-protocol';
import {
    type AddPrinterInput,
    mergePatch,
    type Printer as PrinterDto,
    type PrinterSettings,
    printerSettingsSchema,
    SECRET_MASK,
    type UpdatePrinterInput,
} from '@kobralink/shared';
import { ConflictException, Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import type { BridgePrinterConfig } from '../bridge/printer-bridge';
import { loadEnv } from '../config/env';
import type { Printer } from '../generated/prisma/client';
import { m, protocolErrorMessage } from '../i18n/locale';
import { PrismaService } from '../prisma/prisma.service';

export const FIRST_MOONRAKER_PORT = 7125;

@Injectable()
export class PrintersService {
    constructor(private readonly prisma: PrismaService) {}

    static parseSettings(raw: string): PrinterSettings {
        try {
            return printerSettingsSchema.parse(JSON.parse(raw || '{}'));
        } catch {
            return printerSettingsSchema.parse({});
        }
    }

    static maskSecrets(s: PrinterSettings): PrinterSettings {
        return s.plugPassword ? { ...s, plugPassword: SECRET_MASK } : s;
    }

    static toDto(p: Printer): PrinterDto {
        return {
            id: p.id,
            name: p.name,
            ip: p.ip,
            mqttPort: p.mqttPort,
            username: p.username,
            deviceId: p.deviceId,
            modeId: p.modeId,
            model: p.model,
            httpPort: p.httpPort,
            settings: PrintersService.maskSecrets(PrintersService.parseSettings(p.settings)),
            maintenance: p.maintenance,
            awaitingBedClear: p.awaitingBedClear,
            createdAt: p.createdAt.toISOString(),
        };
    }

    static toBridgeConfig(p: Printer): BridgePrinterConfig {
        return {
            id: p.id,
            name: p.name,
            ip: p.ip,
            mqttPort: p.mqttPort,
            username: p.username,
            password: p.password,
            deviceId: p.deviceId,
            modeId: p.modeId,
            model: p.model,
            httpPort: p.httpPort,
            settings: PrintersService.parseSettings(p.settings),
        };
    }

    async findAll(): Promise<Printer[]> {
        return this.prisma.client.printer.findMany({ orderBy: { createdAt: 'asc' } });
    }

    async findOne(id: string): Promise<Printer> {
        const p = await this.prisma.client.printer.findUnique({ where: { id } });
        if (!p) throw new NotFoundException(m.api_printer_not_found());
        return p;
    }

    private async nextFreePort(): Promise<number> {
        const used = new Set(
            (await this.prisma.client.printer.findMany({ select: { httpPort: true } })).map((p) => p.httpPort),
        );
        let port = FIRST_MOONRAKER_PORT;
        used.add(loadEnv().port);
        while (used.has(port)) port++;
        return port;
    }

    private refuseApiPort(port: number): void {
        if (port === loadEnv().port) throw new ConflictException(m.api_port_in_use({ port, name: 'Kobralink' }));
    }

    private async credentials(ip: string) {
        try {
            return await fetchPrinterCredentials(ip);
        } catch (e) {
            throw new ServiceUnavailableException(protocolErrorMessage(e));
        }
    }

    async add(input: AddPrinterInput): Promise<Printer> {
        const creds = await this.credentials(input.ip);
        if (!creds.username || !creds.password || !creds.deviceId) {
            throw new ConflictException(m.api_no_credentials());
        }
        const existing = await this.prisma.client.printer.findFirst({
            where: { deviceId: creds.deviceId },
        });
        if (existing) throw new ConflictException(m.api_printer_exists({ name: existing.name }));
        const httpPort = input.httpPort ?? (await this.nextFreePort());
        this.refuseApiPort(httpPort);
        const clash = await this.prisma.client.printer.findUnique({ where: { httpPort } });
        if (clash) throw new ConflictException(m.api_port_in_use({ port: httpPort, name: clash.name }));
        return this.prisma.client.printer.create({
            data: {
                name: input.name?.trim() || creds.model || 'Anycubic Kobra',
                ip: creds.printerIp || input.ip,
                username: creds.username,
                password: creds.password,
                deviceId: creds.deviceId,
                modeId: creds.modeId,
                model: creds.model,
                httpPort,
                settings: JSON.stringify(printerSettingsSchema.parse({})),
            },
        });
    }

    async update(id: string, input: UpdatePrinterInput): Promise<Printer> {
        const current = await this.findOne(id);
        if (input.httpPort && input.httpPort !== current.httpPort) {
            this.refuseApiPort(input.httpPort);
            const clash = await this.prisma.client.printer.findUnique({
                where: { httpPort: input.httpPort },
            });
            if (clash) throw new ConflictException(m.api_port_in_use({ port: input.httpPort, name: clash.name }));
        }
        const keepPassword = input.settings?.plugPassword === SECRET_MASK;
        const patch = keepPassword ? { ...input.settings, plugPassword: undefined } : input.settings;
        const settings = patch
            ? printerSettingsSchema.parse(mergePatch(PrintersService.parseSettings(current.settings), patch))
            : undefined;
        return this.prisma.client.printer.update({
            where: { id },
            data: {
                name: input.name,
                ip: input.ip,
                httpPort: input.httpPort,
                settings: settings ? JSON.stringify(settings) : undefined,
            },
        });
    }

    async refreshCredentials(id: string): Promise<Printer> {
        const current = await this.findOne(id);
        const creds = await this.credentials(current.ip);
        return this.prisma.client.printer.update({
            where: { id },
            data: {
                username: creds.username,
                password: creds.password,
                deviceId: creds.deviceId,
                modeId: creds.modeId,
                model: creds.model,
            },
        });
    }

    async remove(id: string): Promise<void> {
        await this.findOne(id);
        await this.prisma.client.printer.delete({ where: { id } });
    }
}
