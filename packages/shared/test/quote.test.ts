import { describe, expect, it } from 'bun:test';
import { appSettingsSchema, computeQuote, quoteNumber } from '../src';

const settings = { marginPercent: 50, hourlyRate: 1, setupFee: 5, vatPercent: 20 };

describe('quotes', () => {
    it('adds machine time and margin to the real cost, then setup, extras and VAT', () => {
        const q = computeQuote({
            label: 'Support',
            unitCost: { filament: 2, energy: 0.5 },
            hours: 1.5,
            quantity: 3,
            settings,
            extras: [
                { label: 'Peinture', amount: 10 },
                { label: '', amount: 0 },
            ],
        });
        expect(q.lines.map((l) => [l.kind, l.quantity, l.unitPrice, l.amount])).toEqual([
            ['print', 3, 6, 18],
            ['setup', 1, 5, 5],
            ['extra', 1, 10, 10],
        ]);
        expect([q.subtotal, q.vat, q.total]).toEqual([33, 6.6, 39.6]);
        expect(q.cost).toEqual({ filament: 6, energy: 1.5, machine: 4.5, total: 12, margin: 6 });
    });

    it('lets the margin be changed for one quote and never goes under one part', () => {
        const q = computeQuote({
            label: 'x',
            unitCost: { filament: 1, energy: 0 },
            hours: 0,
            quantity: 0,
            settings: { ...settings, setupFee: 0, vatPercent: 0 },
            marginPercent: 0,
        });
        expect([q.lines.length, q.lines[0].quantity, q.total]).toEqual([1, 1, 1]);
    });

    it('has defaults in the settings and a dated number', () => {
        expect(appSettingsSchema.parse({}).quote).toMatchObject({ marginPercent: 30, vatPercent: 0, validityDays: 30 });
        expect(quoteNumber(new Date(2026, 11, 21, 9, 5))).toBe('D-20261221-0905');
    });
});
