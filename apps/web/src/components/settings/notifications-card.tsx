import { type AppSettings, notificationEventsSchema, notificationSettingsSchema, optionalUrl } from '@kobralink/shared';
import { useForm, useSelector } from '@tanstack/react-form';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BellRing } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { FieldError, fieldInvalid } from '@/components/form/field-error';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { useSaveSettings } from '@/hooks/use-save-settings';
import { api } from '@/lib/api';
import { m } from '@/lib/i18n';
import { currentPushSubscription, disablePush, enablePush, pushSupport } from '@/lib/push';
import { Field, SettingsCard, SwitchRow } from './settings-form-card';

const schema = notificationSettingsSchema.required().extend({
    events: notificationEventsSchema.required(),
    webhookUrl: optionalUrl,
    discordUrl: optionalUrl,
    ntfyUrl: optionalUrl,
    gotifyUrl: optionalUrl,
    appriseUrl: optionalUrl,
});

type TextField =
    | 'webhookUrl'
    | 'discordUrl'
    | 'telegramToken'
    | 'telegramChatId'
    | 'ntfyUrl'
    | 'gotifyUrl'
    | 'gotifyToken'
    | 'pushoverUser'
    | 'pushoverToken'
    | 'appriseUrl'
    | 'smtpHost'
    | 'smtpUser'
    | 'smtpPassword'
    | 'smtpFrom'
    | 'smtpTo';

const EVENT_LABELS: [keyof AppSettings['notifications']['events'], () => string][] = [
    ['printStarted', m.notif_ev_print_started],
    ['printFinished', m.notif_ev_print_finished],
    ['printCancelled', m.notif_ev_print_cancelled],
    ['printPaused', m.notif_ev_print_paused],
    ['printerOffline', m.notif_ev_printer_offline],
    ['printerOnline', m.notif_ev_printer_online],
    ['dryingDone', m.notif_ev_drying_done],
    ['queueNext', m.notif_ev_queue_next],
    ['scheduledPrint', m.notif_ev_scheduled_print],
    ['maintenanceDue', m.notif_ev_maintenance_due],
    ['automation', m.notif_ev_automation],
    ['alerts', m.notif_ev_alerts],
    ['printFailure', m.notif_ev_print_failure],
];

function PushRow() {
    const support = pushSupport();
    const qc = useQueryClient();
    const sub = useQuery({ queryKey: ['push-subscription'], queryFn: currentPushSubscription, staleTime: Infinity });
    const toggle = useMutation({
        mutationFn: async (on: boolean) => {
            if (on) return enablePush();
            if (sub.data) await disablePush(sub.data);
            return null;
        },
        onSuccess: (next) => {
            qc.setQueryData(['push-subscription'], next);
            if (next) toast.success(m.notif_push_enabled());
        },
        onError: (e) => toast.error(e.message === 'denied' ? m.notif_browser_denied() : e.message),
    });
    return (
        <SwitchRow
            label={m.notif_push()}
            hint={
                support === 'insecure'
                    ? m.notif_push_insecure()
                    : support === 'unsupported'
                      ? m.notif_push_unsupported()
                      : m.notif_push_hint()
            }
        >
            <Switch
                checked={!!sub.data}
                disabled={support !== 'ok' || sub.isPending || toggle.isPending}
                onCheckedChange={(on) => toggle.mutate(on)}
            />
        </SwitchRow>
    );
}

