import { modelProfileMismatch, printerSpecs, type SliceOverrides } from '@kobralink/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { TriangleAlert } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { SwitchRow } from '@/components/settings/settings-form-card';
import { Button } from '@/components/ui/button';
import { DialogFooter } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { usePrinter } from '@/hooks/use-printers';
import { api } from '@/lib/api';
import { m } from '@/lib/i18n';
import { sliceProfilesQuery } from '@/lib/queries';
import { confirmationDialogStore } from '@/stores/confirmation-dialog';

const PROJECT = 'project';

export function SliceDialog({ printerId, files }: { printerId: string; files: File[] }) {
    const qc = useQueryClient();
    const close = confirmationDialogStore.actions.closeDialog;
    const profiles = useQuery(sliceProfilesQuery);
    const modeId = usePrinter(printerId, (p) => p?.modeId);
    const allProjects = files.every((f) => /\.3mf$/i.test(f.name));
    const list = profiles.data ?? [];
    const [choice, setChoice] = useState<string | null>(null);
    const selected = choice || list[0]?.id || (allProjects ? PROJECT : '');
    const profile = list.find((p) => p.id === selected);
    const [overrides, setOverrides] = useState<SliceOverrides>({});
    const [busy, setBusy] = useState(false);
    const set = (patch: SliceOverrides) => setOverrides((o) => ({ ...o, ...patch }));
    const mismatch = profile && modelProfileMismatch(profile.printerModel, printerSpecs(modeId)?.name);

    const submit = async () => {
        setBusy(true);
        let sent = 0;
        for (const file of files) {
            await api.slicer
                .slice(file, {
                    printerId,
                    profileId: selected === PROJECT ? null : selected,
                    overrides: selected === PROJECT ? {} : overrides,
                })
                .then(() => sent++)
                .catch((e: Error) => toast.error(`${file.name} : ${e.message}`));
        }
        setBusy(false);
        void qc.invalidateQueries({ queryKey: ['slicer', 'jobs', printerId] });
        if (sent) close();
    };

    if (profiles.isSuccess && list.length === 0 && !allProjects) {
        return (
            <div className="grid gap-3 py-2 text-sm">
                <p className="text-muted-foreground">{m.slice_no_profile()}</p>
                <DialogFooter>
                    <Button asChild className="rounded-full" onClick={close}>
                        <Link to="/settings/slicer" hash="server-slicing">
                            {m.slice_open_settings()}
                        </Link>
                    </Button>
                </DialogFooter>
            </div>
        );
    }

    return (
        <form
            noValidate
            className="grid gap-4 py-2"
            onSubmit={(e) => {
                e.preventDefault();
                void submit();
            }}
        >
            <p className="text-sm text-muted-foreground">
                {files.length > 1 ? m.slice_files_count({ count: files.length }) : files[0]?.name}
            </p>
            <SwitchRow
                label={m.slice_profile()}
                hint={profile ? profileLine(profile) : selected === PROJECT ? m.slice_project_hint() : undefined}
            >
                <Select value={selected} onValueChange={(v) => v && setChoice(v)}>
                    <SelectTrigger aria-label={m.slice_profile()} className="w-56 max-w-full rounded-full">
                        <SelectValue placeholder={m.slice_profile()} />
                    </SelectTrigger>
                    <SelectContent title={m.slice_profile()}>
                        {allProjects && <SelectItem value={PROJECT}>{m.slice_project_settings()}</SelectItem>}
                        {list.map((p) => (
                            <SelectItem key={p.id} value={p.id}>
                                {p.name}
                            </SelectItem>
                        ))}
                    </SelectContent>
                </Select>
            </SwitchRow>
            {mismatch && (
                <p className="flex items-start gap-2 rounded-2xl bg-amber-500/10 px-3 py-2 text-xs text-amber-600 dark:text-amber-400">
                    <TriangleAlert className="mt-0.5 size-3.5 shrink-0" />
                    {m.slice_model_mismatch({ model: profile.printerModel })}
                </p>
            )}
            {profile && (
                <>
                    <SwitchRow label={m.slice_supports()}>
                        <Switch
                            aria-label={m.slice_supports()}
                            checked={overrides.supports ?? profile.supports}
                            onCheckedChange={(supports) => set({ supports })}
                        />
                    </SwitchRow>
                    <SwitchRow label={m.slice_brim()}>
                        <Switch
                            aria-label={m.slice_brim()}
                            checked={overrides.brim ?? profile.brim}
                            onCheckedChange={(brim) => set({ brim })}
                        />
                    </SwitchRow>
                    <SwitchRow label={m.slice_infill()}>
                        <div className="flex items-center gap-2">
                            <Input
                                type="number"
                                min={0}
                                max={100}
                                aria-label={m.slice_infill()}
                                value={overrides.infill ?? profile.infill}
                                onChange={(e) =>
                                    set({ infill: Math.max(0, Math.min(100, Math.round(Number(e.target.value) || 0))) })
                                }
                                className="w-20 rounded-full text-right"
                            />
                            <span className="text-sm text-muted-foreground">%</span>
                        </div>
                    </SwitchRow>
                </>
            )}
            <DialogFooter className="gap-2">
                <Button type="button" variant="ghost" className="rounded-full" onClick={close}>
                    {m.common_cancel()}
                </Button>
                <Button type="submit" className="rounded-full px-5" disabled={busy || !selected}>
                    {m.slice_start()}
                </Button>
            </DialogFooter>
        </form>
    );
}

export function profileLine(p: { printerPreset: string; filamentPresets: string[]; layerHeight: number }): string {
    return [p.printerPreset, p.filamentPresets.join(', '), p.layerHeight ? `${p.layerHeight} mm` : '']
        .filter(Boolean)
        .join(' · ');
}
