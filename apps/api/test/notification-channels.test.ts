import { afterEach, describe, expect, it } from 'bun:test';
import net from 'node:net';
import { type AppSettings, appSettingsSchema, SECRET_MASK } from '@kobralink/shared';
import type { CameraCache } from '../src/bridge/camera';
import { installI18n } from '../src/i18n/locale';
import { NotificationService } from '../src/notifications/notification.service';
import type { PushService } from '../src/notifications/push.service';
import { masked, SettingsController } from '../src/settings/settings.controller';
import type { SettingsService } from '../src/settings/settings.service';

installI18n();

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 0xff, 0xd9]);
const realFetch = globalThis.fetch;
type Call = { url: string; headers: Record<string, string>; body: unknown };

function service(notifications: Record<string, unknown>) {
    const settings: AppSettings = appSettingsSchema.parse({ locale: 'en', notifications });
    const calls: Call[] = [];
    globalThis.fetch = (async (url: string, init: RequestInit) => {
        calls.push({ url: String(url), headers: (init.headers ?? {}) as Record<string, string>, body: init.body });
        return new Response('{}', { status: 200 });
    }) as typeof fetch;
    const svc = new NotificationService(
        { get: () => settings } as unknown as SettingsService,
        { hasSubscribers: async () => false } as unknown as PushService,
    );
    const camera = { hasUrl: true, waitForFrame: async () => JPEG, latestJpeg: null, latestJpegAt: 0 };
    return { svc, calls, camera: camera as unknown as CameraCache };
}

function smtpServer(): Promise<{ port: number; mails: string[]; close: () => void }> {
    const mails: string[] = [];
    const server = net.createServer((socket) => {
        let data = false;
        let buf = '';
        socket.write('220 test ESMTP\r\n');
        socket.on('data', (chunk) => {
            buf += chunk.toString('latin1');
            for (let i = buf.indexOf('\r\n'); i >= 0; i = buf.indexOf('\r\n')) {
                const line = buf.slice(0, i);
                buf = buf.slice(i + 2);
                if (data) {
                    if (line === '.') {
                        data = false;
                        socket.write('250 queued\r\n');
                    } else mails[mails.length - 1] += `${line}\n`;
                } else if (/^EHLO/i.test(line)) socket.write('250-test\r\n250 8BITMIME\r\n');
                else if (/^DATA/i.test(line)) {
                    data = true;
                    mails.push('');
                    socket.write('354 go\r\n');
                } else if (/^QUIT/i.test(line)) socket.end('221 bye\r\n');
                else socket.write('250 ok\r\n');
            }
        });
    });
    return new Promise((resolve) =>
        server.listen(0, '127.0.0.1', () =>
            resolve({ port: (server.address() as net.AddressInfo).port, mails, close: () => server.close() }),
        ),
    );
}

afterEach(() => {
    globalThis.fetch = realFetch;
});

describe('extra notification channels', () => {
    it('posts to Gotify, Pushover and Apprise', async () => {
        const { svc, calls, camera } = service({
            gotifyUrl: 'https://gotify.test/',
            gotifyToken: 'G',
            pushoverUser: 'U',
            pushoverToken: 'P',
            appriseUrl: 'http://apprise.test/notify/k',
        });
        svc.emitCustom('p1', 'Kobra', 'print_finished', { filename: 'a.gcode' }, camera);
        await new Promise((r) => setTimeout(r, 30));
        const gotify = calls.find((c) => c.url === 'https://gotify.test/message') as Call;
        expect(gotify.headers['X-Gotify-Key']).toBe('G');
        expect(JSON.parse(String(gotify.body))).toMatchObject({ title: 'Kobra — print finished', priority: 5 });
        const pushover = (calls.find((c) => c.url.includes('pushover')) as Call).body as FormData;
        expect([pushover.get('token'), pushover.get('user'), pushover.get('priority')]).toEqual(['P', 'U', '0']);
        expect(Buffer.from(await (pushover.get('attachment') as Blob).arrayBuffer())).toEqual(JPEG);
        const apprise = (calls.find((c) => c.url.includes('apprise')) as Call).body as FormData;
        expect([apprise.get('type'), apprise.get('title')]).toEqual(['success', 'Kobra — print finished']);
        expect(apprise.get('attach')).toBeInstanceOf(Blob);
    });

    it('sends Apprise as JSON without a photo', async () => {
        const { svc, calls } = service({ appriseUrl: 'http://apprise.test/notify/k' });
        expect(await svc.test()).toEqual({ delivered: ['apprise'], failed: [] });
        expect(JSON.parse(String(calls[0].body))).toMatchObject({ type: 'success', title: 'Kobralink test' });
    });

    it('sends an email with the camera photo attached', async () => {
        const smtp = await smtpServer();
        try {
            const { svc, camera } = service({
                smtpHost: '127.0.0.1',
                smtpPort: smtp.port,
                smtpFrom: 'kobra@test.local',
                smtpTo: 'me@test.local, you@test.local',
            });
            svc.emitCustom('p1', 'Kobra', 'print_cancelled', { filename: 'a.gcode' }, camera);
            for (let i = 0; i < 100 && smtp.mails.length === 0; i++) await new Promise((r) => setTimeout(r, 20));
            const mail = smtp.mails[0];
            expect(mail).toContain('To: me@test.local, you@test.local');
            expect(mail).toContain('Subject: =?UTF-8?');
            expect(mail).toContain('filename=snapshot.jpg');
            expect(mail).toContain(JPEG.toString('base64'));
        } finally {
            smtp.close();
        }
    });

    it('reports an unreachable SMTP server as a failed channel', async () => {
        const { svc } = service({ smtpHost: '127.0.0.1', smtpPort: 1, smtpTo: 'me@test.local' });
        const res = await svc.test();
        expect(res.delivered).toEqual([]);
        expect(res.failed[0].channel).toBe('email');
    });
});

describe('SMTP password masking', () => {
    const withPassword = appSettingsSchema.parse({ notifications: { smtpPassword: 'hunter2' } });

    it('never returns the stored password', () => {
        expect(masked(withPassword).notifications.smtpPassword).toBe(SECRET_MASK);
        expect(masked(appSettingsSchema.parse({})).notifications.smtpPassword).toBe('');
    });

    it('keeps the stored password when the mask comes back', async () => {
        let patch: unknown = null;
        const ctrl = new SettingsController({
            get: () => withPassword,
            update: async (p: unknown) => {
                patch = p;
                return withPassword;
            },
        } as unknown as SettingsService);
        const res = await ctrl.update({ notifications: { smtpPassword: SECRET_MASK, smtpHost: 'h' } }, {
            user: { role: 'admin' },
        } as never);
        expect(patch).toEqual({ notifications: { smtpHost: 'h' } });
        expect(res.notifications.smtpPassword).toBe(SECRET_MASK);
    });
});
