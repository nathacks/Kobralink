import type { QueueTimelineDto, QueueTimelineItem } from '@kobralink/shared';
import { useQuery } from '@tanstack/react-query';
import { CalendarRange } from 'lucide-react';
import { EmptyState } from '@/components/printer/panel';
import { parseFilename } from '@/lib/filename';
import { formatClock, formatDuration, formatShortDate } from '@/lib/format';
import { m } from '@/lib/i18n';
import { queueTimelineQuery } from '@/lib/queries';
import { cn } from '@/lib/utils';

const H = 3_600_000;
const STEPS = [1, 2, 3, 6, 12, 24].map((h) => h * H);
const MAX_SPAN = 7 * 24 * H;

export function timelineAxis(data: QueueTimelineDto) {
    const start = Math.floor((data.now - H) / H) * H;
    const last = Math.max(data.now + 12 * H, ...data.printers.flatMap((p) => p.items.map((i) => i.end)));
    const end = Math.min(start + MAX_SPAN, Math.ceil(last / H) * H);
    const step = STEPS.find((s) => (end - start) / s <= 12) ?? 24 * H;
    const ticks: number[] = [];
    for (let t = Math.ceil(start / step) * step; t <= end; t += step) ticks.push(t);
    return {
        start,
        end,
        ticks,
        at: (t: number) => ((Math.min(Math.max(t, start), end) - start) / (end - start)) * 100,
    };
}

const KIND_CLASS: Record<QueueTimelineItem['kind'], string> = {
    printing: 'bg-primary text-primary-foreground',
    scheduled: 'bg-amber-500/80 text-white',
    queued: 'bg-secondary text-foreground ring-1 ring-border',
};

const KIND_LABEL: Record<QueueTimelineItem['kind'], () => string> = {
    printing: m.timeline_printing,
    scheduled: m.timeline_scheduled,
    queued: m.timeline_queued,
};

export function QueueTimeline() {
    const query = useQuery(queueTimelineQuery);
    const data = query.data;
    if (!data) return null;
    if (data.printers.every((p) => p.items.length === 0)) {
        return <EmptyState icon={<CalendarRange />}>{m.timeline_empty()}</EmptyState>;
    }
    const axis = timelineAxis(data);
    const dayStart = (t: number) => new Date(t).getHours() === 0;
    const label = (t: number) => (dayStart(t) ? formatShortDate(t) : formatClock(t));

    return (
        <div className="grid gap-3">
            <div className="flex flex-wrap gap-3 text-xs text-muted-foreground">
                {(['printing', 'scheduled', 'queued'] as const).map((k) => (
                    <span key={k} className="inline-flex items-center gap-1.5">
                        <span className={cn('size-3 rounded-full', KIND_CLASS[k])} /> {KIND_LABEL[k]()}
                    </span>
                ))}
            </div>
            <div className="overflow-x-auto">
                <div className="grid min-w-[40rem] grid-cols-[8rem_minmax(0,1fr)] gap-y-2">
                    <div />
                    <div className="relative h-5 text-[11px] text-muted-foreground">
                        {axis.ticks
                            .filter((t) => axis.at(t) > 3 && axis.at(t) < 96)
                            .map((t) => (
                                <span
                                    key={t}
                                    className="absolute -translate-x-1/2 whitespace-nowrap tabular-nums"
                                    style={{ left: `${axis.at(t)}%` }}
                                >
                                    {label(t)}
                                </span>
                            ))}
                    </div>
                    {data.printers.map((p) => (
                        <div key={p.id} className="contents">
                            <div className="truncate pr-3 text-sm font-medium leading-10">{p.name}</div>
                            <ul className="relative h-10 rounded-2xl bg-secondary/40" aria-label={p.name}>
                                {axis.ticks.map((t) => (
                                    <li
                                        key={t}
                                        aria-hidden
                                        className="absolute inset-y-0 w-px bg-border/60"
                                        style={{ left: `${axis.at(t)}%` }}
                                    />
                                ))}
                                {p.items.map((item) => {
                                    const left = axis.at(item.start);
                                    const width = Math.max(axis.at(item.end) - left, 0.6);
                                    const name = parseFilename(item.filename).name;
                                    const title = `${name} · ${KIND_LABEL[item.kind]()} · ${formatClock(item.start)} → ${formatClock(item.end)} (${formatDuration((item.end - item.start) / 1000, { units: 2 })})`;
                                    return (
                                        <li
                                            key={item.id}
                                            title={title}
                                            className={cn(
                                                'absolute inset-y-1 flex items-center overflow-hidden rounded-xl px-2 text-xs font-medium',
                                                KIND_CLASS[item.kind],
                                            )}
                                            style={{ left: `${left}%`, width: `${width}%` }}
                                        >
                                            <span className="truncate">{name}</span>
                                            <span className="sr-only">{title}</span>
                                        </li>
                                    );
                                })}
                                <li
                                    aria-label={m.timeline_now()}
                                    className="absolute -inset-y-1 w-0.5 rounded-full bg-destructive"
                                    style={{ left: `${axis.at(data.now)}%` }}
                                />
                            </ul>
                        </div>
                    ))}
                </div>
            </div>
            <p className="text-xs text-muted-foreground">{m.timeline_hint()}</p>
        </div>
    );
}
