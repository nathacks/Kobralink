import type { Printer } from '@kobralink/shared';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { m } from '@/lib/i18n';

export const ALL_PRINTERS = '__all';

export function PrinterSelect({
    printers,
    value,
    onChange,
    allowAll = false,
}: {
    printers: Printer[];
    value: string;
    onChange: (id: string) => void;
    allowAll?: boolean;
}) {
    return (
        <Select value={value} onValueChange={onChange}>
            <SelectTrigger className="w-56 rounded-full" aria-label={m.stats_all_printers()}>
                <SelectValue />
            </SelectTrigger>
            <SelectContent title={m.plate_printer()}>
                {allowAll && <SelectItem value={ALL_PRINTERS}>{m.stats_all_printers()}</SelectItem>}
                {printers.map((p) => (
                    <SelectItem key={p.id} value={p.id}>
                        {p.name}
                    </SelectItem>
                ))}
            </SelectContent>
        </Select>
    );
}
