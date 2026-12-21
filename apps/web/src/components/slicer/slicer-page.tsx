import { buildVolumeFor, modelProfileMismatch, printerSpecs } from '@kobralink/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useSelector } from '@tanstack/react-store';
import {
    Box,
    Copy,
    Eye,
    LayoutGrid,
    ListPlus,
    Loader2,
    Play,
    Plus,
    RotateCw,
    Scissors,
    SquareArrowDown,
    Trash2,
    TriangleAlert,
} from 'lucide-react';
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { GcodePreview, PREVIEW_DIALOG_CLASS, usePlateStyle } from '@/components/printer/files/gcode-preview';
import { STATE_LABEL } from '@/components/printer/files/slice-jobs';
import { Button } from '@/components/ui/button';
import { Card, CardAction, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useCostEstimate } from '@/hooks/use-cost-estimate';
import { useFileActions } from '@/hooks/use-file-actions';
import { useFileDrop } from '@/hooks/use-file-drop';
import { usePrinter, usePrinterList } from '@/hooks/use-printers';
import { api } from '@/lib/api';
import { parseFilename } from '@/lib/filename';
import { formatDuration, formatMoney } from '@/lib/format';
import { m } from '@/lib/i18n';
import { filesQuery, sliceJobsQuery, sliceProfilesQuery, slicerStatusQuery } from '@/lib/queries';
import { cn } from '@/lib/utils';
import { confirmationDialogStore } from '@/stores/confirmation-dialog';
import { plateObjectId, slicerPlateStore } from '@/stores/slicer-plate';
import {
    bake,
    colliding,
    isPlateFile,
    laidOnFace,
    loadModel,
    outOfPlate,
    type Plate,
    platePreview,
    rotated,
    toBinaryStl,
} from './plate';
import { SettingsPanel } from './settings-panel';

const PlateScene = lazy(() => import('./plate-scene').then((mod) => ({ default: mod.PlateScene })));

const DEFAULT_PLATE: Plate = { x: 220, y: 220, z: 250 };
const actions = slicerPlateStore.actions;

function usePlate(printerId: string | null): Plate {
    return (
        usePrinter(printerId ?? '', (p) => buildVolumeFor(p?.modeId, p?.settings.profile.buildVolumeMm)) ??
        DEFAULT_PLATE
    );
}

export function SlicerPage() {
    const status = useQuery(slicerStatusQuery);
    if (status.data && !status.data.available) {
        return (
            <Card className="rounded-3xl">
                <CardHeader>
                    <CardTitle>{m.plate_title()}</CardTitle>
                </CardHeader>
                <CardContent className="grid justify-items-start gap-3 text-sm text-muted-foreground">
                    <p>{m.plate_unavailable()}</p>
                    <Button asChild className="rounded-full">
                        <Link to="/settings/slicer" hash="server-slicing">
                            {m.slice_open_settings()}
                        </Link>
                    </Button>
                </CardContent>
            </Card>
        );
    }
    return <Workbench />;
}

