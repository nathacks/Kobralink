import { DEVICE_PLUG_TYPES, type PlugTestResultDto, type PowerState, type PrinterSettings } from '@kobralink/shared';
import { Injectable } from '@nestjs/common';
import { fetchWithTimeout } from '../common/fetch';
import { m } from '../i18n/locale';
import { HaApiService } from './ha-api.service';
import { type PlugDriver, shellyPlug, tasmotaPlug } from './plugs';
import { tapoPlug } from './tapo';

type PowerSettings = Pick<
    PrinterSettings,
    | 'plugType'
    | 'plugHost'
    | 'plugUsername'
    | 'plugPassword'
    | 'plugSwitch'
    | 'energySensor'
    | 'powerOnUrl'
    | 'powerOffUrl'
    | 'powerStatusUrl'
>;

function deviceDriver(s: PowerSettings): PlugDriver | null {
    if (!s.plugHost || !DEVICE_PLUG_TYPES.includes(s.plugType)) return null;
    if (s.plugType === 'shelly') return shellyPlug(s.plugHost);
    if (s.plugType === 'tasmota') return tasmotaPlug(s.plugHost);
    return tapoPlug(s.plugHost, s.plugUsername, s.plugPassword);
}

function toPowerState(on: boolean | null): PowerState {
    return on === null ? 'unknown' : on ? 'on' : 'off';
}

@Injectable()
export class PowerService {
    constructor(private readonly ha: HaApiService) {}

    private usesHa(s: PowerSettings): boolean {
        return s.plugType === 'home_assistant' && Boolean(s.plugSwitch) && this.ha.configured();
    }

    configured(s: PowerSettings): boolean {
        if (DEVICE_PLUG_TYPES.includes(s.plugType)) return Boolean(s.plugHost);
        return this.usesHa(s) || Boolean(s.powerOnUrl || s.powerOffUrl);
    }

    async set(s: PowerSettings, action: 'on' | 'off'): Promise<void> {
        const device = deviceDriver(s);
        if (device) return device.set(action === 'on');
        if (this.usesHa(s)) {
            await this.ha.setSwitch(s.plugSwitch, action === 'on').catch(() => {
                throw new Error(m.api_plug_unreachable());
            });
            return;
        }
        const url = action === 'on' ? s.powerOnUrl : s.powerOffUrl;
        if (!url) throw new Error(m.api_no_plug());
        const ok = await fetchWithTimeout(url)
            .then((r) => r.ok)
            .catch(() => false);
        if (!ok) throw new Error(m.api_plug_unreachable());
    }

    async state(s: PowerSettings): Promise<PowerState> {
        const device = deviceDriver(s);
        if (device) return toPowerState(await device.state());
        if (this.usesHa(s)) {
            const on = await this.ha.switchState(s.plugSwitch).catch(() => {
                throw new Error(m.api_plug_unreachable());
            });
            return toPowerState(on);
        }
        if (!s.powerStatusUrl) return 'unknown';
        const text = await fetchWithTimeout(s.powerStatusUrl)
            .then((r) => r.text())
            .catch(() => {
                throw new Error(m.api_plug_unreachable());
            });
        return parsePowerText(text);
    }

    measuresEnergy(s: PowerSettings): boolean {
        if (deviceDriver(s)) return true;
        return s.plugType === 'home_assistant' && Boolean(s.energySensor) && this.ha.configured();
    }

    async readKwh(s: PowerSettings): Promise<number | null> {
        const device = deviceDriver(s);
        if (device) return device.readKwh();
        if (!this.measuresEnergy(s)) return null;
        return this.ha.readKwh(s.energySensor);
    }

    async test(s: PowerSettings): Promise<PlugTestResultDto> {
        const device = deviceDriver(s);
        if (!device) return { ok: false, state: 'unknown', kwh: null, message: m.api_no_plug() };
        try {
            const state = toPowerState(await device.state());
            const kwh = await device.readKwh().catch(() => null);
            return { ok: true, state, kwh, message: '' };
        } catch (e) {
            return { ok: false, state: 'unknown', kwh: null, message: (e as Error).message };
        }
    }
}

export function parsePowerText(text: string): PowerState {
    try {
        const power = String((JSON.parse(text) as { POWER?: string }).POWER ?? '').toUpperCase();
        if (power === 'ON' || power === 'OFF') return power.toLowerCase() as PowerState;
    } catch {}
    const up = text.toUpperCase();
    if (up.includes('ON') && !up.includes('OFF')) return 'on';
    if (up.includes('OFF')) return 'off';
    return 'unknown';
}
