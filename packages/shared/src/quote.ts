import { z } from 'zod';
import { round2 } from './cost';

export const quoteSettingsSchema = z.object({
    businessName: z.string().trim().max(120).default(''),
    businessDetails: z.string().trim().max(1000).default(''),
    marginPercent: z.number().min(0).max(1000).default(30),
    hourlyRate: z.number().min(0).max(10000).default(0),
    setupFee: z.number().min(0).max(100000).default(0),
    vatPercent: z.number().min(0).max(100).default(0),
    validityDays: z.number().int().min(1).max(365).default(30),
    footer: z.string().trim().max(1000).default(''),
});
export type QuoteSettings = z.infer<typeof quoteSettingsSchema>;

export interface QuoteExtra {
    id?: string;
    label: string;
    amount: number;
}

export interface QuoteLine {
    id: string;
    kind: 'print' | 'setup' | 'extra';
    label: string;
    quantity: number;
    unitPrice: number;
    amount: number;
}

export interface Quote {
    lines: QuoteLine[];
    subtotal: number;
    vat: number;
    total: number;
    cost: { filament: number; energy: number; machine: number; total: number; margin: number };
}

export function computeQuote(input: {
    label: string;
    unitCost: { filament: number; energy: number };
    hours: number;
    quantity: number;
    settings: Pick<QuoteSettings, 'marginPercent' | 'hourlyRate' | 'setupFee' | 'vatPercent'>;
    marginPercent?: number;
    extras?: QuoteExtra[];
}): Quote {
    const quantity = Math.max(1, Math.round(input.quantity));
    const margin = (input.marginPercent ?? input.settings.marginPercent) / 100;
    const machine = Math.max(0, input.hours) * input.settings.hourlyRate;
    const unit = input.unitCost.filament + input.unitCost.energy + machine;
    const unitPrice = round2(unit * (1 + margin));
    const lines: QuoteLine[] = [
        { id: 'print', kind: 'print', label: input.label, quantity, unitPrice, amount: round2(unitPrice * quantity) },
    ];
    if (input.settings.setupFee > 0) {
        const fee = round2(input.settings.setupFee);
        lines.push({ id: 'setup', kind: 'setup', label: '', quantity: 1, unitPrice: fee, amount: fee });
    }
    for (const [i, e] of (input.extras ?? []).entries()) {
        if (!e.label.trim() && !e.amount) continue;
        const amount = round2(e.amount);
        lines.push({
            id: e.id ?? `extra-${i}`,
            kind: 'extra',
            label: e.label.trim(),
            quantity: 1,
            unitPrice: amount,
            amount,
        });
    }
    const subtotal = round2(lines.reduce((s, l) => s + l.amount, 0));
    const vat = round2((subtotal * input.settings.vatPercent) / 100);
    const total = round2(unit * quantity);
    return {
        lines,
        subtotal,
        vat,
        total: round2(subtotal + vat),
        cost: {
            filament: round2(input.unitCost.filament * quantity),
            energy: round2(input.unitCost.energy * quantity),
            machine: round2(machine * quantity),
            total,
            margin: round2(unitPrice * quantity - total),
        },
    };
}

export function quoteNumber(at: Date): string {
    const p = (n: number) => String(n).padStart(2, '0');
    return `D-${at.getFullYear()}${p(at.getMonth() + 1)}${p(at.getDate())}-${p(at.getHours())}${p(at.getMinutes())}`;
}