function Workbench() {
    const printers = usePrinterList();
    const state = useSelector(slicerPlateStore, (s) => s);
    const printerId =
        state.printerId && printers.some((p) => p.id === state.printerId) ? state.printerId : (printers[0]?.id ?? null);
    const plate = usePlate(printerId);
    const plateStyle = usePlateStyle(printerId ?? '');
    const input = useRef<HTMLInputElement>(null);
    const stage = useRef<HTMLElement>(null);
    const [loading, setLoading] = useState(0);

    const addFiles = async (list: FileList | File[] | null) => {
        const files = Array.from(list ?? []);
        const usable = files.filter((f) => isPlateFile(f.name));
        if (files.length > usable.length) toast.error(m.plate_unsupported_file());
        setLoading(usable.length);
        const loaded = [];
        for (const file of usable) {
            try {
                loaded.push({
                    id: plateObjectId(),
                    name: file.name.replace(/\.[^.]+$/, ''),
                    geometry: await loadModel(file),
                    rotation: [0, 0, 0, 1] as [number, number, number, number],
                    scale: 1,
                });
            } catch (e) {
                toast.error(m.plate_load_failed({ name: file.name, error: (e as Error).message }));
            }
        }
        setLoading(0);
        if (loaded.length) actions.add(loaded, plate);
    };
    const dragging = useFileDrop(stage, true, (files) => void addFiles(files));
    const selected = state.objects.find((o) => o.id === state.selected) ?? null;
    const bad = state.objects.filter((o) => outOfPlate(o, plate)).length;
    const overlapping = useMemo(() => colliding(state.objects), [state.objects]);
    const profile = useQuery(sliceProfilesQuery).data?.find((p) => p.id === state.profileId);
    const preview = useMemo(
        () => platePreview({ ...profile?.settings, ...state.settings }),
        [profile?.settings, state.settings],
    );

    return (
        <div className="grid grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-[minmax(0,1fr)_20rem] xl:grid-cols-[minmax(0,1fr)_24rem]">
            <section
                ref={stage}
                className="relative h-[60svh] min-h-80 overflow-hidden rounded-3xl bg-card lg:sticky lg:top-(--inset-top) lg:h-[calc(100svh-12rem)]"
            >
                <Suspense fallback={null}>
                    <PlateScene
                        plate={plate}
                        plateStyle={plateStyle}
                        objects={state.objects}
                        selected={state.selected}
                        layFlat={state.layFlat}
                        preview={preview}
                        overlapping={overlapping}
                        onSelect={actions.select}
                        onMove={(id, x, y) => actions.update(id, { x, y })}
                        onLayFlat={(id, normal) => {
                            const o = state.objects.find((x) => x.id === id);
                            if (o) actions.update(id, { rotation: laidOnFace(o.rotation, normal) });
                            actions.setLayFlat(false);
                        }}
                    />
                </Suspense>
                <div className="pointer-events-none absolute inset-x-3 top-3 flex flex-wrap gap-2">
                    <Button
                        size="sm"
                        className="pointer-events-auto rounded-full"
                        onClick={() => input.current?.click()}
                    >
                        {loading ? <Loader2 className="animate-spin" /> : <Plus />} {m.plate_add()}
                    </Button>
                    <Button
                        size="sm"
                        variant="secondary"
                        className="pointer-events-auto rounded-full"
                        disabled={state.objects.length === 0}
                        onClick={() => actions.arrange(plate)}
                    >
                        <LayoutGrid /> {m.plate_arrange()}
                    </Button>
                    <Button
                        size="sm"
                        variant={state.layFlat ? 'default' : 'secondary'}
                        aria-pressed={state.layFlat}
                        className="pointer-events-auto rounded-full"
                        disabled={state.objects.length === 0}
                        onClick={() => actions.setLayFlat(!state.layFlat)}
                    >
                        <SquareArrowDown /> {m.plate_lay_flat()}
                    </Button>
                </div>
                {state.layFlat && (
                    <p className="pointer-events-none absolute inset-x-3 top-14 w-fit rounded-full bg-background/80 px-3 py-1 text-xs">
                        {m.plate_lay_flat_hint()}
                    </p>
                )}
                {state.objects.length === 0 && !loading && (
                    <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-2 text-center text-sm text-muted-foreground">
                        <Box className="size-10 text-muted-foreground/60" />
                        <p className="font-medium text-foreground">{m.plate_empty()}</p>
                        <p>{m.plate_empty_hint()}</p>
                    </div>
                )}
                {dragging && (
                    <div className="pointer-events-none absolute inset-2 rounded-3xl border-2 border-dashed border-primary bg-primary/10" />
                )}
                <p className="pointer-events-none absolute bottom-3 left-4 text-xs text-muted-foreground tabular-nums">
                    {m.plate_size({ x: plate.x, y: plate.y, z: plate.z })}
                </p>
                <input
                    ref={input}
                    type="file"
                    accept=".stl,.obj,.3mf"
                    multiple
                    className="hidden"
                    onChange={(e) => {
                        void addFiles(e.target.files);
                        e.target.value = '';
                    }}
                />
            </section>

            <aside className="grid content-start gap-4">
                <TargetCard printerId={printerId} profileId={state.profileId} />
                <ObjectsCard plate={plate} bad={bad} overlapping={overlapping} />
                {selected && <TransformCard key={selected.id} plate={plate} id={selected.id} />}
                <SettingsCard profileId={state.profileId} />
                {printerId && <SliceCard printerId={printerId} bad={bad} overlapping={overlapping.size} />}
            </aside>
        </div>
    );
}

