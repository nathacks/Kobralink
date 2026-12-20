import type { LocalSpoolDto, PrinterLiveState } from '@kobralink/shared';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PrinterWithLive } from '@/lib/api';
import { m } from '@/lib/i18n';
import { printersStore } from '@/stores/printers';
import { renderWithProviders, testQueryClient } from '@/test/render';
import { isLocalUrl, SpoolLabel, spoolScanUrl } from './spool-label';
import { SpoolScanPage, slotName } from './spool-scan-page';

const mocks = vi.hoisted(() => ({
    assign: vi.fn(),
    setSlot: vi.fn(),
    navigate: vi.fn(),
    publicUrl: '',
    spools: [] as unknown[],
}));

vi.mock('@tanstack/react-router', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@tanstack/react-router')>()),
    useNavigate: () => mocks.navigate,
}));

vi.mock('@/lib/api', async (importOriginal) => {
    const actual = await importOriginal<typeof import('@/lib/api')>();
    return {
        ...actual,
        api: {
            ...actual.api,
            spools: {
                ...actual.api.spools,
                list: async () => mocks.spools,
                assign: mocks.assign,
                assignments: async () => ({ slotSpools: { 5: 'sp1' } }),
            },
            ams: { ...actual.api.ams, setSlot: mocks.setSlot },
            settings: { ...actual.api.settings, get: async () => ({ publicUrl: mocks.publicUrl }) },
        },
    };
});

const spool: LocalSpoolDto = {
    id: 'sp1',
    name: 'Galaxy black',
    vendor: 'Sunlu',
    material: 'PLA',
    colorHex: '#112233',
    initialWeightG: 1000,
    usedMm: 0,
    usedG: 0,
    remainingG: 820,
    archived: false,
    createdAt: '2026-12-01T00:00:00.000Z',
    lastUsedAt: null,
};

beforeEach(() => {
    mocks.assign.mockReset().mockResolvedValue({ slotSpools: {} });
    mocks.setSlot.mockReset().mockResolvedValue(undefined);
    mocks.navigate.mockReset();
});

describe('spool label', () => {
    it('points the QR code to the spool page of the public address', () => {
        expect(spoolScanUrl('https://kobra.example/', 'a b')).toBe('https://kobra.example/spools/a%20b');
        expect(isLocalUrl('http://localhost:7100/spools/x')).toBe(true);
        expect(isLocalUrl('http://127.0.0.1:7100/spools/x')).toBe(true);
        expect(isLocalUrl('http://192.168.1.20:7100/spools/x')).toBe(false);
    });

    it('shows the QR code and warns when a phone cannot reach the address', async () => {
        mocks.publicUrl = '';
        const qc = testQueryClient();
        await renderWithProviders(<SpoolLabel spool={spool} />, { queryClient: qc });
        await screen.findByRole('alert');
        const qr = screen.getByRole('img');
        expect(qr.getAttribute('alt')).toBe(`${window.location.origin}/spools/sp1`);
        expect(qr.getAttribute('src')).toMatch(/^data:image\/svg\+xml;utf8,/);
        expect(screen.getByText('Galaxy black')).toBeTruthy();
        expect(screen.getByRole('alert').textContent).toBe(
            m.spools_label_localhost({ url: `${window.location.origin}/spools/sp1` }),
        );
        mocks.publicUrl = 'https://kobra.example';
        await qc.invalidateQueries({ queryKey: ['settings'] });
        await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
        expect(screen.getByRole('img').getAttribute('alt')).toBe('https://kobra.example/spools/sp1');
    });
});

describe('spool scan page', () => {
    it('assigns the scanned spool to the tapped slot and sets its material and colour', async () => {
        printersStore.actions.upsertPrinter({
            id: 'p1',
            name: 'Kobra X',
            live: {
                connected: true,
                amsSlots: [
                    { globalIndex: 4, boxId: 0, index: 0, status: 5, type: 'PETG', color: [0, 0, 0], activity: '' },
                    { globalIndex: 5, boxId: 0, index: 1, status: 5, type: 'PLA', color: [17, 34, 51], activity: '' },
                ],
            } as unknown as PrinterLiveState,
        } as unknown as PrinterWithLive);
        mocks.spools = [spool];
        await renderWithProviders(<SpoolScanPage spoolId="sp1" />);
        expect(await screen.findByText(m.spool_scan_here())).toBeTruthy();
        await userEvent.click(screen.getByRole('button', { name: /ACE 1 · 1/ }));
        await waitFor(() => expect(mocks.navigate).toHaveBeenCalled());
        expect(mocks.assign).toHaveBeenCalledWith('p1', { 4: 'sp1' });
        expect(mocks.setSlot).toHaveBeenCalledWith('p1', { index: 4, type: 'PLA', color: [17, 34, 51] });
    });

    it('numbers the slots of every unit, toolhead included', () => {
        expect(slotName({ boxId: -1, index: 2 })).toBe(`${m.ams_toolhead()} · 3`);
        expect(slotName({ boxId: 1, index: 0 })).toBe(`${m.ace_unit({ n: 2 })} · 1`);
    });

    it('says when the spool no longer exists', async () => {
        mocks.spools = [];
        await renderWithProviders(<SpoolScanPage spoolId="gone" />);
        expect(await screen.findByText(m.spool_scan_not_found())).toBeTruthy();
    });
});
