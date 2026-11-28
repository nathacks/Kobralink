import { afterAll, afterEach, beforeAll, describe, expect, it } from 'bun:test';
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { appSettingsSchema, printerSettingsSchema, SECRET_MASK } from '@kobralink/shared';
import type { BridgeRegistry } from '../src/bridge/bridge.registry';
import { HaApiService } from '../src/home-assistant/ha-api.service';
import { shellyPlug, tasmotaPlug } from '../src/home-assistant/plugs';
import { PowerService } from '../src/home-assistant/power.service';
import { tapoPlug } from '../src/home-assistant/tapo';
import { installI18n, m } from '../src/i18n/locale';
import { PrintersController } from '../src/printers/printers.controller';
import { PrintersService } from '../src/printers/printers.service';
import type { SettingsService } from '../src/settings/settings.service';
import { seedPrinter, type TestDb, testDb } from './helpers/db';

installI18n();

const realFetch = globalThis.fetch;
const calls: string[] = [];
type Handler = (url: URL, init: RequestInit) => Response | Promise<Response>;

function serve(handler: Handler) {
    globalThis.fetch = (async (url: string, init: RequestInit = {}) => {
        const u = new URL(url);
        calls.push(`${init.method ?? 'GET'} ${u.pathname}${u.search}`);
        return handler(u, init);
    }) as unknown as typeof fetch;
}

afterEach(() => {
    globalThis.fetch = realFetch;
    calls.length = 0;
});

describe('Shelly', () => {
    it('switches relay 0 and reads its state and total energy', async () => {
        serve((u) =>
            u.pathname === '/rpc/Switch.GetStatus'
                ? Response.json({ id: 0, output: true, apower: 120, aenergy: { total: 1534.5 } })
                : Response.json({ was_on: false }),
        );
        const plug = shellyPlug('192.168.1.20');
        await plug.set(true);
        expect(await plug.state()).toBe(true);
        expect(await plug.readKwh()).toBe(1.5345);
        expect(calls).toEqual([
            'GET /rpc/Switch.Set?id=0&on=true',
            'GET /rpc/Switch.GetStatus?id=0',
            'GET /rpc/Switch.GetStatus?id=0',
        ]);
    });

    it('reports an unreachable or protected plug', async () => {
        serve(() => new Response('', { status: 401 }));
        await expect(shellyPlug('h').state()).rejects.toThrow(m.api_plug_auth_failed());
        globalThis.fetch = (async () => {
            throw new TypeError('fetch failed');
        }) as unknown as typeof fetch;
        await expect(shellyPlug('h').set(false)).rejects.toThrow(m.api_plug_unreachable());
    });
});

describe('Tasmota', () => {
    it('sends Power commands and reads the energy total', async () => {
        serve((u) => {
            const c = u.searchParams.get('cmnd');
            if (c === 'Status 8') return Response.json({ StatusSNS: { ENERGY: { Total: 42.125 } } });
            return Response.json({ POWER: c === 'Power Off' ? 'OFF' : 'ON' });
        });
        const plug = tasmotaPlug('tasmota.local');
        await plug.set(false);
        expect(await plug.state()).toBe(true);
        expect(await plug.readKwh()).toBe(42.125);
        expect(calls[0]).toBe('GET /cm?cmnd=Power%20Off');
    });

    it('reads no energy from a plug without a meter', async () => {
        serve(() => Response.json({ StatusSNS: {} }));
        expect(await tasmotaPlug('h').readKwh()).toBeNull();
    });
});

const sha = (alg: string, ...parts: Buffer[]) => createHash(alg).update(Buffer.concat(parts)).digest();

