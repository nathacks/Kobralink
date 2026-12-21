export interface CalendarEvent {
    uid: string;
    start: number;
    end: number;
    summary: string;
    kind: 'printing' | 'scheduled' | 'queued';
    filename: string;
    description?: string;
    url?: string;
}

export interface PlanInput {
    printerId: string;
    printerName: string;
    current: { filename: string; elapsedSec: number; remainSec: number } | null;
    scheduled: { id: string; filename: string; startAt: number; estSec: number }[];
    queue: { id: string; filename: string; estSec: number }[];
}

export interface PlanLabels {
    printing: (printer: string, filename: string) => string;
    scheduled: (printer: string, filename: string) => string;
    queued: (printer: string, filename: string) => string;
}

const MIN_SEC = 15 * 60;

export function planEvents(input: PlanInput, now: number, labels: PlanLabels): CalendarEvent[] {
    const events: CalendarEvent[] = [];
    const span = (sec: number) => Math.max(sec, MIN_SEC) * 1000;
    let cursor = now;
    if (input.current) {
        const end = now + input.current.remainSec * 1000;
        events.push({
            uid: `printing-${input.printerId}`,
            start: now - input.current.elapsedSec * 1000,
            end: Math.max(end, now + 60_000),
            summary: labels.printing(input.printerName, input.current.filename),
            kind: 'printing',
            filename: input.current.filename,
        });
        cursor = end;
    }
    const busy = input.scheduled
        .filter((s) => s.startAt + span(s.estSec) > now)
        .map((s) => ({ ...s, end: s.startAt + span(s.estSec) }));
    for (const s of busy) {
        events.push({
            uid: `scheduled-${s.id}`,
            start: s.startAt,
            end: s.end,
            summary: labels.scheduled(input.printerName, s.filename),
            kind: 'scheduled',
            filename: s.filename,
        });
    }
    for (const q of input.queue) {
        let start = cursor;
        for (;;) {
            const end = start + span(q.estSec);
            const clash = busy.find((s) => s.startAt < end && s.end > start);
            if (!clash) break;
            start = clash.end;
        }
        const end = start + span(q.estSec);
        events.push({
            uid: `queue-${q.id}`,
            start,
            end,
            summary: labels.queued(input.printerName, q.filename),
            kind: 'queued',
            filename: q.filename,
        });
        cursor = end;
    }
    return events;
}

export function renderCalendar(name: string, events: CalendarEvent[], now: number): string {
    const lines = [
        'BEGIN:VCALENDAR',
        'VERSION:2.0',
        'PRODID:-//Kobralink//Prints//EN',
        'CALSCALE:GREGORIAN',
        'METHOD:PUBLISH',
        `X-WR-CALNAME:${escapeText(name)}`,
        'REFRESH-INTERVAL;VALUE=DURATION:PT15M',
        'X-PUBLISHED-TTL:PT15M',
    ];
    for (const e of events) {
        lines.push(
            'BEGIN:VEVENT',
            `UID:${e.uid}@kobralink`,
            `DTSTAMP:${icsDate(now)}`,
            `DTSTART:${icsDate(e.start)}`,
            `DTEND:${icsDate(e.end)}`,
            `SUMMARY:${escapeText(e.summary)}`,
            ...(e.description ? [`DESCRIPTION:${escapeText(e.description)}`] : []),
            ...(e.url ? [`URL:${e.url}`] : []),
            'END:VEVENT',
        );
    }
    lines.push('END:VCALENDAR');
    return `${lines.map(fold).join('\r\n')}\r\n`;
}

export function icsDate(ms: number): string {
    return new Date(Math.floor(ms / 1000) * 1000).toISOString().replace(/[-:]/g, '').replace('.000', '');
}

function escapeText(s: string): string {
    return s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
}

function fold(line: string): string {
    const bytes = Buffer.from(line, 'utf8');
    if (bytes.length <= 75) return line;
    const parts: string[] = [];
    let chunk = '';
    for (const ch of line) {
        const limit = parts.length ? 74 : 75;
        if (Buffer.byteLength(chunk + ch, 'utf8') > limit) {
            parts.push(chunk);
            chunk = '';
        }
        chunk += ch;
    }
    parts.push(chunk);
    return parts.join('\r\n ');
}
