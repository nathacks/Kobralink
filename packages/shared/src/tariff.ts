import { z } from 'zod';

const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);

export const tariffSlotSchema = z.object({
    days: z.array(z.number().int().min(0).max(6)).min(1).max(7),
    start: hhmm,
    end: hhmm,
    pricePerKwh: z.number().min(0).max(100),
});
export type TariffSlot = z.infer<typeof tariffSlotSchema>;

const MINUTE = 60_000;
const SCAN_LIMIT_MIN = 8 * 24 * 60;

function minutes(hm: string): number {
    const [h, m] = hm.split(':').map(Number);
    return h * 60 + m;
}

export function slotAt(slots: readonly TariffSlot[], at: Date): TariffSlot | null {
    const day = at.getDay();
    const prev = (day + 6) % 7;
    const now = at.getHours() * 60 + at.getMinutes();
    for (const s of slots) {
        const start = minutes(s.start);
        const end = minutes(s.end);
        if (start < end) {
            if (s.days.includes(day) && now >= start && now < end) return s;
        } else if ((s.days.includes(day) && now >= start) || (s.days.includes(prev) && now < end)) {
            return s;
        }
    }
    return null;
}

export function averageEnergyPrice(
    basePrice: number,
    slots: readonly TariffSlot[],
    startMs: number,
    durationSec: number,
): number {
    if (!slots.length || durationSec <= 0) return basePrice;
    const steps = Math.max(1, Math.min(SCAN_LIMIT_MIN, Math.round(durationSec / 60)));
    const stepMs = (durationSec * 1000) / steps;
    let sum = 0;
    for (let i = 0; i < steps; i++) {
        sum += slotAt(slots, new Date(startMs + (i + 0.5) * stepMs))?.pricePerKwh ?? basePrice;
    }
    return sum / steps;
}

export function nextOffPeakStart(slots: readonly TariffSlot[], fromMs: number): number | null {
    if (!slots.length) return null;
    if (slotAt(slots, new Date(fromMs))) return fromMs;
    const first = Math.ceil(fromMs / MINUTE) * MINUTE;
    for (let i = 0; i < SCAN_LIMIT_MIN; i++) {
        const t = first + i * MINUTE;
        if (slotAt(slots, new Date(t))) return t;
    }
    return null;
}
