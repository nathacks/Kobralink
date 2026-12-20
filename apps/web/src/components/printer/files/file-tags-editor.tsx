import type { GcodeFileDto } from '@kobralink/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { X } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { DialogFooter } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { api } from '@/lib/api';
import { m } from '@/lib/i18n';
import { confirmationDialogStore } from '@/stores/confirmation-dialog';

export function normalizeTag(raw: string): string {
    return raw.trim().replace(/^#/, '').toLowerCase().slice(0, 32);
}

export function FileTagsEditor({ file, known }: { file: GcodeFileDto; known: string[] }) {
    const qc = useQueryClient();
    const close = confirmationDialogStore.actions.closeDialog;
    const [tags, setTags] = useState(file.tags);
    const [draft, setDraft] = useState('');
    const add = (raw: string) => {
        const tag = normalizeTag(raw);
        if (tag && !tags.includes(tag) && tags.length < 20) setTags([...tags, tag]);
        setDraft('');
    };
    const save = useMutation({
        mutationFn: () => api.files.setTags(file.id, draft.trim() ? [...tags, normalizeTag(draft)] : tags),
        onSuccess: () => {
            toast.success(m.files_tags_saved());
            void qc.invalidateQueries({ queryKey: ['printers'] });
            close();
        },
        onError: (e: Error) => toast.error(e.message),
    });
    const suggestions = known.filter((t) => !tags.includes(t) && t.startsWith(normalizeTag(draft)));
    return (
        <form
            noValidate
            className="grid gap-3 py-2"
            onSubmit={(e) => {
                e.preventDefault();
                save.mutate();
            }}
        >
            <p className="text-sm text-muted-foreground">{m.files_tags_hint()}</p>
            <div className="flex flex-wrap gap-1.5">
                {tags.map((t) => (
                    <button
                        key={t}
                        type="button"
                        aria-label={m.files_tag_remove({ tag: t })}
                        onClick={() => setTags(tags.filter((x) => x !== t))}
                        className="inline-flex items-center gap-1 rounded-full bg-primary/15 px-2.5 py-1 text-xs font-medium hover:bg-destructive/15"
                    >
                        #{t} <X className="size-3" />
                    </button>
                ))}
            </div>
            <Input
                aria-label={m.files_tags()}
                value={draft}
                placeholder={m.files_tags_placeholder()}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ',') {
                        e.preventDefault();
                        add(draft);
                    }
                }}
                className="rounded-full px-4"
            />
            {suggestions.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                    {suggestions.slice(0, 12).map((t) => (
                        <button
                            key={t}
                            type="button"
                            onClick={() => add(t)}
                            className="rounded-full bg-secondary px-2.5 py-1 text-xs hover:bg-accent"
                        >
                            #{t}
                        </button>
                    ))}
                </div>
            )}
            <DialogFooter className="gap-2">
                <Button type="button" variant="ghost" className="rounded-full" onClick={close}>
                    {m.common_cancel()}
                </Button>
                <Button type="submit" className="rounded-full px-5" disabled={save.isPending}>
                    {m.common_save()}
                </Button>
            </DialogFooter>
        </form>
    );
}
