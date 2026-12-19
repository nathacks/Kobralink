import type { TimeSlot } from '@kobralink/shared';
import { Plus, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { getLocale, m } from '@/lib/i18n';
import { cn } from '@/lib/utils';

export const WEEK = [1, 2, 3, 4, 5, 6, 0];

function dayName(day: number): string {
    return new Intl.DateTimeFormat(getLocale(), { weekday: 'short' }).format(new Date(2026, 0, 4 + day));
}

export function TimeSlotsEditor<T extends TimeSlot & { pricePerKwh?: number }>({
    label,
    hint,
    slots,
    onChange,
    newSlot,
    currency,
}: {
    label: string;
    hint: string;
    slots: T[];
    onChange: (slots: T[]) => void;
    newSlot: () => T;
    currency?: string;
}) {
    const update = (i: number, patch: Partial<T>) => onChange(slots.map((s, j) => (j === i ? { ...s, ...patch } : s)));
    return (
        <div data-setting className="space-y-2">
            <div>
                <div className="text-sm font-medium">{label}</div>
                <p className="text-xs text-muted-foreground">{hint}</p>
            </div>
            {slots.map((slot, i) => (
                <div
                    key={`slot-${String(i)}`}
                    className="flex flex-wrap items-center gap-2 rounded-2xl bg-secondary/50 px-3 py-2"
                >
                    <div className="flex flex-wrap gap-1">
                        {WEEK.map((day) => {
                            const on = slot.days.includes(day);
                            return (
                                <button
                                    key={day}
                                    type="button"
                                    aria-pressed={on}
                                    onClick={() => {
                                        const days = on ? slot.days.filter((d) => d !== day) : [...slot.days, day];
                                        if (days.length) update(i, { days } as Partial<T>);
                                    }}
                                    className={cn(
                                        'rounded-full px-2 py-0.5 text-xs',
                                        on
                                            ? 'bg-primary text-primary-foreground'
                                            : 'bg-background/60 text-muted-foreground',
                                    )}
                                >
                                    {dayName(day)}
                                </button>
                            );
                        })}
                    </div>
                    <Input
                        type="time"
                        aria-label={m.settings_off_peak_start()}
                        value={slot.start}
                        onChange={(e) => e.target.value && update(i, { start: e.target.value } as Partial<T>)}
                        className="w-28 rounded-full px-3"
                    />
                    <span className="text-muted-foreground">→</span>
                    <Input
                        type="time"
                        aria-label={m.settings_off_peak_end()}
                        value={slot.end}
                        onChange={(e) => e.target.value && update(i, { end: e.target.value } as Partial<T>)}
                        className="w-28 rounded-full px-3"
                    />
                    {currency !== undefined && (
                        <>
                            <Input
                                type="number"
                                min={0}
                                step={0.01}
                                aria-label={m.settings_off_peak_price()}
                                value={slot.pricePerKwh ?? 0}
                                onChange={(e) => update(i, { pricePerKwh: e.target.valueAsNumber || 0 } as Partial<T>)}
                                className="w-24 rounded-full px-3"
                            />
                            <span className="text-xs text-muted-foreground">{currency}/kWh</span>
                        </>
                    )}
                    <Button
                        type="button"
                        size="icon"
                        variant="ghost"
                        className="ml-auto rounded-full"
                        aria-label={m.settings_off_peak_remove()}
                        onClick={() => onChange(slots.filter((_, j) => j !== i))}
                    >
                        <Trash2 />
                    </Button>
                </div>
            ))}
            <Button
                type="button"
                size="sm"
                variant="secondary"
                className="rounded-full"
                onClick={() => onChange([...slots, newSlot()])}
            >
                <Plus /> {m.settings_off_peak_add()}
            </Button>
        </div>
    );
}
