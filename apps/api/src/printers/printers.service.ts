import { fetchPrinterCredentials } from '@kobralink/kobra-protocol';
import {
    type AddPrinterInput,
    DEFAULT_MOONRAKER_PORT,
    mergePatch,
    type Printer as PrinterDto,
    type PrinterProtocol,
    type PrinterSettings,
    printerSettingsSchema,
    SECRET_MASK,
    type UpdatePrinterInput,
} from '@kobralink/shared';
import { ConflictException, Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { detectMoonraker } from '../bridge/moonraker-client';
import type { BridgePrinterConfig } from '../bridge/printer-bridge';
import { loadEnv } from '../config/env';
import type { Printer } from '../generated/prisma/client';
import { m, protocolErrorMessage } from '../i18n/locale';
import { PrismaService } from '../prisma/prisma.service';

export const FIRST_MOONRAKER_PORT = 7125;

type DetectedPrinter = Pick<
    Printer,
    'ip' | 'mqttPort' | 'username' | 'password' | 'deviceId' | 'modeId' | 'model' | 'protocol'
> & { name: string; buildVolumeMm?: PrinterSettings['profile']['buildVolumeMm'] };

function asProtocol(raw: string): PrinterProtocol {
    return raw === 'moonraker' ? 'moonraker' : 'kobra';
}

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
            protocol: asProtocol(p.protocol),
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
            protocol: asProtocol(p.protocol),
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

    private async kobra(ip: string): Promise<DetectedPrinter> {
        const creds = await this.credentials(ip);
        if (!creds.username || !creds.password || !creds.deviceId) {
            throw new ConflictException(m.api_no_credentials());
        }
        return {
            name: creds.model || 'Anycubic Kobra',
            ip: creds.printerIp || ip,
            mqttPort: 9883,
            username: creds.username,
            password: creds.password,
            deviceId: creds.deviceId,
            modeId: creds.modeId,
            model: creds.model,
            protocol: 'kobra',
        };
    }

    private async moonraker(ip: string, port = DEFAULT_MOONRAKER_PORT, apiKey = ''): Promise<DetectedPrinter> {
        const info = await detectMoonraker({ host: ip, port, apiKey }).catch((e) => {
            throw new ServiceUnavailableException(protocolErrorMessage(e));
        });
        return {
            name: info.hostname || 'Klipper',
            ip,
            mqttPort: port,
            username: '',
            password: apiKey,
            deviceId: `moonraker@${ip}:${port}`,
            modeId: 'moonraker',
            model: 'Klipper',
            protocol: 'moonraker',
            buildVolumeMm: info.buildVolumeMm,
        };
    }

    private async detect(input: AddPrinterInput): Promise<DetectedPrinter> {
        const moonraker = () => this.moonraker(input.ip, input.port, input.apiKey);
        if (input.protocol === 'moonraker') return moonraker();
        if (input.protocol === 'kobra') return this.kobra(input.ip);
        try {
            return await this.kobra(input.ip);
        } catch (kobraError) {
            if (kobraError instanceof ConflictException) throw kobraError;
            return moonraker().catch((moonrakerError: Error) => {
                throw new ServiceUnavailableException(
                    m.api_printer_not_detected({
                        kobra: (kobraError as Error).message,
                        moonraker: moonrakerError.message,
                    }),
                );
            });
        }
    }

    async add(input: AddPrinterInput): Promise<Printer> {
        const { name, buildVolumeMm, ...found } = await this.detect(input);
        const existing = await this.prisma.client.printer.findFirst({
            where: { deviceId: found.deviceId },
        });
        if (existing) throw new ConflictException(m.api_printer_exists({ name: existing.name }));
        const httpPort = input.httpPort ?? (await this.nextFreePort());
        this.refuseApiPort(httpPort);
        const clash = await this.prisma.client.printer.findUnique({ where: { httpPort } });
        if (clash) throw new ConflictException(m.api_port_in_use({ port: httpPort, name: clash.name }));
        const settings = printerSettingsSchema.parse(buildVolumeMm ? { profile: { buildVolumeMm } } : {});
        return this.prisma.client.printer.create({
            data: { ...found, name: input.name?.trim() || name, httpPort, settings: JSON.stringify(settings) },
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
        const found =
            current.protocol === 'moonraker'
                ? await this.moonraker(current.ip, current.mqttPort, current.password)
                : await this.kobra(current.ip);
        return this.prisma.client.printer.update({
            where: { id },
            data: {
                username: found.username,
                password: found.password,
                deviceId: found.deviceId,
                modeId: found.modeId,
                model: found.model,
            },
        });
    }

    async remove(id: string): Promise<void> {
        await this.findOne(id);
        await this.prisma.client.printer.delete({ where: { id } });
    }
}
