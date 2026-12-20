import { AMS_MATERIALS, type AmsSlot, type LocalSpoolDto } from '@kobralink/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { toast } from 'sonner';
import { PageHeader } from '@/components/pages/page-header';
import { Card, CardContent } from '@/components/ui/card';
import { usePrinters } from '@/hooks/use-printers';
import { api, type PrinterWithLive } from '@/lib/api';
import { hexToRgb, rgbCss } from '@/lib/color';
import { m } from '@/lib/i18n';
import { spoolAssignmentsQuery, spoolsQuery } from '@/lib/queries';
import { cn } from '@/lib/utils';

export function slotName(slot: Pick<AmsSlot, 'boxId' | 'index'>): string {
    const unit = slot.boxId >= 0 ? m.ace_unit({ n: slot.boxId + 1 }) : m.ams_toolhead();
    return `${unit} · ${slot.index + 1}`;
}

export function SpoolScanPage({ spoolId }: { spoolId: string }) {
    const spools = useQuery(spoolsQuery(false));
    const spool = spools.data?.find((s) => s.id === spoolId);
    const printers = usePrinters();
    if (spools.isPending) return null;
    return (
        <div className="grid gap-4">
            <PageHeader title={m.spool_scan_title()} hint={m.spool_scan_hint()} />
            {!spool ? (
                <p className="text-sm text-muted-foreground">{m.spool_scan_not_found()}</p>
            ) : (
                <>
                    <div className="flex items-center gap-3 rounded-3xl bg-secondary p-4">
                        <span className="size-10 shrink-0 rounded-full" style={{ background: spool.colorHex }} />
                        <div className="min-w-0">
                            <div className="truncate font-medium">{spool.name}</div>
                            <div className="text-sm text-muted-foreground">
                                {[spool.vendor, spool.material, `${Math.round(spool.remainingG)} g`]
                                    .filter(Boolean)
                                    .join(' · ')}
                            </div>
                        </div>
                    </div>
                    {printers.map((p) => (
                        <PrinterSlots key={p.id} printer={p} spool={spool} />
                    ))}
                </>
            )}
        </div>
    );
}

function PrinterSlots({ printer, spool }: { printer: PrinterWithLive; spool: LocalSpoolDto }) {
    const qc = useQueryClient();
    const navigate = useNavigate();
    const assigned = useQuery(spoolAssignmentsQuery(printer.id));
    const slots = printer.live?.connected ? (printer.live.amsSlots ?? []) : [];
    const assign = useMutation({
        mutationFn: async (slot: AmsSlot) => {
            const material = AMS_MATERIALS.find((t) => t === spool.material.toUpperCase());
            await Promise.all([
                api.spools.assign(printer.id, { [String(slot.globalIndex)]: spool.id }),
                material
                    ? api.ams.setSlot(printer.id, {
                          index: slot.globalIndex,
                          type: material,
                          color: hexToRgb(spool.colorHex),
                      })
                    : Promise.resolve(),
            ]);
            return slot;
        },
        onSuccess: (slot) => {
            toast.success(m.spool_scan_assigned({ spool: spool.name, slot: slotName(slot), printer: printer.name }));
            void qc.invalidateQueries({ queryKey: ['printers'] });
            void navigate({ to: '/printers/$printerId', params: { printerId: printer.id } });
        },
        onError: (e: Error) => toast.error(e.message),
    });
    return (
        <Card className="rounded-3xl border-0 shadow-none">
            <CardContent className="space-y-3">
                <div className="font-medium">{printer.name}</div>
                {slots.length === 0 ? (
                    <p className="text-sm text-muted-foreground">{m.spool_scan_offline()}</p>
                ) : (
                    <div className="grid grid-cols-[repeat(auto-fill,minmax(7rem,1fr))] gap-2">
                        {slots.map((slot) => {
                            const here = assigned.data?.slotSpools[String(slot.globalIndex)] === spool.id;
                            return (
                                <button
                                    key={slot.globalIndex}
                                    type="button"
                                    disabled={assign.isPending}
                                    onClick={() => assign.mutate(slot)}
                                    className={cn(
                                        'flex items-center gap-2 rounded-2xl bg-secondary px-3 py-3 text-left text-sm hover:bg-accent disabled:opacity-60',
                                        here && 'ring-2 ring-primary',
                                    )}
                                >
                                    <span
                                        className="size-5 shrink-0 rounded-full ring-1 ring-border"
                                        style={{ background: rgbCss(slot.color) }}
                                    />
                                    <span className="min-w-0">
                                        <span className="block truncate font-medium">{slotName(slot)}</span>
                                        <span className="block truncate text-xs text-muted-foreground">
                                            {here ? m.spool_scan_here() : slot.type || '—'}
                                        </span>
                                    </span>
                                </button>
                            );
                        })}
                    </div>
                )}
            </CardContent>
        </Card>
    );
}