function fakeTapo(username: string, password: string) {
    const auth = sha('sha256', sha('sha1', Buffer.from(username)), sha('sha1', Buffer.from(password)));
    const device = { device_on: false, month_energy: 2500 };
    const state = { handshakes: 0, expireNext: false, local: Buffer.alloc(0), remote: Buffer.alloc(0) };
    const derive = () => {
        const L = state.local;
        const R = state.remote;
        const key = sha('sha256', Buffer.from('lsk'), L, R, auth).subarray(0, 16);
        const iv = sha('sha256', Buffer.from('iv'), L, R, auth).subarray(0, 12);
        const sig = sha('sha256', Buffer.from('ldk'), L, R, auth).subarray(0, 28);
        return { key, iv, sig };
    };
    const handler: Handler = async (u, init) => {
        const body = Buffer.from(init.body as Uint8Array);
        const cookie = (init.headers as Record<string, string> | undefined)?.cookie;
        if (u.pathname === '/app/handshake1') {
            state.handshakes++;
            state.local = body;
            state.remote = randomBytes(16);
            const hash = sha('sha256', state.local, state.remote, auth);
            return new Response(new Uint8Array(Buffer.concat([state.remote, hash])), {
                headers: { 'set-cookie': `TP_SESSIONID=s${state.handshakes};TIMEOUT=86400` },
            });
        }
        if (u.pathname === '/app/handshake2') {
            const ok =
                cookie === `TP_SESSIONID=s${state.handshakes}` &&
                body.equals(sha('sha256', state.remote, state.local, auth));
            return new Response('', { status: ok ? 200 : 403 });
        }
        if (state.expireNext || cookie !== `TP_SESSIONID=s${state.handshakes}`) {
            state.expireNext = false;
            return new Response('', { status: 403 });
        }
        const seq = Buffer.alloc(4);
        seq.writeInt32BE(Number(u.searchParams.get('seq')));
        const { key, iv, sig } = derive();
        const ct = body.subarray(32);
        expect(body.subarray(0, 32).equals(sha('sha256', sig, seq, ct))).toBe(true);
        const d = createDecipheriv('aes-128-cbc', key, Buffer.concat([iv, seq]));
        const req = JSON.parse(Buffer.concat([d.update(ct), d.final()]).toString()) as {
            method: string;
            params?: { device_on?: boolean };
        };
        let result: object = {};
        if (req.method === 'set_device_info') device.device_on = Boolean(req.params?.device_on);
        if (req.method === 'get_device_info') result = { device_on: device.device_on };
        if (req.method === 'get_energy_usage') result = { month_energy: device.month_energy, current_power: 95000 };
        const c = createCipheriv('aes-128-cbc', key, Buffer.concat([iv, seq]));
        const out = Buffer.concat([c.update(JSON.stringify({ error_code: 0, result })), c.final()]);
        return new Response(new Uint8Array(Buffer.concat([sha('sha256', sig, seq, out), out])));
    };
    return { handler, device, state };
}

describe('Tapo (KLAP)', () => {
    it('performs the handshake, switches the plug and reads the month energy', async () => {
        const tapo = fakeTapo('me@example.com', 'secret');
        serve(tapo.handler);
        const plug = tapoPlug('10.0.0.5', 'me@example.com', 'secret');
        await plug.set(true);
        expect(tapo.device.device_on).toBe(true);
        expect(await plug.state()).toBe(true);
        expect(await plug.readKwh()).toBe(2.5);
        expect(tapo.state.handshakes).toBe(1);
    });

    it('starts a new session when the plug drops the old one', async () => {
        const tapo = fakeTapo('a@b.c', 'pw2');
        serve(tapo.handler);
        const plug = tapoPlug('10.0.0.6', 'a@b.c', 'pw2');
        expect(await plug.state()).toBe(false);
        tapo.state.expireNext = true;
        expect(await plug.state()).toBe(false);
        expect(tapo.state.handshakes).toBe(2);
    });

    it('refuses wrong credentials without retrying', async () => {
        const tapo = fakeTapo('a@b.c', 'right');
        serve(tapo.handler);
        await expect(tapoPlug('10.0.0.7', 'a@b.c', 'wrong').state()).rejects.toThrow(m.api_plug_auth_failed());
        expect(tapo.state.handshakes).toBe(1);
    });
});