function TargetCard({ printerId, profileId }: { printerId: string | null; profileId: string | null }) {
    const printers = usePrinterList();
    const profiles = useQuery(sliceProfilesQuery);
    const list = profiles.data ?? [];
    const profile = list.find((p) => p.id === profileId) ?? list[0];
    const modeId = usePrinter(printerId ?? '', (p) => p?.modeId);
    useEffect(() => {
        if (profile && profile.id !== profileId) actions.setProfile(profile.id);
    }, [profile, profileId]);

    return (
        <Card className="rounded-3xl">
            <CardContent className="grid grid-cols-[minmax(0,1fr)] gap-3">
                <div className="grid min-w-0 gap-1.5 text-sm font-medium">
                    {m.plate_printer()}
                    <Select value={printerId ?? undefined} onValueChange={(v) => v && actions.setPrinter(v)}>
                        <SelectTrigger aria-label={m.plate_printer()} className="w-full rounded-full">
                            <SelectValue placeholder={m.plate_no_printer()} />
                        </SelectTrigger>
                        <SelectContent title={m.plate_printer()}>
                            {printers.map((p) => (
                                <SelectItem key={p.id} value={p.id}>
                                    {p.name}
                                </SelectItem>
                            ))}
                        </SelectContent>
                    </Select>
                </div>
                <div className="grid min-w-0 gap-1.5 text-sm font-medium">
                    {m.slice_profile()}
                    <Select value={profile?.id} onValueChange={(v) => v && actions.setProfile(v)}>
                        <SelectTrigger aria-label={m.slice_profile()} className="w-full rounded-full">
                            <SelectValue placeholder={m.slice_profile()} />
                        </SelectTrigger>
                        <SelectContent title={m.slice_profile()}>
                            {list.map((p) => (
                                <SelectItem key={p.id} value={p.id}>
                                    {p.name}
                                </SelectItem>
                            ))}
                        </SelectContent>
                    </Select>
                </div>
                {profiles.isSuccess && list.length === 0 && (
                    <p className="text-xs text-muted-foreground">
                        {m.slice_no_profile()}{' '}
                        <Link to="/settings/slicer" hash="server-slicing" className="text-primary-strong underline">
                            {m.slice_open_settings()}
                        </Link>
                    </p>
                )}
                {profile && modelProfileMismatch(profile.printerModel, printerSpecs(modeId)?.name) && (
                    <p className="flex items-start gap-2 rounded-2xl bg-amber-500/10 px-3 py-2 text-xs text-amber-600 dark:text-amber-400">
                        <TriangleAlert className="mt-0.5 size-3.5 shrink-0" />
                        {m.slice_model_mismatch({ model: profile.printerModel })}
                    </p>
                )}
            </CardContent>
        </Card>
    );
}

