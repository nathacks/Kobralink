import { m } from '../i18n/locale';

export interface PlugDriver {
    set(on: boolean): Promise<void>;
    state(): Promise<boolean | null>;
    readKwh(): Promise<number | null>;
}

const TIMEOUT_MS = 5000;

export async function plugFetch(url: string, init: RequestInit = {}): Promise<Response> {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
    try {
        const res = await fetch(url, { ...init, signal: ctrl.signal });
        if (res.status === 401 || res.status === 403) throw new Error(m.api_plug_auth_failed());
        if (!res.ok) throw new Error(m.api_plug_unreachable());
        return res;
    } catch (e) {
        if ((e as Error).message === m.api_plug_auth_failed()) throw e;
        throw new Error(m.api_plug_unreachable());
    } finally {
        clearTimeout(timer);
    }
}

async function getJson<T>(url: string): Promise<T> {
    return (await (await plugFetch(url)).json()) as T;
}

function finiteOrNull(v: unknown): number | null {
    return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

export function shellyPlug(host: string): PlugDriver {
    const rpc = (method: string, query: string) => `http://${host}/rpc/${method}?${query}`;
    const status = () => getJson<{ output?: boolean; aenergy?: { total?: number } }>(rpc('Switch.GetStatus', 'id=0'));
    return {
        async set(on) {
            await plugFetch(rpc('Switch.Set', `id=0&on=${on}`));
        },
        async state() {
            const s = await status();
            return typeof s.output === 'boolean' ? s.output : null;
        },
        async readKwh() {
            const wh = finiteOrNull((await status()).aenergy?.total);
            return wh === null ? null : wh / 1000;
        },
    };
}

export function tasmotaPlug(host: string): PlugDriver {
    const cmnd = (c: string) => `http://${host}/cm?cmnd=${encodeURIComponent(c)}`;
    return {
        async set(on) {
            await plugFetch(cmnd(`Power ${on ? 'On' : 'Off'}`));
        },
        async state() {
            const power = String((await getJson<{ POWER?: string }>(cmnd('Power'))).POWER ?? '').toUpperCase();
            return power === 'ON' ? true : power === 'OFF' ? false : null;
        },
        async readKwh() {
            const s = await getJson<{ StatusSNS?: { ENERGY?: { Total?: number } } }>(cmnd('Status 8'));
            return finiteOrNull(s.StatusSNS?.ENERGY?.Total);
        },
    };
}
