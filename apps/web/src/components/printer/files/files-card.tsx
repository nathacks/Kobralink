import { SLICE_MODEL_EXTENSIONS } from '@kobralink/shared';
import { useQuery } from '@tanstack/react-query';
import { Loader2, Plus, Search } from 'lucide-react';
import { useRef, useState } from 'react';
import { GcodePreview, PREVIEW_DIALOG_CLASS } from '@/components/printer/files/gcode-preview';
import { ScrollAreaWithShadow } from '@/components/ui/scroll-area-with-shadow';
import { useCostEstimate } from '@/hooks/use-cost-estimate';
import { useFileActions } from '@/hooks/use-file-actions';
import { useFileDrop } from '@/hooks/use-file-drop';
import { useCanOperate } from '@/hooks/use-role';
import { parseFilename } from '@/lib/filename';
import { formatMoney } from '@/lib/format';
import { m } from '@/lib/i18n';
import { filesQuery, historyQuery } from '@/lib/queries';
import { cn } from '@/lib/utils';
import { confirmationDialogStore } from '@/stores/confirmation-dialog';
import { FileTagsEditor } from './file-tags-editor';
import { FileTile } from './file-tile';
import { HistoryList } from './history-list';
import { PrinterFilesGrid } from './printer-files-grid';
import { QuoteDialog } from './quote-dialog';
import { SliceJobs } from './slice-jobs';
import { TabButton } from './tab-button';
import { TimelapseList } from './timelapse-list';
import { DropOverlay, UploadEmptyState } from './upload-empty-state';

type Tab = 'files' | 'web' | 'printer' | 'history' | 'timelapses';

const TABS: { id: Tab; label: () => string }[] = [
    { id: 'files', label: m.files_tab_all },
    { id: 'web', label: m.files_tab_web },
    { id: 'printer', label: m.files_tab_printer },
    { id: 'history', label: m.files_tab_history },
    { id: 'timelapses', label: m.files_tab_timelapses },
];