function ObjectsCard({ plate, bad, overlapping }: { plate: Plate; bad: number; overlapping: Set<string> }) {
    const objects = useSelector(slicerPlateStore, (s) => s.objects);
    const selected = useSelector(slicerPlateStore, (s) => s.selected);
    if (!objects.length) return null;
    return (
        <Card className="rounded-3xl">
            <CardHeader>
                <CardTitle className="text-base">{m.plate_objects({ count: objects.length })}</CardTitle>
                <CardAction>
                    <Button size="sm" variant="ghost" className="rounded-full" onClick={actions.clear}>
                        <Trash2 /> {m.plate_clear()}
                    </Button>
                </CardAction>
            </CardHeader>
            <CardContent className="grid gap-1.5">
                {bad > 0 && (
                    <p className="flex items-start gap-2 rounded-2xl bg-destructive/10 px-3 py-2 text-xs text-destructive">
                        <TriangleAlert className="mt-0.5 size-3.5 shrink-0" />
                        {m.plate_out_of_bounds({ count: bad })}
                    </p>
                )}
                {overlapping.size > 0 && (
                    <p className="flex items-start gap-2 rounded-2xl bg-destructive/10 px-3 py-2 text-xs text-destructive">
                        <TriangleAlert className="mt-0.5 size-3.5 shrink-0" />
                        {m.plate_overlapping({ count: overlapping.size })}
                    </p>
                )}
                {objects.map((o) => {
                    const { size } = bake(o);
                    return (
                        <div
                            key={o.id}
                            className={cn(
                                'flex items-center gap-1 rounded-2xl px-3 py-1.5',
                                o.id === selected ? 'bg-primary/15' : 'bg-secondary/50',
                            )}
                        >
                            <button
                                type="button"
                                onClick={() => actions.select(o.id)}
                                className="min-w-0 flex-1 text-left"
                                aria-pressed={o.id === selected}
                            >
                                <span
                                    className={cn(
                                        'block truncate text-sm',
                                        (outOfPlate(o, plate) || overlapping.has(o.id)) && 'text-destructive',
                                    )}
                                >
                                    {o.name}
                                </span>
                                <span className="block text-xs text-muted-foreground tabular-nums">
                                    {m.plate_dimensions({
                                        x: size.x.toFixed(1),
                                        y: size.y.toFixed(1),
                                        z: size.z.toFixed(1),
                                    })}
                                </span>
                            </button>
                            <Button
                                size="icon"
                                variant="ghost"
                                className="size-8 rounded-full"
                                aria-label={m.plate_duplicate({ name: o.name })}
                                onClick={() => actions.duplicate(o.id, plate)}
                            >
                                <Copy />
                            </Button>
                            <Button
                                size="icon"
                                variant="ghost"
                                className="size-8 rounded-full"
                                aria-label={m.plate_remove({ name: o.name })}
                                onClick={() => actions.remove(o.id)}
                            >
                                <Trash2 />
                            </Button>
                        </div>
                    );
                })}
            </CardContent>
        </Card>
    );
}

function NumberField({
    label,
    value,
    unit,
    onCommit,
}: {
    label: string;
    value: number;
    unit: string;
    onCommit: (n: number) => void;
}) {
    return (
        <div className="grid gap-1 text-xs text-muted-foreground">
            {label}
            <div className="flex items-center gap-1">
                <Input
                    key={value}
                    type="number"
                    aria-label={label}
                    inputMode="decimal"
                    defaultValue={Math.round(value * 100) / 100}
                    onBlur={(e) => {
                        const n = Number(e.target.value.replace(',', '.'));
                        if (Number.isFinite(n) && n !== value) onCommit(n);
                    }}
                    onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
                    className="h-8 rounded-full px-3 text-right text-sm text-foreground"
                />
                <span className="w-5 text-xs">{unit}</span>
            </div>
        </div>
    );
}

