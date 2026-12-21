import type { QueueTimelineDto } from '@kobralink/shared';
import { screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { m } from '@/lib/i18n';
import { renderWithProviders } from '@/test/render';
import { QueueTimeline, timelineAxis } from './queue-timeline';

const H = 3_600_000;
const NOW = Date.UTC(2026, 11, 21, 10, 30);
const DATA: QueueTimelineDto = {
    now: NOW,
    printers: [
        {
            id: 'p1',
            name: 'Kobra X',
            items: [
                { id: 'printing-p1', kind: 'printing', filename: 'Benchy.gcode', start: NOW - H, end: NOW + H },
                { id: 'queue-q1', kind: 'queued', filename: 'Bracket.gcode', start: NOW + H, end: NOW + 30 * H },
            ],
        },
        { id: 'p2', name: 'Kobra 4', items: [] },
    ],
};

const mocks = vi.hoisted(() => ({ timeline: vi.fn() }));
vi.mock('@/lib/api', async (importOriginal) => {
    const actual = await importOriginal<typeof import('@/lib/api')>();
    return { ...actual, api: { ...actual.api, queue: { ...actual.api.queue, timeline: mocks.timeline } } };
});

describe('queue timeline', () => {
    it('spans from an hour ago to the last planned print with readable steps', () => {
        const axis = timelineAxis(DATA);
        expect(axis.start).toBe(Date.UTC(2026, 11, 21, 9));
        expect(axis.end).toBe(Date.UTC(2026, 11, 22, 17));
        expect(axis.ticks.length).toBeLessThanOrEqual(13);
        expect(axis.at(axis.start)).toBe(0);
        expect(axis.at(axis.end + H)).toBe(100);
        const short = timelineAxis({ now: NOW, printers: [] });
        expect(short.end - short.start).toBe(14 * H);
    });

    it('draws one row per printer with a bar per print and the current time', async () => {
        mocks.timeline.mockResolvedValue(DATA);
        await renderWithProviders(<QueueTimeline />);
        expect(await screen.findByText('Benchy')).toBeTruthy();
        expect(screen.getByText('Bracket')).toBeTruthy();
        expect(screen.getByRole('list', { name: 'Kobra 4' })).toBeTruthy();
        expect(screen.getAllByLabelText(m.timeline_now())).toHaveLength(2);
    });

    it('says when nothing is planned', async () => {
        mocks.timeline.mockResolvedValue({ now: NOW, printers: [{ id: 'p1', name: 'Kobra X', items: [] }] });
        await renderWithProviders(<QueueTimeline />);
        expect(await screen.findByText(m.timeline_empty())).toBeTruthy();
    });
});
