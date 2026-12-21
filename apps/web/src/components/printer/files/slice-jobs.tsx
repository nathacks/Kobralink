import type { SliceJobDto } from '@kobralink/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Loader2, TriangleAlert, X } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { toast } from 'sonner';
import { api } from '@/lib/api';
import { m } from '@/lib/i18n';
import { sliceJobsQuery } from '@/lib/queries';

export const STATE_LABEL: Record<SliceJobDto['state'], () => string> = {
    queued: m.slice_state_queued,
    converting: m.slice_state_converting,
    slicing: m.slice_state_slicing,
    saving: m.slice_state_saving,
    done: m.slice_state_done,
    error: m.slice_state_error,
};

export function SliceJobs({ printerId }: { printerId: string }) {
    const qc = useQueryClient();
    const jobs = useQuery(sliceJobsQuery(printerId));
    const seen = useRef<Set<string> | null>(null);

    useEffect(() => {
        if (!jobs.data) return;
        const done = jobs.data.filter((j) => j.state === 'done');
        if (seen.current) {
            const fresh = done.filter((j) => !seen.current?.has(j.id));
            if (fresh.length) {
                void qc.invalidateQueries({ queryKey: ['printers', printerId, 'files'] });
                for (const j of fresh) toast.success(m.slice_done_toast({ name: j.modelName }));
            }
        }
        seen.current = new Set(done.map((j) => j.id));
    }, [jobs.data, printerId, qc]);

    const dismiss = async (id: string) => {
        await api.slicer.dismiss(id).catch(() => undefined);
        void qc.invalidateQueries({ queryKey: ['slicer', 'jobs', printerId] });
    };

    const visible = (jobs.data ?? []).filter((j) => j.state !== 'done');
    if (!visible.length) return null;
    return (
        <ul className="mt-3 grid gap-2" aria-label={m.slice_jobs()}>
            {visible.map((j) =>
                j.state === 'error' ? (
                    <li
                        key={j.id}
                        className="flex items-start gap-2 rounded-2xl bg-destructive/10 px-4 py-2.5 text-xs text-destructive"
                    >
                        <TriangleAlert className="mt-0.5 size-4 shrink-0" />
                        <span className="min-w-0 flex-1 break-words">
                            <span className="font-medium">{m.slice_failed({ name: j.modelName })}</span> {j.error}
                        </span>
                        <button
                            type="button"
                            aria-label={m.common_close()}
                            onClick={() => void dismiss(j.id)}
                            className="rounded-full p-0.5 hover:bg-destructive/15"
                        >
                            <X className="size-3.5" />
                        </button>
                    </li>
                ) : (
                    <li
                        key={j.id}
                        className="flex items-center gap-2 rounded-2xl bg-primary/10 px-4 py-2.5 text-xs font-medium text-primary-strong"
                    >
                        <Loader2 className="size-4 shrink-0 animate-spin" />
                        <span className="min-w-0 flex-1 truncate">{j.modelName}</span>
                        <span className="shrink-0">{STATE_LABEL[j.state]()}</span>
                    </li>
                ),
            )}
        </ul>
    );
}