function TransformCard({ id, plate }: { id: string; plate: Plate }) {
    const o = useSelector(slicerPlateStore, (s) => s.objects.find((x) => x.id === id));
    const [angle, setAngle] = useState(45);
    if (!o) return null;
    const rotate = (axis: 'x' | 'y' | 'z', deg: number) =>
        actions.update(id, { rotation: rotated(o.rotation, axis, deg) });
    return (
        <Card className="rounded-3xl">
            <CardHeader>
                <CardTitle className="truncate text-base">{o.name}</CardTitle>
            </CardHeader>
            <CardContent className="grid grid-cols-[minmax(0,1fr)] gap-3">
                <div className="grid grid-cols-3 gap-2">
                    <NumberField label="X" unit="mm" value={o.x} onCommit={(x) => actions.update(id, { x })} />
                    <NumberField label="Y" unit="mm" value={o.y} onCommit={(y) => actions.update(id, { y })} />
                    <NumberField
                        label={m.plate_scale()}
                        unit="%"
                        value={o.scale * 100}
                        onCommit={(s) => actions.update(id, { scale: Math.min(1000, Math.max(1, s)) / 100 })}
                    />
                </div>
                <div className="grid gap-1.5">
                    <span className="text-xs text-muted-foreground">{m.plate_rotate()}</span>
                    <div className="flex flex-wrap gap-1.5">
                        {(['x', 'y', 'z'] as const).map((axis) => (
                            <Button
                                key={axis}
                                size="sm"
                                variant="secondary"
                                className="rounded-full"
                                aria-label={m.plate_rotate_axis({ axis: axis.toUpperCase() })}
                                onClick={() => rotate(axis, 90)}
                            >
                                <RotateCw /> {axis.toUpperCase()} 90°
                            </Button>
                        ))}
                    </div>
                    <div className="flex items-center gap-1.5">
                        <Input
                            type="number"
                            aria-label={m.plate_rotate_angle()}
                            value={angle}
                            onChange={(e) => setAngle(Number(e.target.value) || 0)}
                            className="h-8 w-20 rounded-full px-3 text-right text-sm"
                        />
                        <span className="text-xs text-muted-foreground">°</span>
                        <Button
                            size="sm"
                            variant="secondary"
                            className="rounded-full"
                            onClick={() => rotate('z', angle)}
                        >
                            <RotateCw /> {m.plate_rotate_z()}
                        </Button>
                    </div>
                </div>
                <Button
                    size="sm"
                    variant="ghost"
                    className="justify-self-start rounded-full"
                    onClick={() =>
                        actions.update(id, { rotation: [0, 0, 0, 1], scale: 1, x: plate.x / 2, y: plate.y / 2 })
                    }
                >
                    {m.plate_reset_object()}
                </Button>
            </CardContent>
        </Card>
    );
}

function SettingsCard({ profileId }: { profileId: string | null }) {
    const profiles = useQuery(sliceProfilesQuery);
    const overrides = useSelector(slicerPlateStore, (s) => s.settings);
    const profile = profiles.data?.find((p) => p.id === profileId);
    if (!profile) return null;
    return (
        <Card className="rounded-3xl">
            <CardHeader>
                <CardTitle className="text-base">{m.plate_settings()}</CardTitle>
            </CardHeader>
            <CardContent>
                <SettingsPanel
                    base={profile.settings}
                    overrides={overrides}
                    onChange={actions.setSetting}
                    onReset={actions.resetSettings}
                />
            </CardContent>
        </Card>
    );
}