describe('PowerService plug types', () => {
    const ha = new HaApiService({ get: () => appSettingsSchema.parse({}) } as unknown as SettingsService);
    const power = new PowerService(ha);

    it('drives a Shelly by its address and measures its energy', async () => {
        serve(() => Response.json({ output: false, aenergy: { total: 1000 } }));
        const s = printerSettingsSchema.parse({ plugType: 'shelly', plugHost: '192.168.1.20' });
        expect(power.configured(s)).toBe(true);
        expect(power.measuresEnergy(s)).toBe(true);
        expect(await power.state(s)).toBe('off');
        expect(await power.readKwh(s)).toBe(1);
        expect(await power.test(s)).toEqual({ ok: true, state: 'off', kwh: 1, message: '' });
    });

    it('needs an address for a device plug and measures nothing on plain URLs', async () => {
        const noHost = printerSettingsSchema.parse({ plugType: 'tasmota' });
        expect(power.configured(noHost)).toBe(false);
        expect((await power.test(noHost)).ok).toBe(false);
        const urls = printerSettingsSchema.parse({
            plugType: 'url',
            powerOnUrl: 'http://p/on',
            plugSwitch: 'switch.x',
        });
        expect(power.configured(urls)).toBe(true);
        expect(power.measuresEnergy(urls)).toBe(false);
        expect(await power.readKwh(urls)).toBeNull();
    });

    it('rejects a plug address that is not a host', () => {
        expect(printerSettingsSchema.safeParse({ plugHost: 'http://evil/x' }).success).toBe(false);
        expect(printerSettingsSchema.safeParse({ plugHost: 'plug.lan:8080' }).success).toBe(true);
    });
});

describe('Tapo password', () => {
    let db: TestDb;
    beforeAll(async () => {
        db = await testDb();
        await seedPrinter(db.client, 'p1');
    });
    afterAll(() => db.close());

    it('keeps the saved password when the form sends the mask back', async () => {
        const svc = new PrintersService(db.prisma);
        await svc.update('p1', { settings: { plugType: 'tapo', plugPassword: 'secret' } });
        await svc.update('p1', { settings: { plugPassword: SECRET_MASK, plugHost: '10.0.0.2' } });
        const saved = PrintersService.parseSettings((await svc.findOne('p1')).settings);
        expect(saved).toMatchObject({ plugType: 'tapo', plugPassword: 'secret', plugHost: '10.0.0.2' });
        await svc.update('p1', { settings: { plugPassword: '' } });
        expect(PrintersService.parseSettings((await svc.findOne('p1')).settings).plugPassword).toBe('');
    });

    it('is masked in the printer DTO', () => {
        const row = { settings: JSON.stringify({ plugType: 'tapo', plugPassword: 'secret' }), createdAt: new Date() };
        const dto = PrintersService.toDto(row as unknown as Parameters<typeof PrintersService.toDto>[0]);
        expect(dto.settings.plugPassword).toBe(SECRET_MASK);
    });

    it('uses the saved password when the test sends the mask', async () => {
        const tapo = fakeTapo('me@x.y', 'saved');
        serve(tapo.handler);
        const settings = printerSettingsSchema.parse({ plugType: 'tapo', plugPassword: 'saved' });
        const registry = { get: () => ({ settings }) } as unknown as BridgeRegistry;
        const ha = new HaApiService({ get: () => appSettingsSchema.parse({}) } as unknown as SettingsService);
        const ctrl = new PrintersController({} as PrintersService, registry, new PowerService(ha));
        const r = await ctrl.powerTest('p1', {
            plugType: 'tapo',
            plugHost: '10.0.0.9',
            plugUsername: 'me@x.y',
            plugPassword: SECRET_MASK,
        });
        expect(r).toEqual({ ok: true, state: 'off', kwh: 2.5, message: '' });
    });
});
