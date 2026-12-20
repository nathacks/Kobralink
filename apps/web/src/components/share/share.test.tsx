import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/lib/api';
import { m } from '@/lib/i18n';
import { renderWithProviders } from '@/test/render';
import { ShareDialog, shareUrl } from './share-dialog';
import { SharePage } from './share-page';

const mocks = vi.hoisted(() => ({
    links: [] as { id: string; label: string; expiresAt: string; createdAt: string }[],
    create: vi.fn(),
    remove: vi.fn(),
    view: vi.fn(),
}));

vi.mock('@/lib/api', async (importOriginal) => {
    const actual = await importOriginal<typeof import('@/lib/api')>();
    return {
        ...actual,
        api: {
            ...actual.api,
            settings: { ...actual.api.settings, get: async () => ({ publicUrl: 'https://kobra.example' }) },
            shares: {
                ...actual.api.shares,
                list: async () => mocks.links,
                create: mocks.create,
                remove: mocks.remove,
                view: mocks.view,
            },
        },
    };
});

beforeEach(() => {
    mocks.links = [
        { id: 's1', label: 'Paul', expiresAt: '2026-12-21T10:00:00.000Z', createdAt: '2026-12-20T10:00:00.000Z' },
    ];
    mocks.create.mockReset().mockResolvedValue({
        id: 's2',
        label: 'Client',
        expiresAt: '2026-12-27T10:00:00.000Z',
        createdAt: '2026-12-20T10:00:00.000Z',
        token: 'A'.repeat(32),
    });
    mocks.remove.mockReset().mockResolvedValue(undefined);
    mocks.view.mockReset();
});

describe('share dialog', () => {
    it('builds the link from the public address', () => {
        expect(shareUrl('https://kobra.example/', 'tok')).toBe('https://kobra.example/share/tok');
    });

    it('creates a link once, lists the active ones and revokes them', async () => {
        await renderWithProviders(<ShareDialog printerId="p1" />);
        expect(await screen.findByText(/Paul/)).toBeTruthy();
        await userEvent.type(screen.getByLabelText(m.share_label()), 'Client');
        await userEvent.click(screen.getByRole('button', { name: m.share_create() }));
        expect(mocks.create).toHaveBeenCalledWith('p1', { hours: 24, label: 'Client' });
        expect(await screen.findByText(`https://kobra.example/share/${'A'.repeat(32)}`)).toBeTruthy();
        expect(screen.queryByRole('alert')).toBeNull();
        await userEvent.click(screen.getByRole('button', { name: m.share_revoke() }));
        await waitFor(() => expect(mocks.remove).toHaveBeenCalledWith('p1', 's1'));
    });
});

describe('public share page', () => {
    it('shows the progress of the print', async () => {
        mocks.view.mockResolvedValue({
            printerName: 'Kobra X',
            connected: true,
            printState: 'printing',
            progress: 0.42,
            currLayer: 12,
            totalLayers: 100,
            printDurationSec: 600,
            remainTimeSec: 900,
            nozzleTemp: 219,
            nozzleTarget: 220,
            bedTemp: 60,
            bedTarget: 60,
            filename: 'cube.gcode',
            thumbnail: '',
            hasCamera: true,
            expiresAt: '2026-12-21T10:00:00.000Z',
        });
        await renderWithProviders(<SharePage token="tok" />);
        expect(await screen.findByText('Kobra X')).toBeTruthy();
        expect(screen.getByRole('progressbar').getAttribute('aria-valuenow')).toBe('42');
        expect(screen.getByText(m.share_page_layer({ layer: 12, total: 100 }))).toBeTruthy();
        expect(document.querySelector('img[src^="/api/v1/share/tok/snapshot"]')).toBeTruthy();
    });

    it('says when the link has expired', async () => {
        mocks.view.mockRejectedValue(new ApiError(404, 'Not Found'));
        await renderWithProviders(<SharePage token="old" />);
        expect(await screen.findByText(m.share_page_expired())).toBeTruthy();
    });
});
