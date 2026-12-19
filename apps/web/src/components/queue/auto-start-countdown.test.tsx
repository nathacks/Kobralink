import { screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { formatDate } from '@/lib/format';
import { m } from '@/lib/i18n';
import { renderWithProviders } from '@/test/render';
import { AutoStartCountdown } from './auto-start-countdown';

vi.mock('@/lib/api', () => ({ api: { queue: { cancelAutoStart: vi.fn() } } }));

describe('AutoStartCountdown', () => {
    it('counts the seconds of a short wait', async () => {
        const startsAt = new Date(Date.now() + 14_500).toISOString();
        await renderWithProviders(<AutoStartCountdown printerId="p1" startsAt={startsAt} />);
        expect(screen.getByText(m.queue_starts_in({ seconds: 15 }))).toBeTruthy();
    });

    it('shows the start time when it waits hours for off-peak', async () => {
        const startsAt = new Date(Date.now() + 5 * 3600_000).toISOString();
        await renderWithProviders(<AutoStartCountdown printerId="p1" startsAt={startsAt} name="Kobra" />);
        expect(screen.getByText(`Kobra · ${m.queue_starts_at({ date: formatDate(startsAt) })}`)).toBeTruthy();
    });
});
