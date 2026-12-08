import { buildVolumeFor, type CopyRect, type GcodeFileDto } from '@kobralink/shared';
import { lazy, Suspense, useMemo, useState } from 'react';
import { SceneOverlay } from '@/components/printer/files/gcode-preview';
import type { SceneMode } from '@/components/printer/files/gcode-scene';
import { useParsedGcode } from '@/hooks/use-parsed-gcode';
import { usePrinter } from '@/hooks/use-printers';
import { parsedWithCopies } from '@/lib/gcode-copies';
import { m } from '@/lib/i18n';
import { cn } from '@/lib/utils';

const GcodeScene = lazy(() => import('./gcode-scene').then((mod) => ({ default: mod.GcodeScene })));

export function PrintPreview3D({
    printerId,
    file,
    tint,
    className,
    copies,
}: {
    printerId: string;
    file: GcodeFileDto;
    tint?: string;
    className?: string;
    copies?: { bounds: CopyRect; offsets: { dx: number; dy: number }[] };
}) {
    const status = useParsedGcode(printerId, file);
    const parsed = status.kind === 'ready' ? status.data : null;
    const data = useMemo(
        () => (parsed && copies ? parsedWithCopies(parsed, copies.bounds, copies.offsets) : parsed),
        [parsed, copies],
    );
    const plate = usePrinter(printerId, (p) => buildVolumeFor(p?.modeId, p?.settings.profile.buildVolumeMm));
    const [mode, setMode] = useState<SceneMode>('solid');
    const [pan, setPan] = useState(false);
    const [resetSignal, setResetSignal] = useState(0);
    const thumbnail = file.thumbnail ? (
        <img src={`data:image/png;base64,${file.thumbnail}`} alt="" className="size-full object-contain p-6" />
    ) : null;

    return (
        <div className={cn('relative overflow-hidden rounded-2xl bg-secondary', className)}>
            {data ? (
                <>
                    <Suspense fallback={thumbnail}>
                        <GcodeScene
                            data={data}
                            shown={data.layers.length}
                            mode={mode}
                            pan={pan}
                            resetSignal={resetSignal}
                            tint={tint}
                            plate={plate}
                            plateStyle="none"
                        />
                    </Suspense>
                    <SceneOverlay
                        printerId={printerId}
                        plateMenu={false}
                        mode={mode}
                        pan={pan}
                        onToggleMode={() => setMode((v) => (v === 'solid' ? 'lines' : 'solid'))}
                        onTogglePan={() => setPan((v) => !v)}
                        onReset={() => setResetSignal((v) => v + 1)}
                    />
                </>
            ) : (
                <>
                    {thumbnail}
                    <span className="absolute inset-x-0 bottom-3 text-center text-xs text-muted-foreground">
                        {status.kind === 'loading'
                            ? m.preview_parsing({ pct: Math.round(status.progress * 100) })
                            : status.kind === 'error'
                              ? status.message
                              : null}
                    </span>
                </>
            )}
        </div>
    );
}
