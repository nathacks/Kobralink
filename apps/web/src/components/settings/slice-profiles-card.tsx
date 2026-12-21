import type { SliceProfileDto, SlicerStatusDto } from '@kobralink/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CircleCheck, CircleX, Download, Layers, Loader2, Trash2, Upload } from 'lucide-react';
import { useRef } from 'react';
import { toast } from 'sonner';
import { profileLine } from '@/components/printer/files/slice-dialog';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Progress } from '@/components/ui/progress';
import { useCanOperate, useIsAdmin } from '@/hooks/use-role';
import { api } from '@/lib/api';
import { m } from '@/lib/i18n';
import { sliceProfilesQuery, slicerStatusQuery } from '@/lib/queries';
import { cn } from '@/lib/utils';
import { alertConfirmationDialogStore } from '@/stores/alert-confirmation-dialog';

export function SliceProfilesCard() {
    const qc = useQueryClient();
    const status = useQuery(slicerStatusQuery);
    const profiles = useQuery(sliceProfilesQuery);
    const canOperate = useCanOperate();
    const input = useRef<HTMLInputElement>(null);
    const refresh = () => void qc.invalidateQueries({ queryKey: ['slicer', 'profiles'] });
    const add = useMutation({
        mutationFn: api.slicer.importProfile,
        onSuccess: (p) => {
            toast.success(m.slice_profile_added({ name: p.name }));
            refresh();
        },
        onError: (e: Error) => toast.error(e.message),
    });
    const remove = (p: SliceProfileDto) =>
        alertConfirmationDialogStore.actions.openAlertDialog({
            title: m.slice_profile_delete_title({ name: p.name }),
            description: m.slice_profile_delete_hint(),
            actionLabel: m.common_delete(),
            onAction: async () => {
                await api.slicer.removeProfile(p.id);
                refresh();
            },
        });
    const s = status.data;

    return (
        <Card id="server-slicing" className="scroll-mt-24 rounded-3xl">
            <CardHeader>
                <CardTitle>{m.slice_settings_title()}</CardTitle>
                <CardDescription>{m.slice_settings_hint()}</CardDescription>
            </CardHeader>
            <CardContent className="grid gap-4">
                {s && <OrcaStatus status={s} />}
                <div className="grid gap-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                        <h3 className="text-sm font-medium">{m.slice_profiles()}</h3>
                        {canOperate && (
                            <Button
                                size="sm"
                                className="rounded-full"
                                disabled={add.isPending}
                                onClick={() => input.current?.click()}
                            >
                                <Upload /> {m.slice_profile_import()}
                            </Button>
                        )}
                    </div>
                    <p className="text-xs text-muted-foreground">{m.slice_profile_import_hint()}</p>
                    {profiles.data?.length === 0 && (
                        <p className="rounded-2xl bg-secondary/50 px-4 py-3 text-sm text-muted-foreground">
                            {m.slice_profiles_empty()}
                        </p>
                    )}
                    <ul className="grid gap-2">
                        {profiles.data?.map((p) => (
                            <li
                                key={p.id}
                                className="flex flex-wrap items-center gap-3 rounded-2xl bg-secondary/50 px-4 py-3"
                            >
                                <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-primary/15 text-primary-strong">
                                    <Layers className="size-4" />
                                </span>
                                <div className="min-w-0 flex-[1_1_12rem]">
                                    <p className="text-sm font-medium">{p.name}</p>
                                    <p className="text-xs text-muted-foreground">{profileLine(p)}</p>
                                </div>
                                {canOperate && (
                                    <Button
                                        size="icon"
                                        variant="ghost"
                                        className="rounded-full"
                                        aria-label={m.slice_profile_delete_title({ name: p.name })}
                                        onClick={() => remove(p)}
                                    >
                                        <Trash2 />
                                    </Button>
                                )}
                            </li>
                        ))}
                    </ul>
                </div>
                <input
                    ref={input}
                    type="file"
                    accept=".3mf"
                    className="hidden"
                    onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (file) add.mutate(file);
                        e.target.value = '';
                    }}
                />
            </CardContent>
        </Card>
    );
}

function OrcaStatus({ status: s }: { status: SlicerStatusDto }) {
    const qc = useQueryClient();
    const isAdmin = useIsAdmin();
    const refresh = (data?: SlicerStatusDto) =>
        data
            ? qc.setQueryData(['slicer', 'status'], data)
            : void qc.invalidateQueries({ queryKey: ['slicer', 'status'] });
    const install = useMutation({
        mutationFn: api.slicer.install,
        onSuccess: refresh,
        onError: (e: Error) => toast.error(e.message),
    });
    const uninstall = () =>
        alertConfirmationDialogStore.actions.openAlertDialog({
            title: m.slice_uninstall_title(),
            description: m.slice_uninstall_hint(),
            actionLabel: m.slice_uninstall(),
            onAction: async () => {
                await api.slicer.uninstall();
                refresh();
            },
        });
    const busy = s.install.state === 'downloading' || s.install.state === 'extracting';
    const title = s.available
        ? m.slice_status_found({ version: s.version ?? '?' })
        : s.path
          ? m.slice_status_broken()
          : m.slice_status_missing();
    const detail = s.available
        ? s.path
        : (s.problem ?? (s.installable ? m.slice_install_hint() : m.slice_status_missing_hint()));

    return (
        <div className="grid gap-3 rounded-2xl bg-secondary/50 px-4 py-3 text-sm">
            <div className="flex flex-wrap items-start gap-3">
                {s.available ? (
                    <CircleCheck className="mt-0.5 size-4 shrink-0 text-primary-strong" />
                ) : (
                    <CircleX className="mt-0.5 size-4 shrink-0 text-destructive" />
                )}
                <div className="min-w-0 flex-[1_1_12rem]">
                    <p className="font-medium">{title}</p>
                    <p className={cn('text-xs text-muted-foreground', s.available ? 'break-all' : 'break-words')}>
                        {detail}
                    </p>
                </div>
                {isAdmin && s.installable && !busy && !s.managed && !s.available && (
                    <Button
                        size="sm"
                        className="rounded-full"
                        disabled={install.isPending}
                        onClick={() => install.mutate()}
                    >
                        <Download /> {m.slice_install()}
                    </Button>
                )}
                {isAdmin && s.managed && !busy && (
                    <Button size="sm" variant="ghost" className="rounded-full" onClick={uninstall}>
                        <Trash2 /> {m.slice_uninstall()}
                    </Button>
                )}
            </div>
            {busy && (
                <div className="grid gap-1.5">
                    <p className="flex items-center gap-2 text-xs font-medium text-primary-strong">
                        <Loader2 className="size-3.5 animate-spin" />
                        {s.install.state === 'downloading'
                            ? m.slice_install_downloading({ percent: Math.round(s.install.progress * 100) })
                            : m.slice_install_extracting()}
                    </p>
                    <Progress value={s.install.progress * 100} aria-label={m.slice_install()} />
                </div>
            )}
            {s.install.state === 'error' && (
                <p className="text-xs text-destructive">{m.slice_install_failed({ error: s.install.error ?? '' })}</p>
            )}
        </div>
    );
}
