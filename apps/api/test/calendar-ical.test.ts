import { describe, expect, it } from 'bun:test';
import { icsDate, planEvents, renderCalendar } from '../src/calendar/ical';

const NOW = Date.UTC(2026, 11, 19, 12, 0, 0);
const H = 3_600_000;
const labels = {
    printing: (p: string, f: string) => `${p} printing ${f}`,
    scheduled: (p: string, f: string) => `${p} scheduled ${f}`,
    queued: (p: string, f: string) => `${p} queued ${f}`,
};
const base = { printerId: 'p1', printerName: 'Kobra', current: null, scheduled: [], queue: [] };

describe('calendar planning', () => {
    it('chains the queue after the current print', () => {
        const events = planEvents(
            {
                ...base,
                current: { filename: 'a.gcode', elapsedSec: 1800, remainSec: 3600 },
                queue: [
                    { id: 'q1', filename: 'b.gcode', estSec: 7200 },
                    { id: 'q2', filename: 'c.gcode', estSec: 60 },
                ],
            },
            NOW,
            labels,
        );
        expect(events.map((e) => [e.uid, (e.start - NOW) / H, (e.end - NOW) / H])).toEqual([
            ['printing-p1', -0.5, 1],
            ['queue-q1', 1, 3],
            ['queue-q2', 3, 3.25],
        ]);
        expect(events[1].summary).toBe('Kobra queued b.gcode');
        expect(events.map((e) => [e.kind, e.filename])).toEqual([
            ['printing', 'a.gcode'],
            ['queued', 'b.gcode'],
            ['queued', 'c.gcode'],
        ]);
    });

    it('keeps scheduled prints at their time and moves queued files past them', () => {
        const events = planEvents(
            {
                ...base,
                scheduled: [
                    { id: 's1', filename: 'x.gcode', startAt: NOW + H, estSec: 3600 },
                    { id: 'old', filename: 'y.gcode', startAt: NOW - 3 * H, estSec: 3600 },
                ],
                queue: [{ id: 'q1', filename: 'b.gcode', estSec: 7200 }],
            },
            NOW,
            labels,
        );
        expect(events.map((e) => [e.uid, (e.start - NOW) / H, (e.end - NOW) / H])).toEqual([
            ['scheduled-s1', 1, 2],
            ['queue-q1', 2, 4],
        ]);
    });
});

describe('calendar rendering', () => {
    it('writes a valid VCALENDAR with escaped, folded lines', () => {
        const summary = `Kobra, atelier; ${'é'.repeat(60)}`;
        const ics = renderCalendar(
            'Kobralink',
            [{ uid: 'q1', start: NOW, end: NOW + H, summary, kind: 'queued', filename: 'a.gcode' }],
            NOW,
        );
        expect(ics.startsWith('BEGIN:VCALENDAR\r\nVERSION:2.0\r\n')).toBe(true);
        expect(ics.endsWith('END:VCALENDAR\r\n')).toBe(true);
        expect(ics).toContain('DTSTART:20261219T120000Z\r\nDTEND:20261219T130000Z');
        expect(ics).toContain('UID:q1@kobralink');
        for (const line of ics.split('\r\n')) expect(Buffer.byteLength(line)).toBeLessThanOrEqual(75);
        const unfolded = ics.replace(/\r\n /g, '');
        expect(unfolded).toContain(`SUMMARY:Kobra\\, atelier\\; ${'é'.repeat(60)}`);
    });

    it('formats dates in UTC without milliseconds', () => {
        expect(icsDate(Date.UTC(2026, 0, 2, 3, 4, 5, 678))).toBe('20260102T030405Z');
    });
});