export function matchesSearch(file: { filename: string; tags: string[] }, search: string): boolean {
    const q = search.trim().toLowerCase().replace(/^#/, '');
    return !q || file.filename.toLowerCase().includes(q) || file.tags.some((t) => t.includes(q));
}

export function FilesCard({ printerId, className }: { printerId: string; className?: string }) {
    const files = useQuery(filesQuery(printerId));
    const jobs = useQuery(historyQuery(printerId));

    const inputRef = useRef<HTMLInputElement>(null);
    const sectionRef = useRef<HTMLElement>(null);

    const [tab, setTab] = useState<Tab>('files');
    const [search, setSearch] = useState('');
    const [tagFilter, setTagFilter] = useState<string[]>([]);

    const openDialog = confirmationDialogStore.actions.openDialog;

    const actions = useFileActions(printerId);
    const canOperate = useCanOperate();
    const cost = useCostEstimate(printerId);
    const estimatedCost = (f: Parameters<typeof cost.estimate>[0]) => {
        const e = cost.estimate(f);
        return e ? formatMoney(e.total, cost.currency) : null;
    };
    const dragging = useFileDrop(sectionRef, tab === 'files' || tab === 'web', actions.uploadMany);

    const pick = () => inputRef.current?.click();
    const searchable = tab === 'files' || tab === 'web' || tab === 'printer';
    const allTags = [...new Set((files.data ?? []).flatMap((f) => f.tags))].sort();
    const activeTags = tagFilter.filter((t) => allTags.includes(t));
    const list = (files.data ?? [])
        .filter((f) => (tab === 'web' ? f.webUnverified : true))
        .filter((f) => matchesSearch(f, search))
        .filter((f) => activeTags.every((t) => f.tags.includes(t)));
    const webCount = files.data?.filter((f) => f.webUnverified).length ?? 0;

    const renderContent = () => {
        if (tab === 'history') return <HistoryList printerId={printerId} jobs={jobs.data ?? []} />;
        if (tab === 'timelapses') return <TimelapseList printerId={printerId} />;
        if (tab === 'printer') {
            return (
                <PrinterFilesGrid
                    printerId={printerId}
                    connected={actions.connected}
                    canPrint={actions.canPrint}
                    search={search}
                />
            );
        }
        if (search.trim() !== '' && list.length === 0) {
            return (
                <div className="flex flex-col items-center justify-center py-8 text-center text-sm text-muted-foreground">
                    <Search className="mb-2 size-8 text-muted-foreground/50" />
                    <p>{m.files_empty_search()}</p>
                </div>
            );
        }
        if (tab === 'web' && webCount === 0) {
            return (
                <UploadEmptyState
                    title={m.files_web_empty_title()}
                    hint={m.files_web_empty_hint()}
                    uploading={actions.isUploading}
                    onPick={pick}
                />
            );
        }
        if ((files.data?.length ?? 0) === 0) {
            return (
                <UploadEmptyState
                    title={m.files_empty()}
                    hint={m.files_upload_drop_zone()}
                    uploading={actions.isUploading}
                    onPick={pick}
                />
            );
        }
        return (
            <div className="grid grid-cols-[repeat(auto-fill,minmax(12.5rem,1fr))] gap-3">
                {list.map((f, i) => (
                    <FileTile
                        key={f.id}
                        file={f}
                        printerId={printerId}
                        highlight={i === 0 && f.lastJob?.status === 'printing'}
                        estimatedCost={estimatedCost(f)}
                        canPrint={actions.canPrint}
                        onPrint={() => actions.requestPrint(f)}
                        onQueue={() => actions.enqueue(f)}
                        onPreview={() =>
                            openDialog({
                                title: parseFilename(f.filename).name,
                                props: { className: PREVIEW_DIALOG_CLASS },
                                content: <GcodePreview printerId={printerId} file={f} />,
                            })
                        }
                        onDelete={() => actions.requestDelete(f)}
                        onQuote={() =>
                            openDialog({
                                title: m.quote_dialog_title({ name: parseFilename(f.filename).name }),
                                props: { className: 'max-h-[96svh] overflow-y-auto sm:max-w-3xl' },
                                content: <QuoteDialog printerId={printerId} file={f} />,
                            })
                        }
                        onTags={
                            canOperate
                                ? () =>
                                      openDialog({
                                          title: `${m.files_tags()} · ${parseFilename(f.filename).name}`,
                                          content: <FileTagsEditor file={f} known={allTags} />,
                                      })
                                : undefined
                        }
                    />
                ))}
                <button
                    type="button"
                    onClick={pick}
                    disabled={actions.isUploading}
                    className="flex min-h-64 flex-col items-center justify-center gap-2 rounded-3xl border-2 border-dashed border-primary/40 text-sm text-muted-foreground transition-colors hover:border-primary hover:text-foreground disabled:opacity-50"
                >
                    <Plus className="size-6" />
                    {actions.isUploading
                        ? m.files_uploading()
                        : actions.canSlice
                          ? m.files_add_gcode_or_model()
                          : m.files_add_gcode()}
                </button>
            </div>
        );
    };

    return (
        <section
            ref={sectionRef}
            className={cn(
                'relative flex min-w-0 flex-col overflow-hidden rounded-3xl bg-card py-5 text-card-foreground sm:py-6',
                className,
            )}
        >
            {dragging && <DropOverlay />}
            <div className={'mx-6'}>
                <div className="flex flex-wrap items-center justify-between gap-3">
                    <h2 className="text-lg font-medium leading-tight">{m.files_title()}</h2>
                    <span className="text-sm text-muted-foreground">
                        {files.data ? m.files_stored({ count: files.data.length }) : ''}
                    </span>
                </div>
                <div className="scrollbar-none -mx-6 mt-4 overflow-x-auto px-6">
                    <div className="flex w-fit gap-1 rounded-full bg-secondary p-1">
                        {TABS.map((t) => (
                            <TabButton key={t.id} active={tab === t.id} onClick={() => setTab(t.id)}>
                                {t.label()}
                                {t.id === 'web' && webCount ? ` · ${webCount}` : ''}
                            </TabButton>
                        ))}
                    </div>
                </div>
                {searchable && (
                    <label className="mt-3 flex items-center gap-2 rounded-full bg-secondary px-4 py-2 text-sm">
                        <Search className="size-4 text-muted-foreground" />
                        <input
                            value={search}
                            onChange={(e) => setSearch(e.target.value)}
                            placeholder={m.files_search()}
                            className="w-full bg-transparent outline-none placeholder:text-muted-foreground"
                        />
                    </label>
                )}
                {(tab === 'files' || tab === 'web') && allTags.length > 0 && (
                    <fieldset className="mt-2 flex flex-wrap gap-1.5">
                        <legend className="sr-only">{m.files_tags_filter()}</legend>
                        {allTags.map((t) => {
                            const on = activeTags.includes(t);
                            return (
                                <button
                                    key={t}
                                    type="button"
                                    aria-pressed={on}
                                    onClick={() =>
                                        setTagFilter(on ? activeTags.filter((x) => x !== t) : [...activeTags, t])
                                    }
                                    className={cn(
                                        'rounded-full px-2.5 py-1 text-xs',
                                        on ? 'bg-primary text-primary-foreground' : 'bg-secondary hover:bg-accent',
                                    )}
                                >
                                    #{t}
                                </button>
                            );
                        })}
                    </fieldset>
                )}
                {actions.isUploading && (
                    <div className="mt-3 flex items-center gap-2 rounded-2xl bg-primary/10 px-4 py-2.5 text-xs font-medium text-primary-strong">
                        <Loader2 className="size-4 animate-spin" />
                        <span>
                            {actions.uploadingCount > 1
                                ? m.files_uploading_count({ count: actions.uploadingCount })
                                : m.files_uploading()}
                        </span>
                    </div>
                )}
                <SliceJobs printerId={printerId} />
            </div>
            <input
                ref={inputRef}
                type="file"
                accept={
                    actions.canSlice ? ['.gcode', '.bgcode', ...SLICE_MODEL_EXTENSIONS].join(',') : '.gcode,.bgcode'
                }
                multiple
                className="hidden"
                onChange={(e) => {
                    void actions.uploadMany(e.target.files);
                    e.target.value = '';
                }}
            />
            <ScrollAreaWithShadow bottomShadow viewportClassName="max-h-[44rem] pt-5">
                <div className={'px-6'}>{renderContent()}</div>
            </ScrollAreaWithShadow>
        </section>
    );
}
