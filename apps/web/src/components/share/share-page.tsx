import { useQuery } from '@tanstack/react-query';
import { Flame, Layers } from 'lucide-react';
import { useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { formatDate, formatDuration } from '@/lib/format';
import { m } from '@/lib/i18n';

const REFRESH_MS = 5000;

export function SharePage({ token }: { token: string }) {
    const view = useQuery({
        queryKey: ['share', token],
        queryFn: () => api.shares.view(token),
        refetchInterval: REFRESH_MS,
        retry: false,
    });
    const [frame, setFrame] = useState(0);
    useEffect(() => {
        const t = setInterval(() => setFrame((n) => n + 1), REFRESH_MS);
        return () => clearInterval(t);
    }, []);
    const v = view.data;
    if (view.isPending) return null;
    if (!v) {
        return (
            <main className="grid min-h-dvh place-items-center p-6 text-center text-muted-foreground">
                {m.share_page_expired()}
            </main>
        );
    }
    const printing = v.printState === 'printing' || v.printState === 'paused';
    const status = !v.connected
        ? m.share_page_offline()
        : v.printState === 'paused'
          ? m.share_page_paused()
          : printing
            ? m.share_page_remaining({ time: formatDuration(v.remainTimeSec) })
            : m.share_page_idle();
    return (
        <main className="mx-auto grid max-w-3xl gap-4 p-4 sm:p-6">
            <header className="flex items-center gap-3">
                <img src="/logo.svg" alt="" className="size-9 rounded-xl" />
                <div className="min-w-0">
                    <h1 className="truncate text-xl font-medium">{v.printerName}</h1>
                    <p className="text-xs text-muted-foreground">
                        {m.share_page_until({ date: formatDate(v.expiresAt) })}
                    </p>
                </div>
            </header>
            {v.hasCamera && v.connected && (
                <img
                    src={`${api.shares.snapshotUrl(token)}?t=${frame}`}
                    alt=""
                    className="aspect-video w-full rounded-3xl bg-secondary object-contain"
                />
            )}
            <section className="grid gap-3 rounded-3xl bg-secondary p-4">
                <div className="flex items-center gap-3">
                    {v.thumbnail && printing && (
                        <img
                            src={`data:image/png;base64,${v.thumbnail}`}
                            alt=""
                            className="size-14 shrink-0 rounded-xl bg-background/50 object-contain"
                        />
                    )}
                    <div className="min-w-0 flex-1">
                        {printing && <div className="truncate font-medium">{v.filename}</div>}
                        <div className="text-sm text-muted-foreground">{status}</div>
                    </div>
                    {printing && (
                        <div className="text-2xl font-semibold tabular-nums">{Math.round(v.progress * 100)} %</div>
                    )}
                </div>
                {printing && (
                    <div
                        role="progressbar"
                        aria-valuenow={Math.round(v.progress * 100)}
                        aria-valuemin={0}
                        aria-valuemax={100}
                        className="h-2 overflow-hidden rounded-full bg-background/60"
                    >
                        <div className="h-full rounded-full bg-primary" style={{ width: `${v.progress * 100}%` }} />
                    </div>
                )}
                <div className="flex flex-wrap gap-x-5 gap-y-1 text-sm text-muted-foreground">
                    {printing && v.totalLayers > 0 && (
                        <span className="inline-flex items-center gap-1.5">
                            <Layers className="size-4" />{' '}
                            {m.share_page_layer({ layer: v.currLayer, total: v.totalLayers })}
                        </span>
                    )}
                    <span className="inline-flex items-center gap-1.5">
                        <Flame className="size-4" /> {m.share_page_nozzle()} {Math.round(v.nozzleTemp)} /{' '}
                        {Math.round(v.nozzleTarget)} °C
                    </span>
                    <span>
                        {m.share_page_bed()} {Math.round(v.bedTemp)} / {Math.round(v.bedTarget)} °C
                    </span>
                </div>
            </section>
        </main>
    );
}