export function NotificationsCard({ settings }: { settings: AppSettings }) {
    const save = useSaveSettings();
    const [perm, setPerm] = useState<NotificationPermission | 'unsupported'>(() =>
        'Notification' in window ? Notification.permission : 'unsupported',
    );
    const test = useMutation({
        mutationFn: api.events.test,
        onSuccess: (r) => {
            if (r.failed.length) toast.error(r.failed.map((f) => `${f.channel}: ${f.error}`).join(' · '));
            else toast.success(m.notif_test_ok({ channels: r.delivered.join(', ') || '—' }));
            if ('Notification' in window && Notification.permission === 'granted') {
                new Notification(m.notify_test_title(), { body: m.notify_test_body() });
            }
        },
    });
    const form = useForm({
        defaultValues: settings.notifications,
        validators: { onSubmit: schema },
        onSubmit: ({ value, formApi }) =>
            save
                .mutateAsync({ notifications: value })
                .then(() => formApi.reset(value))
                .catch(() => undefined),
    });
    const changed = useSelector(form.store, (s) => !s.isDefaultValue);
    const text = (name: TextField, label: string, placeholder: string, hint?: string, type = 'text') => (
        <form.Field name={name}>
            {(field) => (
                <Field label={label} htmlFor={field.name} hint={hint}>
                    <Input
                        id={field.name}
                        type={type}
                        placeholder={placeholder}
                        value={field.state.value}
                        onBlur={field.handleBlur}
                        onChange={(e) => field.handleChange(e.target.value)}
                        aria-invalid={fieldInvalid(field.state.meta)}
                        className="rounded-full px-4"
                    />
                    <FieldError meta={field.state.meta} />
                </Field>
            )}
        </form.Field>
    );
    return (
        <SettingsCard
            title={m.notif_title()}
            description={m.notif_hint()}
            onSubmit={() => void form.handleSubmit()}
            changed={changed}
            onDiscard={() => form.reset()}
            submitting={save.isPending}
            extra={
                <Button
                    type="button"
                    variant="secondary"
                    className="rounded-full"
                    disabled={test.isPending}
                    onClick={() => test.mutate()}
                >
                    <BellRing /> {m.notif_test()}
                </Button>
            }
        >
            <form.Field name="browser">
                {(field) => (
                    <SwitchRow
                        label={m.notif_browser()}
                        hint={
                            perm === 'unsupported'
                                ? m.notif_browser_unsupported()
                                : perm === 'denied'
                                  ? m.notif_browser_denied()
                                  : perm === 'default'
                                    ? m.notif_browser_ask()
                                    : m.notif_browser_hint()
                        }
                    >
                        <div className="flex items-center gap-2">
                            {perm === 'default' && (
                                <Button
                                    type="button"
                                    size="sm"
                                    variant="secondary"
                                    className="rounded-full"
                                    onClick={() => Notification.requestPermission().then(setPerm)}
                                >
                                    {m.notif_browser_allow()}
                                </Button>
                            )}
                            <Switch checked={field.state.value} onCheckedChange={field.handleChange} />
                        </div>
                    </SwitchRow>
                )}
            </form.Field>
            <PushRow />
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                {text('discordUrl', 'Discord', 'https://discord.com/api/webhooks/…', m.notif_discord_hint())}
                {text('ntfyUrl', 'ntfy', 'https://ntfy.sh/kobralink', m.notif_ntfy_hint())}
                {text('telegramToken', m.notif_telegram_token(), '123456:ABC-DEF…')}
                {text('telegramChatId', m.notif_telegram_chat(), '-1001234567890')}
            </div>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                {text('gotifyUrl', 'Gotify', 'https://gotify.example.com', m.notif_gotify_hint())}
                {text('gotifyToken', m.notif_gotify_token(), 'AbCdEf…')}
                {text('pushoverUser', m.notif_pushover_user(), 'uQiRzpo4DXghDmr9QzzfQu27cmVRsG')}
                {text('pushoverToken', m.notif_pushover_token(), 'azGDORePK8gMaC0QOYAMyEEuzJnyUi')}
            </div>
            {text('appriseUrl', 'Apprise', 'http://apprise:8000/notify/kobralink', m.notif_apprise_hint())}
            {text('webhookUrl', m.notif_webhook(), 'https://…', m.notif_webhook_hint())}
            <div>
                <div className="text-sm font-medium">{m.notif_email()}</div>
                <p className="mb-2 text-xs text-muted-foreground">{m.notif_email_hint()}</p>
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-[1fr_8rem]">
                    {text('smtpHost', m.notif_smtp_host(), 'smtp.example.com')}
                    <form.Field name="smtpPort">
                        {(field) => (
                            <Field label={m.notif_smtp_port()} htmlFor={field.name}>
                                <Input
                                    id={field.name}
                                    type="number"
                                    min={1}
                                    max={65535}
                                    value={field.state.value}
                                    onBlur={field.handleBlur}
                                    onChange={(e) => field.handleChange(e.target.valueAsNumber)}
                                    aria-invalid={fieldInvalid(field.state.meta)}
                                    className="rounded-full px-4"
                                />
                                <FieldError meta={field.state.meta} />
                            </Field>
                        )}
                    </form.Field>
                </div>
                <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
                    {text('smtpUser', m.notif_smtp_user(), 'kobralink@example.com')}
                    {text('smtpPassword', m.notif_smtp_password(), '', undefined, 'password')}
                    {text('smtpFrom', m.notif_smtp_from(), 'Kobralink <kobralink@example.com>')}
                    {text('smtpTo', m.notif_smtp_to(), 'moi@example.com')}
                </div>
            </div>
            <form.Field name="snapshot">
                {(field) => (
                    <SwitchRow label={m.notif_snapshot()} hint={m.notif_snapshot_hint()}>
                        <Switch checked={field.state.value} onCheckedChange={field.handleChange} />
                    </SwitchRow>
                )}
            </form.Field>
            <div>
                <div className="mb-2 text-sm font-medium">{m.notif_events()}</div>
                <div className="grid gap-x-6 sm:grid-cols-2">
                    {EVENT_LABELS.map(([key, label]) => (
                        <form.Field key={key} name={`events.${key}`}>
                            {(field) => (
                                <SwitchRow label={label()}>
                                    <Switch checked={field.state.value} onCheckedChange={field.handleChange} />
                                </SwitchRow>
                            )}
                        </form.Field>
                    ))}
                </div>
            </div>
        </SettingsCard>
    );
}
