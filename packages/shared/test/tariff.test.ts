import { describe, expect, it } from 'bun:test';
import { jobCost } from '../src/cost';
import { costSettingsSchema } from '../src/settings';
import { averageEnergyPrice, nextOffPeakStart, slotAt, type TariffSlot } from '../src/tariff';

const ALL = [0, 1, 2, 3, 4, 5, 6];
const night: TariffSlot = { days: ALL, start: '22:00', end: '06:00', pricePerKwh: 0.1 };
const sundayAfternoon: TariffSlot = { days: [0], start: '12:00', end: '16:00', pricePerKwh: 0.05 };
const at = (d: number, h: number, min = 0) => new Date(2026, 11, 13 + d, h, min);

describe('off-peak slots', () => {
    it('matches slots that cross midnight on both sides', () => {
        expect(slotAt([night], at(1, 23))).toBe(night);
        expect(slotAt([night], at(1, 5, 59))).toBe(night);
        expect(slotAt([night], at(1, 6))).toBeNull();
        expect(slotAt([night], at(1, 21, 59))).toBeNull();
    });

    it('keeps a slot to its days, the morning after belonging to the day before', () => {
        const fridayNight: TariffSlot = { ...night, days: [5] };
        expect(slotAt([fridayNight], at(5, 23))).toBe(fridayNight);
        expect(slotAt([fridayNight], at(6, 3))).toBe(fridayNight);
        expect(slotAt([fridayNight], at(6, 23))).toBeNull();
        expect(slotAt([sundayAfternoon], at(0, 13))).toBe(sundayAfternoon);
        expect(slotAt([sundayAfternoon], at(1, 13))).toBeNull();
    });

    it('averages the price over the time spent in each slot', () => {
        expect(averageEnergyPrice(0.2, [night], at(1, 20).getTime(), 4 * 3600)).toBeCloseTo(0.15, 6);
        expect(averageEnergyPrice(0.2, [], at(1, 20).getTime(), 4 * 3600)).toBe(0.2);
    });

    it('prices a job on the slots it ran through, measured kWh included', () => {
        const costs = costSettingsSchema.parse({ energyPricePerKwh: 0.2, printerPowerW: 100, offPeakSlots: [night] });
        expect(jobCost(4 * 3600, 0, costs, {}, null, at(1, 20).getTime()).energy).toBe(0.06);
        expect(jobCost(4 * 3600, 0, costs, {}, 2, at(1, 20).getTime()).energy).toBe(0.3);
        expect(jobCost(4 * 3600, 0, costs).energy).toBe(0.08);
    });

    it('finds the next off-peak start', () => {
        expect(nextOffPeakStart([night], at(1, 23).getTime())).toBe(at(1, 23).getTime());
        expect(nextOffPeakStart([night], at(1, 10, 30).getTime())).toBe(at(1, 22).getTime());
        expect(nextOffPeakStart([sundayAfternoon], at(1, 10).getTime())).toBe(at(7, 12).getTime());
        expect(nextOffPeakStart([], at(1, 10).getTime())).toBeNull();
    });
});
