import type { SliceProfileDto } from '@kobralink/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CircleCheck, CircleX, Layers, Trash2, Upload } from 'lucide-react';
import { useRef } from 'react';
import { toast } from 'sonner';
import { profileLine } from '@/components/printer/files/slice-dialog';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { useCanOperate } from '@/hooks/use-role';
import { api } from '@/lib/api';
import { m } from '@/lib/i18n';
import { sliceProfilesQuery, slicerStatusQuery } from '@/lib/queries';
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
                {s && (
                    <div className="flex items-start gap-3 rounded-2xl bg-secondary/50 px-4 py-3 text-sm">
                        {s.available ? (
                            <CircleCheck className="mt-0.5 size-4 shrink-0 text-primary-strong" />
                        ) : (
                            <CircleX className="mt-0.5 size-4 shrink-0 text-destructive" />
                        )}
                        <div className="min-w-0">
                            <p className="font-medium">
                                {s.available
                                    ? m.slice_status_found({ version: s.version ?? '?' })
                                    : m.slice_status_missing()}
                            </p>
                            <p className="break-all text-xs text-muted-foreground">
                                {s.available ? s.path : m.slice_status_missing_hint()}
                            </p>
                        </div>
                    </div>
                )}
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
