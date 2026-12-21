import { appSettingsSchema, type GcodeFileDto } from '@kobralink/shared';
import { fireEvent, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { m } from '@/lib/i18n';
import { renderWithProviders, testQueryClient } from '@/test/render';
import { QuoteDialog } from './quote-dialog';

vi.mock('@/hooks/use-cost-estimate', () => ({
    useCostEstimate: () => ({
        currency: 'EUR',
        estimate: () => ({ filament: 2, energy: 0.5, total: 2.5, weightG: 50, unpricedG: 0 }),
    }),
}));

const file = {
    id: 'f1',
    filename: 'Support.gcode',
    estPrintTimeSec: 5400,
    filaments: [{ slotIndex: 0, isUsed: true, usedG: 50, material: 'PLA', colorHex: '#fff' }],
} as unknown as GcodeFileDto;

async function open() {
    const qc = testQueryClient();
    qc.setDefaultOptions({ queries: { retry: false, staleTime: Number.POSITIVE_INFINITY } });
    qc.setQueryData(
        ['settings'],
        appSettingsSchema.parse({
            locale: 'en',
            quote: { businessName: 'Atelier 3D', marginPercent: 50, hourlyRate: 1, setupFee: 5, vatPercent: 20 },
        }),
    );
    await renderWithProviders(<QuoteDialog printerId="p1" file={file} />, { queryClient: qc });
}

const sheet = () => document.querySelector('[data-print-sheet]') as HTMLElement;

describe('quote dialog', () => {
    it('prices the part from its real cost, machine time, margin, setup and VAT', async () => {
        await open();
        expect(within(sheet()).getByText('Atelier 3D')).toBeTruthy();
        expect(within(sheet()).getByText(m.quote_line_print({ name: 'Support' }))).toBeTruthy();
        expect(within(sheet()).getByText(m.quote_line_setup())).toBeTruthy();
        expect(within(sheet()).getAllByText('€6.00').length).toBeGreaterThan(0);
        expect(within(sheet()).getByText('€13.20')).toBeTruthy();
    });

    it('follows the quantity, the client and extra lines, then prints', async () => {
        const print = vi.fn();
        window.print = print;
        await open();
        const qty = screen.getByLabelText(m.quote_quantity());
        fireEvent.change(qty, { target: { value: '3' } });
        await userEvent.type(screen.getByLabelText(m.quote_client()), 'Dupont');
        await userEvent.click(screen.getByRole('button', { name: m.quote_extra_add() }));
        await userEvent.type(screen.getByLabelText(m.quote_extra()), 'Peinture');
        const amount = screen.getByLabelText(m.quote_extra_amount());
        fireEvent.change(amount, { target: { value: '10' } });
        expect(within(sheet()).getByText('Dupont')).toBeTruthy();
        expect(within(sheet()).getByText('Peinture')).toBeTruthy();
        expect(within(sheet()).getByText('€39.60')).toBeTruthy();
        await userEvent.click(screen.getByRole('button', { name: m.quote_print() }));
        expect(print).toHaveBeenCalled();
    });
});
