import type { QueueTimelineDto } from '@kobralink/shared';
import { Controller, Get, Header, Req, UnauthorizedException } from '@nestjs/common';
import { AllowAnonymous, AuthService } from '@thallesp/nestjs-better-auth';
import type { Request } from 'express';
import { ApiKeyService } from '../auth/api-key.service';
import type { KobralinkAuth } from '../auth/auth';
import { BridgeRegistry } from '../bridge/bridge.registry';
import { m, runWithLocale } from '../i18n/locale';
import { eventUrl } from '../notifications/notification.service';
import { PrismaService } from '../prisma/prisma.service';
import { QueueService } from '../queue/queue.service';
import { SettingsService } from '../settings/settings.service';
import { type CalendarEvent, type PlanInput, planEvents, renderCalendar } from './ical';

@Controller('api/v1')
export class CalendarController {
    constructor(
        private readonly auth: AuthService<KobralinkAuth>,
        private readonly apiKeys: ApiKeyService,
        private readonly registry: BridgeRegistry,
        private readonly prisma: PrismaService,
        private readonly queue: QueueService,
        private readonly settings: SettingsService,
    ) {}

    @Get('calendar.ics')
    @AllowAnonymous()
    @Header('content-type', 'text/calendar; charset=utf-8')
    @Header('cache-control', 'no-store')
    async calendar(@Req() req: Request): Promise<string> {
        const scope = await this.scope(req);
        const now = Date.now();
        const { locale, publicUrl } = this.settings.get();
        const plans = await this.plan(scope);
        return runWithLocale(locale, () => {
            const labels = {
                printing: (printer: string, filename: string) => m.calendar_printing({ printer, filename }),
                scheduled: (printer: string, filename: string) => m.calendar_scheduled({ printer, filename }),
                queued: (printer: string, filename: string) => m.calendar_queued({ printer, filename }),
            };
            const events: CalendarEvent[] = plans.flatMap(({ input, id, name }) => {
                const url = eventUrl(publicUrl, 'print_started', id);
                return planEvents(input, now, labels).map((e) => ({
                    ...e,
                    description: name,
                    ...(url ? { url } : {}),
                }));
            });
            return renderCalendar('Kobralink', events, now);
        });
    }

    @Get('queue/timeline')
    async timeline(): Promise<QueueTimelineDto> {
        const now = Date.now();
        const plans = await this.plan(null);
        const none = () => '';
        return {
            now,
            printers: plans.map(({ input, id, name }) => ({
                id,
                name,
                items: planEvents(input, now, { printing: none, scheduled: none, queued: none }).map((e) => ({
                    id: e.uid,
                    kind: e.kind,
                    filename: e.filename,
                    start: e.start,
                    end: e.end,
                })),
            })),
        };
    }

    private async plan(scope: string | null): Promise<{ id: string; name: string; input: PlanInput }[]> {
        const bridges = this.registry.list().filter((b) => scope === null || b.id === scope);
        const [scheduled, queue] = await Promise.all([
            this.prisma.client.scheduledPrint.findMany({ orderBy: { startAt: 'asc' }, include: { file: true } }),
            this.queue.list(),
        ]);
        return bridges.map((b) => {
            const s = b.snapshot();
            const active = s.printState === 'printing' || s.printState === 'paused';
            return {
                id: b.id,
                name: b.config.name,
                input: {
                    printerId: b.id,
                    printerName: b.config.name,
                    current: active
                        ? { filename: s.filename, elapsedSec: s.printDurationSec, remainSec: s.remainTimeSec }
                        : null,
                    scheduled: scheduled
                        .filter((r) => r.printerId === b.id)
                        .map((r) => ({
                            id: r.id,
                            filename: r.file.filename,
                            startAt: r.startAt.getTime(),
                            estSec: r.file.estPrintTimeSec,
                        })),
                    queue: queue
                        .filter((q) => (q.printerId ?? q.candidates[0]) === b.id)
                        .map((q) => ({ id: q.id, filename: q.filename, estSec: q.estPrintTimeSec })),
                },
            };
        });
    }

    private async scope(req: Request): Promise<string | null> {
        const bearer = req.headers.authorization?.match(/^Bearer\s+(.+)$/i)?.[1];
        const key = bearer ?? (typeof req.query.key === 'string' ? req.query.key : '');
        if (key) {
            const verified = await this.apiKeys.verify(key, ['calendar']);
            if (!verified) throw new UnauthorizedException();
            return verified.printerId;
        }
        const headers = new Headers();
        if (req.headers.cookie) headers.set('cookie', req.headers.cookie);
        if (!(await this.auth.api.getSession({ headers }))) throw new UnauthorizedException();
        return null;
    }
}
