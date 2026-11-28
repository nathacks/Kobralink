import { createCipheriv, createDecipheriv, createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { m } from '../i18n/locale';
import { type PlugDriver, plugFetch } from './plugs';

const sha256 = (...parts: Buffer[]) => createHash('sha256').update(Buffer.concat(parts)).digest();
const sha1 = (s: string) => createHash('sha1').update(s, 'utf8').digest();
const seqBytes = (seq: number) => {
    const b = Buffer.alloc(4);
    b.writeInt32BE(seq);
    return b;
};

export function klapAuthHash(username: string, password: string): Buffer {
    return sha256(sha1(username), sha1(password));
}

export class KlapSession {
    private seq: number;
    private readonly key: Buffer;
    private readonly iv: Buffer;
    private readonly sig: Buffer;

    constructor(
        local: Buffer,
        remote: Buffer,
        auth: Buffer,
        readonly cookie: string,
        readonly expiresAt: number,
    ) {
        this.key = sha256(Buffer.from('lsk'), local, remote, auth).subarray(0, 16);
        const iv = sha256(Buffer.from('iv'), local, remote, auth);
        this.iv = iv.subarray(0, 12);
        this.seq = iv.readInt32BE(28);
        this.sig = sha256(Buffer.from('ldk'), local, remote, auth).subarray(0, 28);
    }

    encrypt(text: string): { body: Buffer; seq: number } {
        this.seq = (this.seq + 1) | 0;
        const s = seqBytes(this.seq);
        const cipher = createCipheriv('aes-128-cbc', this.key, Buffer.concat([this.iv, s]));
        const ct = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
        return { body: Buffer.concat([sha256(this.sig, s, ct), ct]), seq: this.seq };
    }

    decrypt(body: Buffer, seq: number): string {
        const s = seqBytes(seq);
        const ct = body.subarray(32);
        if (body.length < 48 || ct.length % 16 || !timingSafeEqual(body.subarray(0, 32), sha256(this.sig, s, ct))) {
            throw new Error(m.api_plug_unreachable());
        }
        const decipher = createDecipheriv('aes-128-cbc', this.key, Buffer.concat([this.iv, s]));
        return Buffer.concat([decipher.update(ct), decipher.final()]).toString('utf8');
    }
}

const SESSION_BUFFER_MS = 20 * 60_000;
const sessions = new Map<string, KlapSession>();
const terminalUuid = randomBytes(16).toString('base64');

class KlapAuthError extends Error {
    constructor() {
        super(m.api_plug_auth_failed());
    }
}

async function handshake(host: string, auth: Buffer): Promise<KlapSession> {
    const local = randomBytes(16);
    const r1 = await plugFetch(`http://${host}/app/handshake1`, { method: 'POST', body: new Uint8Array(local) });
    const data = Buffer.from(await r1.arrayBuffer());
    const cookies = r1.headers.get('set-cookie') ?? '';
    const session = /TP_SESSIONID=([^;,\s]+)/.exec(cookies)?.[1];
    const timeoutSec = Number(/TIMEOUT=(\d+)/.exec(cookies)?.[1] ?? 86400);
    const remote = data.subarray(0, 16);
    if (data.length !== 48 || !sha256(local, remote, auth).equals(data.subarray(16))) {
        throw new KlapAuthError();
    }
    const cookie = session ? `TP_SESSIONID=${session}` : '';
    await plugFetch(`http://${host}/app/handshake2`, {
        method: 'POST',
        body: new Uint8Array(sha256(remote, local, auth)),
        headers: { cookie },
    });
    return new KlapSession(local, remote, auth, cookie, Date.now() + timeoutSec * 1000 - SESSION_BUFFER_MS);
}

async function send<T>(host: string, auth: Buffer, key: string, method: string, params?: object): Promise<T> {
    let last: unknown;
    for (let attempt = 0; attempt < 2; attempt++) {
        try {
            let s = sessions.get(key);
            if (!s || s.expiresAt < Date.now()) {
                s = await handshake(host, auth);
                sessions.set(key, s);
            }
            const request = { method, ...(params ? { params } : {}), request_time_milis: Date.now() };
            const { body, seq } = s.encrypt(JSON.stringify({ ...request, terminal_uuid: terminalUuid }));
            const res = await plugFetch(`http://${host}/app/request?seq=${seq}`, {
                method: 'POST',
                body: new Uint8Array(body),
                headers: { cookie: s.cookie },
            });
            const out = JSON.parse(s.decrypt(Buffer.from(await res.arrayBuffer()), seq)) as {
                error_code?: number;
                result?: T;
            };
            if (out.error_code !== 0) throw new Error(m.api_plug_unreachable());
            return out.result as T;
        } catch (e) {
            sessions.delete(key);
            last = e;
            if (e instanceof KlapAuthError) break;
        }
    }
    throw last;
}

export function tapoPlug(host: string, username: string, password: string): PlugDriver {
    const auth = klapAuthHash(username, password);
    const key = `${host}|${auth.toString('hex')}`;
    const call = <T>(method: string, params?: object) => send<T>(host, auth, key, method, params);
    return {
        async set(on) {
            await call('set_device_info', { device_on: on });
        },
        async state() {
            const info = await call<{ device_on?: boolean }>('get_device_info');
            return typeof info?.device_on === 'boolean' ? info.device_on : null;
        },
        async readKwh() {
            const usage = await call<{ month_energy?: number }>('get_energy_usage');
            const wh = usage?.month_energy;
            return typeof wh === 'number' && Number.isFinite(wh) ? wh / 1000 : null;
        },
    };
}
