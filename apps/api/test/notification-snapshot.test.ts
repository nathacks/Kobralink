import { afterEach, describe, expect, it } from 'bun:test';
import { type AppSettings, appSettingsSchema } from '@kobralink/shared';
import type { CameraCache } from '../src/bridge/camera';
import { installI18n } from '../src/i18n/locale';
import { NotificationService } from '../src/notifications/notification.service';
import type { PushService } from '../src/notifications/push.service';
import type { SettingsService } from '../src/settings/settings.service';

installI18n();

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 0xff, 0xd9]);
const realFetch = globalThis.fetch;

type Call = { url: string; method: string; headers: Record<string, string>; body: unknown };

function setup(notifications: Record<string, unknown>, fail: (c: Call) => boolean = () => false) {
    const settings: AppSettings = appSettingsSchema.parse({
        locale: 'en',
        notifications: {
            discordUrl: 'https://discord.test/hook',
            telegramToken: 'T',
            telegramChatId: '42',
            ntfyUrl: 'https://ntfy.test/topic',
            ...notifications,
        },
    });
    const calls: Call[] = [];
    globalThis.fetch = (async (url: string, init: RequestInit) => {
        const call = {
            url: String(url),
            method: init.method ?? 'GET',
            headers: (init.headers ?? {}) as Record<string, string>,
            body: init.body,
        };
        calls.push(call);
        return new Response('{}', { status: fail(call) ? 400 : 200 });
    }) as typeof fetch;
    const svc = new NotificationService(
        { get: () => settings } as unknown as SettingsService,
        { hasSubscribers: async () => false } as unknown as PushService,
    );
    const camera = { hasUrl: true, waitForFrame: async () => JPEG, latestJpeg: null, latestJpegAt: 0 };
    const send = async (type: 'print_finished' | 'queue_next') => {
        svc.emitCustom('p1', 'Kobra', type, { filename: 'a.gcode' }, camera as unknown as CameraCache);
        await new Promise((r) => setTimeout(r, 20));
        return calls;
    };
    return { send, calls };
}

afterEach(() => {
    globalThis.fetch = realFetch;
});

describe('camera photo in notifications', () => {
    it('attaches the photo on Discord, Telegram and ntfy at the end of a print', async () => {
        const calls = await setup({}).send('print_finished');
        const discord = calls.find((c) => c.url.startsWith('https://discord.test'));
        expect(discord?.body).toBeInstanceOf(FormData);
        const form = discord?.body as FormData;
        expect(JSON.parse(String(form.get('payload_json'))).embeds[0].image.url).toBe('attachment://snapshot.jpg');
        expect(Buffer.from(await (form.get('files[0]') as Blob).arrayBuffer())).toEqual(JPEG);
        const telegram = calls.find((c) => c.url.includes('api.telegram.org')) as Call;
        expect(telegram.url).toEndWith('/botT/sendPhoto');
        expect((telegram.body as FormData).get('chat_id')).toBe('42');
        const ntfy = calls.find((c) => c.url.startsWith('https://ntfy.test')) as Call;
        expect(ntfy.method).toBe('PUT');
        expect(ntfy.headers.Filename).toBe('snapshot.jpg');
        expect(ntfy.headers.Message).toContain('a.gcode');
        expect(Buffer.from(ntfy.body as Uint8Array)).toEqual(JPEG);
    });

    it('sends text only for events without a photo or when the setting is off', async () => {
        for (const calls of [
            await setup({}).send('queue_next'),
            await setup({ snapshot: false }).send('print_finished'),
        ]) {
            expect(calls).toHaveLength(3);
            expect(calls.some((c) => c.body instanceof FormData || c.body instanceof Uint8Array)).toBe(false);
            expect(calls.find((c) => c.url.includes('telegram'))?.url).toEndWith('/sendMessage');
        }
    });

    it('falls back to text when the channel refuses the photo', async () => {
        const calls = await setup({ discordUrl: '', telegramToken: '' }, (c) => c.method === 'PUT').send(
            'print_finished',
        );
        expect(calls.map((c) => c.method)).toEqual(['PUT', 'POST']);
        expect(calls[1].body).toContain('a.gcode');
    });
});
