import type { CreatedShareLinkDto } from '@kobralink/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link2, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { CopyKeyButton } from '@/components/settings/api-keys-card';
import { isLocalUrl } from '@/components/spools/spool-label';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { api } from '@/lib/api';
import { formatDate } from '@/lib/format';
import { m } from '@/lib/i18n';
import { appSettingsQuery } from '@/lib/queries';

export const SHARE_DURATIONS = [1, 6, 24, 24 * 7, 24 * 30];

export function shareUrl(base: string, token: string): string {
    return `${base.replace(/\/+$/, '')}/share/${token}`;
}

function durationLabel(hours: number): string {
    return hours < 24 ? m.share_hours({ hours }) : m.share_days({ days: hours / 24 });
}

export function ShareDialog({ printerId }: { printerId: string }) {
    const qc = useQueryClient();
    const settings = useQuery(appSettingsQuery);
    const links = useQuery({ queryKey: ['printers', printerId, 'shares'], queryFn: () => api.shares.list(printerId) });
    const [hours, setHours] = useState(24);
    const [label, setLabel] = useState('');
    const [created, setCreated] = useState<CreatedShareLinkDto | null>(null);
    const base = settings.data?.publicUrl || window.location.origin;
    const refresh = () => qc.invalidateQueries({ queryKey: ['printers', printerId, 'shares'] });
    const create = useMutation({
        mutationFn: () => api.shares.create(printerId, { hours, label }),
        onSuccess: (link) => {
            setCreated(link);
            setLabel('');
            void refresh();
        },
        onError: (e: Error) => toast.error(e.message),
    });
    const remove = useMutation({
        mutationFn: (id: string) => api.shares.remove(printerId, id),
        onSuccess: () => void refresh(),
    });
    const url = created ? shareUrl(base, created.token) : '';
    return (
        <div className="grid gap-4 py-2">
            <p className="text-sm text-muted-foreground">{m.share_hint()}</p>
            <form
                className="flex flex-wrap items-end gap-3"
                onSubmit={(e) => {
                    e.preventDefault();
                    create.mutate();
                }}
            >
                <div className="grid gap-1.5">
                    <Label htmlFor="share-duration">{m.share_duration()}</Label>
                    <Select value={String(hours)} onValueChange={(v) => setHours(Number(v))}>
                        <SelectTrigger id="share-duration" className="h-9 w-28 rounded-full px-4">
                            <SelectValue>{durationLabel(hours)}</SelectValue>
                        </SelectTrigger>
                        <SelectContent title={m.share_duration()}>
                            {SHARE_DURATIONS.map((h) => (
                                <SelectItem key={h} value={String(h)}>
                                    {durationLabel(h)}
                                </SelectItem>
                            ))}
                        </SelectContent>
                    </Select>
                </div>
                <div className="grid min-w-40 flex-1 gap-1.5">
                    <Label htmlFor="share-label">{m.share_label()}</Label>
                    <Input
                        id="share-label"
                        value={label}
                        maxLength={64}
                        onChange={(e) => setLabel(e.target.value)}
                        className="rounded-full px-4"
                    />
                </div>
                <Button type="submit" className="rounded-full" disabled={create.isPending}>
                    <Link2 /> {m.share_create()}
                </Button>
            </form>
            {created && (
                <div className="grid gap-2 rounded-2xl bg-primary/10 p-3">
                    <p className="text-sm font-medium">{m.share_created()}</p>
                    <div className="flex items-start gap-2">
                        <code className="min-w-0 flex-1 break-all rounded-xl bg-background/60 px-3 py-2 font-mono text-xs">
                            {url}
                        </code>
                        <CopyKeyButton value={url} copied={m.share_copied()} />
                    </div>
                    {isLocalUrl(url) && (
                        <p role="alert" className="text-xs text-destructive">
                            {m.share_localhost({ url: base })}
                        </p>
                    )}
                </div>
            )}
            <div className="grid gap-2">
                <div className="text-sm font-medium">{m.share_active()}</div>
                {links.data?.length ? (
                    <ul className="grid gap-1.5">
                        {links.data.map((l) => (
                            <li
                                key={l.id}
                                className="flex items-center gap-2 rounded-2xl bg-secondary/60 px-3 py-2 text-sm"
                            >
                                <span className="min-w-0 flex-1 truncate">
                                    {l.label ? `${l.label} · ` : ''}
                                    <span className="text-muted-foreground">
                                        {m.share_expires({ date: formatDate(l.expiresAt) })}
                                    </span>
                                </span>
                                <Button
                                    type="button"
                                    size="icon"
                                    variant="ghost"
                                    className="rounded-full"
                                    aria-label={m.share_revoke()}
                                    disabled={remove.isPending}
                                    onClick={() => remove.mutate(l.id)}
                                >
                                    <Trash2 />
                                </Button>
                            </li>
                        ))}
                    </ul>
                ) : (
                    <p className="text-sm text-muted-foreground">{m.share_none()}</p>
                )}
            </div>
        </div>
    );
}
