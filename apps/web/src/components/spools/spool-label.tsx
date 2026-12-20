import type { LocalSpoolDto } from '@kobralink/shared';
import { useQuery } from '@tanstack/react-query';
import { Printer } from 'lucide-react';
import { renderSVG } from 'uqr';
import { Button } from '@/components/ui/button';
import { DialogFooter } from '@/components/ui/dialog';
import { m } from '@/lib/i18n';
import { appSettingsQuery } from '@/lib/queries';

export function spoolScanUrl(base: string, spoolId: string): string {
    return `${base.replace(/\/+$/, '')}/spools/${encodeURIComponent(spoolId)}`;
}

export function isLocalUrl(url: string): boolean {
    return /^https?:\/\/(localhost|127\.|\[::1\])/i.test(url);
}

export function SpoolLabel({ spool }: { spool: LocalSpoolDto }) {
    const settings = useQuery(appSettingsQuery);
    const url = spoolScanUrl(settings.data?.publicUrl || window.location.origin, spool.id);
    return (
        <div className="grid gap-4 py-2">
            <p className="text-sm text-muted-foreground">{m.spools_label_hint()}</p>
            <div
                data-print-label
                className="mx-auto flex w-[64mm] items-center gap-[3mm] rounded-lg bg-white p-[2mm] text-black"
            >
                <img
                    alt={url}
                    src={`data:image/svg+xml;utf8,${encodeURIComponent(renderSVG(url, { border: 1 }))}`}
                    className="size-[24mm] shrink-0"
                />
                <div className="min-w-0 space-y-[1mm] text-[3mm] leading-tight">
                    <div className="truncate text-[3.6mm] font-semibold">{spool.name}</div>
                    {spool.vendor && <div className="truncate">{spool.vendor}</div>}
                    <div className="flex items-center gap-[1.5mm]">
                        <span
                            className="size-[3.5mm] shrink-0 rounded-full border border-black/30 [print-color-adjust:exact]"
                            style={{ background: spool.colorHex }}
                        />
                        <span>
                            {spool.material} · {Math.round(spool.initialWeightG)} g
                        </span>
                    </div>
                </div>
            </div>
            {isLocalUrl(url) && (
                <p role="alert" className="rounded-2xl bg-destructive/10 px-4 py-2 text-sm text-destructive">
                    {m.spools_label_localhost({ url })}
                </p>
            )}
            <DialogFooter>
                <Button type="button" className="rounded-full px-5" onClick={() => window.print()}>
                    <Printer /> {m.spools_label_print()}
                </Button>
            </DialogFooter>
        </div>
    );
}
