import type { AppSettings, TariffSlot } from '@kobralink/shared';
import { useForm, useSelector } from '@tanstack/react-form';
import { Plus, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useSaveSettings } from '@/hooks/use-save-settings';
import { getLocale, m } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import { SettingsCard, SwitchRow } from './settings-form-card';

const WEEK = [1, 2, 3, 4, 5, 6, 0];

function dayName(day: number): string {
    return new Intl.DateTimeFormat(getLocale(), { weekday: 'short' }).format(new Date(2026, 0, 4 + day));
}

function OffPeakSlots({
    slots,
    basePrice,
    currency,
    onChange,
}: {
    slots: TariffSlot[];
    basePrice: number;
    currency: string;
    onChange: (slots: TariffSlot[]) => void;
}) {
    const update = (i: number, patch: Partial<TariffSlot>) =>
        onChange(slots.map((s, j) => (j === i ? { ...s, ...patch } : s)));
    return (
        <div data-setting className="space-y-2">
            <div>
                <div className="text-sm font-medium">{m.settings_off_peak()}</div>
                <p className="text-xs text-muted-foreground">{m.settings_off_peak_hint()}</p>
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
                                        if (days.length) update(i, { days });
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
                        onChange={(e) => e.target.value && update(i, { start: e.target.value })}
                        className="w-28 rounded-full px-3"
                    />
                    <span className="text-muted-foreground">→</span>
                    <Input
                        type="time"
                        aria-label={m.settings_off_peak_end()}
                        value={slot.end}
                        onChange={(e) => e.target.value && update(i, { end: e.target.value })}
                        className="w-28 rounded-full px-3"
                    />
                    <Input
                        type="number"
                        min={0}
                        step={0.01}
                        aria-label={m.settings_off_peak_price()}
                        value={slot.pricePerKwh}
                        onChange={(e) => update(i, { pricePerKwh: e.target.valueAsNumber || 0 })}
                        className="w-24 rounded-full px-3"
                    />
                    <span className="text-xs text-muted-foreground">{currency}/kWh</span>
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
                onClick={() =>
                    onChange([...slots, { days: [...WEEK], start: '22:00', end: '06:00', pricePerKwh: basePrice }])
                }
            >
                <Plus /> {m.settings_off_peak_add()}
            </Button>
        </div>
    );
}

type CostField = 'energyPricePerKwh' | 'printerPowerW';

export const COSTS_KEYS = ['costs'] as const satisfies readonly (keyof AppSettings)[];

export function CostsCard({ settings }: { settings: AppSettings }) {
    const save = useSaveSettings();
    const form = useForm({
        defaultValues: {
            energyPricePerKwh: settings.costs.energyPricePerKwh,
            printerPowerW: settings.costs.printerPowerW,
            offPeakSlots: settings.costs.offPeakSlots,
        },
        onSubmit: ({ value, formApi }) =>
            save
                .mutateAsync({ costs: value })
                .then(() => formApi.reset(value))
                .catch(() => undefined),
    });
    const changed = useSelector(form.store, (s) => !s.isDefaultValue);
    const num = (name: CostField, label: string, hint: string, step: number, id: string) => (
        <form.Field name={name}>
            {(field) => (
                <SwitchRow label={label} hint={hint}>
                    <Input
                        id={id}
                        aria-label={label}
                        type="number"
                        min={0}
                        step={step}
                        value={Number.isNaN(field.state.value) ? '' : field.state.value}
                        onChange={(e) => field.handleChange(e.target.valueAsNumber || 0)}
                        className="w-28 rounded-full px-4"
                    />
                </SwitchRow>
            )}
        </form.Field>
    );
    return (
        <SettingsCard
            title={m.settings_costs()}
            description={m.settings_costs_hint({ currency: settings.currency })}
            onSubmit={() => void form.handleSubmit()}
            changed={changed}
            onDiscard={() => form.reset()}
            submitting={save.isPending}
        >
            {num('energyPricePerKwh', m.settings_energy_price(), m.settings_energy_price_hint(), 0.01, 'cost-energy')}
            {num('printerPowerW', m.settings_printer_power(), m.settings_printer_power_hint(), 5, 'cost-power')}
            <form.Field name="offPeakSlots">
                {(field) => (
                    <form.Subscribe selector={(st) => st.values.energyPricePerKwh}>
                        {(basePrice) => (
                            <OffPeakSlots
                                slots={field.state.value}
                                basePrice={basePrice}
                                currency={settings.currency}
                                onChange={field.handleChange}
                            />
                        )}
                    </form.Subscribe>
                )}
            </form.Field>
        </SettingsCard>
    );
}
