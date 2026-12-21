import type { AppSettings, QuoteSettings } from '@kobralink/shared';
import { useForm, useSelector } from '@tanstack/react-form';
import { Input } from '@/components/ui/input';
import { useSaveSettings } from '@/hooks/use-save-settings';
import { m } from '@/lib/i18n';
import { SettingsCard, SwitchRow } from './settings-form-card';

export const QUOTE_KEYS = ['quote'] as const satisfies readonly (keyof AppSettings)[];

type NumberField = 'marginPercent' | 'hourlyRate' | 'setupFee' | 'vatPercent' | 'validityDays';
type TextField = 'businessName' | 'businessDetails' | 'footer';

const AREA =
    'min-h-20 w-full rounded-2xl border border-input bg-transparent px-4 py-2 text-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 dark:bg-input/30';

export function QuoteCard({ settings }: { settings: AppSettings }) {
    const save = useSaveSettings();
    const form = useForm({
        defaultValues: settings.quote as QuoteSettings,
        onSubmit: ({ value, formApi }) =>
            save
                .mutateAsync({ quote: value })
                .then(() => formApi.reset(value))
                .catch(() => undefined),
    });
    const changed = useSelector(form.store, (s) => !s.isDefaultValue);
    const num = (name: NumberField, label: string, hint: string, step: number) => (
        <form.Field name={name}>
            {(field) => (
                <SwitchRow label={label} hint={hint}>
                    <Input
                        aria-label={label}
                        type="number"
                        min={name === 'validityDays' ? 1 : 0}
                        step={step}
                        value={Number.isNaN(field.state.value) ? '' : field.state.value}
                        onChange={(e) => field.handleChange(e.target.valueAsNumber || 0)}
                        className="w-28 rounded-full px-4"
                    />
                </SwitchRow>
            )}
        </form.Field>
    );
    const text = (name: TextField, label: string, hint: string, multiline: boolean) => (
        <form.Field name={name}>
            {(field) => (
                <div data-setting className="grid gap-1.5 py-1">
                    <div className="text-sm font-medium">{label}</div>
                    <p className="text-xs text-muted-foreground">{hint}</p>
                    {multiline ? (
                        <textarea
                            aria-label={label}
                            value={field.state.value}
                            maxLength={1000}
                            onChange={(e) => field.handleChange(e.target.value)}
                            className={AREA}
                        />
                    ) : (
                        <Input
                            aria-label={label}
                            value={field.state.value}
                            maxLength={120}
                            onChange={(e) => field.handleChange(e.target.value)}
                            className="rounded-full px-4"
                        />
                    )}
                </div>
            )}
        </form.Field>
    );
    return (
        <SettingsCard
            title={m.settings_quote()}
            description={m.settings_quote_hint()}
            onSubmit={() => void form.handleSubmit()}
            changed={changed}
            onDiscard={() => form.reset()}
            submitting={save.isPending}
        >
            {text('businessName', m.settings_quote_business(), m.settings_quote_business_hint(), false)}
            {text('businessDetails', m.settings_quote_details(), m.settings_quote_details_hint(), true)}
            {num('marginPercent', m.settings_quote_margin(), m.settings_quote_margin_hint(), 1)}
            {num('hourlyRate', m.settings_quote_hourly(), m.settings_quote_hourly_hint(), 0.1)}
            {num('setupFee', m.settings_quote_setup(), m.settings_quote_setup_hint(), 0.5)}
            {num('vatPercent', m.settings_quote_vat(), m.settings_quote_vat_hint(), 0.1)}
            {num('validityDays', m.settings_quote_validity(), m.settings_quote_validity_hint(), 1)}
            {text('footer', m.settings_quote_footer(), m.settings_quote_footer_hint(), true)}
        </SettingsCard>
    );
}
