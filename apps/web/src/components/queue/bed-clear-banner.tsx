import type { BedClearInput, FailureReason } from '@kobralink/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Check, ThumbsDown } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { ReasonAndNote } from '@/components/printer/files/failure-dialog';
import { Button } from '@/components/ui/button';
import { DialogFooter } from '@/components/ui/dialog';
import { api } from '@/lib/api';
import { m } from '@/lib/i18n';
import { confirmationDialogStore } from '@/stores/confirmation-dialog';
import { secondsLeft } from './auto-start-countdown';

function RejectForm({ onReject }: { onReject: (detail: Omit<BedClearInput, 'outcome'>) => void }) {
    const close = confirmationDialogStore.actions.closeDialog;
    const [reason, setReason] = useState<FailureReason | ''>('');
    const [note, setNote] = useState('');
    return (
        <form
            noValidate
            onSubmit={(e) => {
                e.preventDefault();
                onReject({ failureReason: reason, note: note.trim() });
                close();
            }}
        >
            <div className="grid gap-4 py-2">
                <ReasonAndNote reason={reason} onReason={setReason} note={note} onNote={setNote} />
            </div>
            <DialogFooter className="gap-2">
                <Button type="button" variant="ghost" className="rounded-full" onClick={close}>
                    {m.common_cancel()}
                </Button>
                <Button type="submit" variant="destructive" className="rounded-full px-5">
                    <ThumbsDown className="size-3.5" /> {m.queue_bed_bad()}
                </Button>
            </DialogFooter>
        </form>
    );
}

export function BedClearBanner({ printerId, name }: { printerId: string; name?: string }) {
    const qc = useQueryClient();
    const confirm = useMutation({
        mutationFn: ({ outcome, ...detail }: BedClearInput) => api.queue.bedClear(printerId, outcome, detail),
        onSuccess: ({ started, startsAt }) => {
            if (started) toast.success(m.files_print_started({ name: started.filename }));
            else if (startsAt) toast.info(m.queue_starts_in({ seconds: secondsLeft(startsAt) }));
            void qc.invalidateQueries({ queryKey: ['printers', printerId] });
            void qc.invalidateQueries({ queryKey: ['printers'], exact: true });
            void qc.invalidateQueries({ queryKey: ['queue'] });
            void qc.invalidateQueries({ queryKey: ['history'] });
        },
    });
    return (
        <div role="status" className="flex flex-wrap items-center gap-3 rounded-2xl bg-chart-2/15 px-4 py-3 text-sm">
            <div className="min-w-0 flex-1">
                <div className="font-medium">{name ? `${name} · ${m.queue_bed_waiting()}` : m.queue_bed_waiting()}</div>
                <div className="text-xs text-muted-foreground">{m.queue_bed_waiting_hint()}</div>
            </div>
            <div className="flex flex-wrap gap-2">
                <Button
                    size="sm"
                    variant="secondary"
                    className="rounded-full"
                    title={m.queue_bed_bad_hint()}
                    disabled={confirm.isPending}
                    onClick={() =>
                        confirmationDialogStore.actions.openDialog({
                            title: m.queue_bed_bad(),
                            description: m.queue_bed_bad_hint(),
                            content: (
                                <RejectForm onReject={(detail) => confirm.mutate({ outcome: 'bad', ...detail })} />
                            ),
                        })
                    }
                >
                    <ThumbsDown className="size-3.5" /> {m.queue_bed_bad()}
                </Button>
                <Button
                    size="sm"
                    className="rounded-full"
                    disabled={confirm.isPending}
                    onClick={() => confirm.mutate({ outcome: 'good' })}
                >
                    <Check className="size-3.5" /> {m.queue_bed_good()}
                </Button>
            </div>
        </div>
    );
}
