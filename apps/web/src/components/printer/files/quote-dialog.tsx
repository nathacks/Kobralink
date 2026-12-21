import { computeQuote, type GcodeFileDto, type QuoteExtra, quoteNumber } from '@kobralink/shared';
import { useQuery } from '@tanstack/react-query';
import { Plus, Printer, Trash2, TriangleAlert } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useCostEstimate } from '@/hooks/use-cost-estimate';
import { parseFilename } from '@/lib/filename';
import { formatDuration, formatMoney, formatShortDate } from '@/lib/format';
import { intlLocale, m } from '@/lib/i18n';
import { appSettingsQuery } from '@/lib/queries';

const AREA =
    'min-h-16 w-full rounded-2xl border border-input bg-transparent px-4 py-2 text-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 dark:bg-input/30';

export function QuoteDialog({ printerId, file }: { printerId: string; file: GcodeFileDto }) {
    const settings = useQuery(appSettingsQuery).data;
    const cost = useCostEstimate(printerId);
    const [client, setClient] = useState('');
    const [quantity, setQuantity] = useState(1);
    const [margin, setMargin] = useState<number | null>(null);
    const [extras, setExtras] = useState<QuoteExtra[]>([]);
    const [notes, setNotes] = useState('');
    const [issuedAt] = useState(() => new Date());
    if (!settings) return null;

    const q = settings.quote;
    const estimate = cost.estimate(file);
    const name = parseFilename(file.filename).name;
    const grams = file.filaments.filter((f) => f.isUsed).reduce((g, f) => g + (f.usedG ?? 0), 0);
    const hours = file.estPrintTimeSec / 3600;
    const quote = computeQuote({
        label: m.quote_line_print({ name }),
        unitCost: { filament: estimate?.filament ?? 0, energy: estimate?.energy ?? 0 },
        hours,
        quantity,
        settings: q,
        marginPercent: margin ?? q.marginPercent,
        extras,
    });
    const money = (v: number) => formatMoney(v, cost.currency);
    const validUntil = new Date(issuedAt.getTime() + q.validityDays * 86_400_000);
    const lineLabel = (l: (typeof quote.lines)[number]) =>
        l.kind === 'setup' ? m.quote_line_setup() : l.kind === 'extra' ? l.label || m.quote_extra() : l.label;
    const setExtra = (i: number, patch: Partial<QuoteExtra>) =>
        setExtras(extras.map((e, j) => (j === i ? { ...e, ...patch } : e)));

    return (
        <div className="grid gap-4 py-2">
            <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_7rem_7rem]">
                <div className="grid gap-1 text-xs text-muted-foreground">
                    {m.quote_client()}
                    <Input
                        aria-label={m.quote_client()}
                        value={client}
                        maxLength={200}
                        placeholder={m.quote_client_placeholder()}
                        onChange={(e) => setClient(e.target.value)}
                        className="rounded-full px-4 text-sm text-foreground"
                    />
                </div>
                <div className="grid gap-1 text-xs text-muted-foreground">
                    {m.quote_quantity()}
                    <Input
                        aria-label={m.quote_quantity()}
                        type="number"
                        min={1}
                        max={10000}
                        value={quantity}
                        onChange={(e) => setQuantity(Math.min(10000, Math.max(1, e.target.valueAsNumber || 1)))}
                        className="rounded-full px-4 text-right text-sm text-foreground"
                    />
                </div>
                <div className="grid gap-1 text-xs text-muted-foreground">
                    {m.quote_margin()}
                    <Input
                        aria-label={m.quote_margin()}
                        type="number"
                        min={0}
                        max={1000}
                        value={margin ?? q.marginPercent}
                        onChange={(e) => setMargin(Math.min(1000, Math.max(0, e.target.valueAsNumber || 0)))}
                        className="rounded-full px-4 text-right text-sm text-foreground"
                    />
                </div>
            </div>
            <div className="grid gap-2">
                {extras.map((e, i) => (
                    <div key={e.id} className="flex gap-2">
                        <Input
                            aria-label={m.quote_extra()}
                            value={e.label}
                            maxLength={120}
                            placeholder={m.quote_extra_placeholder()}
                            onChange={(ev) => setExtra(i, { label: ev.target.value })}
                            className="min-w-0 flex-1 rounded-full px-4"
                        />
                        <Input
                            aria-label={m.quote_extra_amount()}
                            type="number"
                            step={0.5}
                            value={e.amount}
                            onChange={(ev) => setExtra(i, { amount: ev.target.valueAsNumber || 0 })}
                            className="w-28 rounded-full px-4 text-right"
                        />
                        <Button
                            size="icon"
                            variant="ghost"
                            className="rounded-full"
                            aria-label={m.quote_extra_remove()}
                            onClick={() => setExtras(extras.filter((_, j) => j !== i))}
                        >
                            <Trash2 />
                        </Button>
                    </div>
                ))}
                <Button
                    size="sm"
                    variant="secondary"
                    className="justify-self-start rounded-full"
                    onClick={() => setExtras([...extras, { id: crypto.randomUUID(), label: '', amount: 0 }])}
                >
                    <Plus /> {m.quote_extra_add()}
                </Button>
                <textarea
                    aria-label={m.quote_notes()}
                    placeholder={m.quote_notes()}
                    value={notes}
                    maxLength={1000}
                    onChange={(e) => setNotes(e.target.value)}
                    className={AREA}
                />
            </div>
            {!estimate && (
                <p className="flex items-start gap-2 rounded-2xl bg-amber-500/10 px-3 py-2 text-xs text-amber-600 dark:text-amber-400">
                    <TriangleAlert className="mt-0.5 size-3.5 shrink-0" />
                    {m.quote_no_cost()}
                </p>
            )}

            <article
                data-print-sheet
                className="grid gap-6 rounded-2xl bg-white p-8 text-sm text-neutral-900 shadow-sm print:rounded-none print:p-0 print:shadow-none"
            >
                <header className="flex flex-wrap items-start justify-between gap-4">
                    <div className="min-w-0">
                        <p className="text-lg font-semibold">{q.businessName || m.quote_business_missing()}</p>
                        <p className="whitespace-pre-line text-xs text-neutral-600">{q.businessDetails}</p>
                    </div>
                    <div className="text-right">
                        <p className="text-2xl font-semibold tracking-tight">{m.quote_title()}</p>
                        <p className="text-xs text-neutral-600">{m.quote_number({ number: quoteNumber(issuedAt) })}</p>
                        <p className="text-xs text-neutral-600">{m.quote_date({ date: formatShortDate(issuedAt) })}</p>
                        <p className="text-xs text-neutral-600">
                            {m.quote_valid_until({ date: formatShortDate(validUntil) })}
                        </p>
                    </div>
                </header>
                {client.trim() && (
                    <div>
                        <p className="text-xs uppercase tracking-wide text-neutral-500">{m.quote_for()}</p>
                        <p className="whitespace-pre-line">{client}</p>
                    </div>
                )}
                <table className="w-full border-collapse text-left">
                    <thead>
                        <tr className="border-b border-neutral-300 text-xs uppercase tracking-wide text-neutral-500">
                            <th className="py-2 font-medium">{m.quote_col_item()}</th>
                            <th className="py-2 text-right font-medium">{m.quote_col_qty()}</th>
                            <th className="py-2 text-right font-medium">{m.quote_col_unit()}</th>
                            <th className="py-2 text-right font-medium">{m.quote_col_amount()}</th>
                        </tr>
                    </thead>
                    <tbody>
                        {quote.lines.map((l) => (
                            <tr key={l.id} className="border-b border-neutral-200 align-top">
                                <td className="py-2 pr-4">
                                    {lineLabel(l)}
                                    {l.kind === 'print' && (
                                        <span className="block text-xs text-neutral-500">
                                            {m.quote_line_print_detail({
                                                weight: new Intl.NumberFormat(intlLocale(), {
                                                    maximumFractionDigits: 1,
                                                }).format(grams),
                                                duration: formatDuration(file.estPrintTimeSec, { units: 2 }),
                                            })}
                                        </span>
                                    )}
                                </td>
                                <td className="py-2 text-right tabular-nums">{l.quantity}</td>
                                <td className="py-2 text-right tabular-nums">{money(l.unitPrice)}</td>
                                <td className="py-2 text-right tabular-nums">{money(l.amount)}</td>
                            </tr>
                        ))}
                    </tbody>
                </table>
                <dl className="ml-auto grid w-64 max-w-full grid-cols-[1fr_auto] gap-x-6 gap-y-1 tabular-nums">
                    <dt className="text-neutral-600">{m.quote_subtotal()}</dt>
                    <dd className="text-right">{money(quote.subtotal)}</dd>
                    {q.vatPercent > 0 && (
                        <>
                            <dt className="text-neutral-600">{m.quote_vat({ rate: q.vatPercent })}</dt>
                            <dd className="text-right">{money(quote.vat)}</dd>
                        </>
                    )}
                    <dt className="border-t border-neutral-300 pt-1 font-semibold">
                        {q.vatPercent > 0 ? m.quote_total_vat() : m.quote_total()}
                    </dt>
                    <dd className="border-t border-neutral-300 pt-1 text-right font-semibold">{money(quote.total)}</dd>
                </dl>
                {notes.trim() && <p className="whitespace-pre-line text-neutral-700">{notes}</p>}
                {(q.footer || q.vatPercent === 0) && (
                    <footer className="whitespace-pre-line border-t border-neutral-200 pt-3 text-xs text-neutral-500">
                        {q.footer || m.quote_no_vat()}
                    </footer>
                )}
            </article>

            <div className="grid gap-1 rounded-2xl bg-secondary/50 px-4 py-3 text-xs text-muted-foreground">
                <p className="font-medium text-foreground">{m.quote_internal()}</p>
                <p className="tabular-nums">
                    {m.quote_internal_detail({
                        filament: money(quote.cost.filament),
                        energy: money(quote.cost.energy),
                        machine: money(quote.cost.machine),
                        margin: money(quote.cost.margin),
                    })}
                </p>
            </div>
            <div className="flex justify-end">
                <Button className="rounded-full px-5" onClick={() => window.print()}>
                    <Printer /> {m.quote_print()}
                </Button>
            </div>
        </div>
    );
}
