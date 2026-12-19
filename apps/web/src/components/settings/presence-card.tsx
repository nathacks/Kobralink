import type { AppSettings } from '@kobralink/shared';
import { useForm, useSelector } from '@tanstack/react-form';
import { useSaveSettings } from '@/hooks/use-save-settings';
import { m } from '@/lib/i18n';
import { SettingsCard } from './settings-form-card';
import { TimeSlotsEditor, WEEK } from './time-slots-editor';

export const PRESENCE_KEYS = ['presenceSlots'] as const satisfies readonly (keyof AppSettings)[];

export function PresenceCard({ settings }: { settings: AppSettings }) {
    const save = useSaveSettings();
    const form = useForm({
        defaultValues: { presenceSlots: settings.presenceSlots },
        onSubmit: ({ value, formApi }) =>
            save
                .mutateAsync(value)
                .then(() => formApi.reset(value))
                .catch(() => undefined),
    });
    const changed = useSelector(form.store, (s) => !s.isDefaultValue);
    return (
        <SettingsCard
            title={m.settings_presence()}
            description={m.settings_presence_hint()}
            onSubmit={() => void form.handleSubmit()}
            changed={changed}
            onDiscard={() => form.reset()}
            submitting={save.isPending}
        >
            <form.Field name="presenceSlots">
                {(field) => (
                    <TimeSlotsEditor
                        label={m.settings_presence_slots()}
                        hint={m.settings_presence_slots_hint()}
                        slots={field.state.value}
                        onChange={field.handleChange}
                        newSlot={() => ({ days: [...WEEK], start: '08:00', end: '22:00' })}
                    />
                )}
            </form.Field>
        </SettingsCard>
    );
}