function SliceCard({ printerId, bad, overlapping }: { printerId: string; bad: number; overlapping: number }) {
    const qc = useQueryClient();
    const state = useSelector(slicerPlateStore, (s) => s);
    const jobs = useQuery(sliceJobsQuery(printerId));
    const files = useQuery(filesQuery(printerId));
    const fileActions = useFileActions(printerId);
    const cost = useCostEstimate(printerId);
    const [name, setName] = useState('');
    const [sending, setSending] = useState(false);
    const job = jobs.data?.find((j) => j.id === state.jobId);
    const file = job?.state === 'done' ? files.data?.find((f) => f.id === job.fileIds[0]) : undefined;
    const busy = sending || (job !== undefined && job.state !== 'done' && job.state !== 'error');
    const defaultName = state.objects[0]
        ? `${state.objects[0].name}${state.objects.length > 1 ? ` (${state.objects.length})` : ''}`
        : '';

    useEffect(() => {
        if (job?.state === 'done') void qc.invalidateQueries({ queryKey: ['printers', printerId, 'files'] });
    }, [job?.state, printerId, qc]);

    const slice = async () => {
        if (!state.profileId) return;
        setSending(true);
        try {
            const parts = state.objects.map((o) => new Blob([toBinaryStl(o)], { type: 'model/stl' }));
            const created = await api.slicer.slicePlate(parts, {
                printerId,
                profileId: state.profileId,
                name: (name.trim() || defaultName).slice(0, 80),
                settings: state.settings,
                objects: state.objects.map((o) => ({ x: o.x, y: o.y, name: o.name.slice(0, 80) })),
            });
            actions.setJob(created.id);
            void qc.invalidateQueries({ queryKey: ['slicer', 'jobs', printerId] });
        } catch (e) {
            toast.error((e as Error).message);
        } finally {
            setSending(false);
        }
    };

    const reason = !state.objects.length
        ? m.plate_need_object()
        : !state.profileId
          ? m.plate_need_profile()
          : bad > 0
            ? m.plate_out_of_bounds({ count: bad })
            : overlapping > 0
              ? m.plate_overlapping({ count: overlapping })
              : null;
    const grams = file?.filaments.reduce((g, f) => g + (f.usedG ?? 0), 0) ?? 0;
    const estimate = file && cost.estimate(file);

    return (
        <Card className="rounded-3xl">
            <CardContent className="grid grid-cols-[minmax(0,1fr)] gap-3">
                <div className="grid min-w-0 gap-1.5 text-sm font-medium">
                    {m.plate_name()}
                    <Input
                        aria-label={m.plate_name()}
                        value={name}
                        placeholder={defaultName || m.plate_name()}
                        maxLength={80}
                        onChange={(e) => setName(e.target.value)}
                        className="rounded-full px-4"
                    />
                </div>
                <Button className="rounded-full" disabled={busy || reason !== null} onClick={() => void slice()}>
                    {busy ? <Loader2 className="animate-spin" /> : <Scissors />}
                    {busy && job ? STATE_LABEL[job.state]() : m.slice_start()}
                </Button>
                {reason && state.objects.length > 0 && <p className="text-xs text-muted-foreground">{reason}</p>}
                {job?.state === 'error' && (
                    <p className="rounded-2xl bg-destructive/10 px-3 py-2 text-xs text-destructive">
                        {m.slice_failed({ name: job.modelName })} {job.error}
                    </p>
                )}
                {file && (
                    <div className="grid gap-3 rounded-2xl bg-primary/10 p-4">
                        <p className="text-sm font-medium">
                            {m.plate_result({ name: file.filename.replace(/\.gcode$/i, '') })}
                        </p>
                        <dl className="grid grid-cols-3 gap-2 text-center text-xs">
                            <div>
                                <dt className="text-muted-foreground">{m.plate_result_time()}</dt>
                                <dd className="text-sm font-medium tabular-nums">
                                    {formatDuration(file.estPrintTimeSec, { units: 2 })}
                                </dd>
                            </div>
                            <div>
                                <dt className="text-muted-foreground">{m.plate_result_weight()}</dt>
                                <dd className="text-sm font-medium tabular-nums">{grams.toFixed(1)} g</dd>
                            </div>
                            <div>
                                <dt className="text-muted-foreground">{m.plate_result_cost()}</dt>
                                <dd className="text-sm font-medium tabular-nums">
                                    {estimate ? formatMoney(estimate.total, cost.currency) : '—'}
                                </dd>
                            </div>
                        </dl>
                        <div className="flex flex-wrap gap-2">
                            <Button
                                size="sm"
                                variant="secondary"
                                className="rounded-full"
                                onClick={() =>
                                    confirmationDialogStore.actions.openDialog({
                                        title: parseFilename(file.filename).name,
                                        props: { className: PREVIEW_DIALOG_CLASS },
                                        content: <GcodePreview printerId={printerId} file={file} />,
                                    })
                                }
                            >
                                <Eye /> {m.plate_preview()}
                            </Button>
                            <Button
                                size="sm"
                                className="rounded-full"
                                disabled={!fileActions.canPrint}
                                onClick={() => fileActions.requestPrint(file)}
                            >
                                <Play /> {m.common_print()}
                            </Button>
                            <Button
                                size="sm"
                                variant="secondary"
                                className="rounded-full"
                                onClick={() => fileActions.enqueue(file)}
                            >
                                <ListPlus /> {m.plate_enqueue()}
                            </Button>
                        </div>
                        <p className="text-xs text-muted-foreground">{m.plate_result_hint()}</p>
                    </div>
                )}
            </CardContent>
        </Card>
    );
}
