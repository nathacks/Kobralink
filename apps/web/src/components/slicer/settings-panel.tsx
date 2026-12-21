import {
    SLICE_SETTING_GROUPS,
    SLICE_SETTINGS,
    type SliceSettingDef,
    type SliceSettingKey,
    type SliceSettingValue,
    type SliceSettingValues,
} from '@kobralink/shared';
import { ChevronDown, RotateCcw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { m } from '@/lib/i18n';
import { cn } from '@/lib/utils';

type Labels = Record<string, () => string>;

const SETTING_LABEL: Record<SliceSettingKey, () => string> = {
    layer_height: m.plate_setting_layer_height,
    initial_layer_print_height: m.plate_setting_initial_layer_print_height,
    seam_position: m.plate_setting_seam_position,
    ironing_type: m.plate_setting_ironing_type,
    wall_loops: m.plate_setting_wall_loops,
    top_shell_layers: m.plate_setting_top_shell_layers,
    bottom_shell_layers: m.plate_setting_bottom_shell_layers,
    sparse_infill_density: m.plate_setting_sparse_infill_density,
    sparse_infill_pattern: m.plate_setting_sparse_infill_pattern,
    enable_support: m.plate_setting_enable_support,
    support_type: m.plate_setting_support_type,
    support_threshold_angle: m.plate_setting_support_threshold_angle,
    support_on_build_plate_only: m.plate_setting_support_on_build_plate_only,
    brim_type: m.plate_setting_brim_type,
    brim_width: m.plate_setting_brim_width,
    skirt_loops: m.plate_setting_skirt_loops,
    raft_layers: m.plate_setting_raft_layers,
};

const GROUP_LABEL: Record<(typeof SLICE_SETTING_GROUPS)[number], () => string> = {
    quality: m.plate_group_quality,
    strength: m.plate_group_strength,
    support: m.plate_group_support,
    adhesion: m.plate_group_adhesion,
};

const OPTION_LABEL: Labels = {
    aligned: m.plate_option_aligned,
    nearest: m.plate_option_nearest,
    back: m.plate_option_back,
    random: m.plate_option_random,
    'no ironing': m.plate_option_no_ironing,
    top: m.plate_option_top,
    topmost: m.plate_option_topmost,
    solid: m.plate_option_solid,
    grid: m.plate_option_grid,
    gyroid: m.plate_option_gyroid,
    cubic: m.plate_option_cubic,
    adaptivecubic: m.plate_option_adaptivecubic,
    honeycomb: m.plate_option_honeycomb,
    '3dhoneycomb': m.plate_option_3dhoneycomb,
    triangles: m.plate_option_triangles,
    'tri-hexagon': m.plate_option_tri_hexagon,
    rectilinear: m.plate_option_rectilinear,
    alignedrectilinear: m.plate_option_alignedrectilinear,
    line: m.plate_option_line,
    concentric: m.plate_option_concentric,
    crosshatch: m.plate_option_crosshatch,
    lightning: m.plate_option_lightning,
    'normal(auto)': m.plate_option_normal_auto,
    'tree(auto)': m.plate_option_tree_auto,
    auto_brim: m.plate_option_auto_brim,
    outer_only: m.plate_option_outer_only,
    inner_only: m.plate_option_inner_only,
    outer_and_inner: m.plate_option_outer_and_inner,
    brim_ears: m.plate_option_brim_ears,
    no_brim: m.plate_option_no_brim,
};

export const settingLabel = (key: SliceSettingKey) => SETTING_LABEL[key]();
export const optionLabel = (value: string) => OPTION_LABEL[value]?.() ?? value;

function clamp(def: SliceSettingDef, raw: string): number | undefined {
    if (!('min' in def)) return undefined;
    const n = Number(raw.replace(',', '.'));
    if (!Number.isFinite(n)) return undefined;
    const bounded = Math.min(def.max, Math.max(def.min, n));
    return def.kind === 'number' ? Math.round(bounded * 1000) / 1000 : Math.round(bounded);
}

function Control({
    def,
    value,
    onChange,
}: {
    def: SliceSettingDef;
    value: SliceSettingValue | undefined;
    onChange: (v: SliceSettingValue) => void;
}) {
    const label = settingLabel(def.key);
    if (def.kind === 'bool') {
        return <Switch aria-label={label} checked={value === true} onCheckedChange={onChange} />;
    }
    if (def.kind === 'enum') {
        return (
            <Select value={typeof value === 'string' ? value : undefined} onValueChange={(v) => v && onChange(v)}>
                <SelectTrigger aria-label={label} className="w-40 max-w-[55%] shrink-0 rounded-full">
                    <SelectValue placeholder="—" />
                </SelectTrigger>
                <SelectContent title={label}>
                    {def.options.map((o) => (
                        <SelectItem key={o} value={o}>
                            {optionLabel(o)}
                        </SelectItem>
                    ))}
                </SelectContent>
            </Select>
        );
    }
    const unit = 'unit' in def ? def.unit : undefined;
    return (
        <div className="relative w-24">
            <Input
                key={String(value)}
                type="number"
                inputMode="decimal"
                aria-label={label}
                defaultValue={value === undefined ? '' : String(value)}
                min={def.min}
                max={def.max}
                step={def.kind === 'number' ? def.step : 1}
                onBlur={(e) => {
                    const n = clamp(def, e.target.value);
                    if (n !== undefined && n !== value) onChange(n);
                }}
                onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
                className={cn(
                    'rounded-full px-3 text-right tabular-nums [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none',
                    unit && 'pr-9',
                )}
            />
            {unit && (
                <span className="pointer-events-none absolute inset-y-0 right-3 flex w-5 items-center text-xs text-muted-foreground">
                    {unit}
                </span>
            )}
        </div>
    );
}

export function SettingsPanel({
    base,
    overrides,
    onChange,
    onReset,
}: {
    base: SliceSettingValues;
    overrides: SliceSettingValues;
    onChange: (key: SliceSettingKey, value: SliceSettingValue | undefined) => void;
    onReset: () => void;
}) {
    const changed = Object.keys(overrides).length;
    return (
        <div className="grid gap-2">
            {SLICE_SETTING_GROUPS.map((group) => (
                <details
                    key={group}
                    open={group === 'quality' || group === 'strength'}
                    className="group rounded-2xl bg-secondary/50"
                >
                    <summary className="flex cursor-pointer list-none items-center justify-between px-4 py-2.5 text-sm font-medium">
                        {GROUP_LABEL[group]()}
                        <ChevronDown className="size-4 text-muted-foreground transition-transform group-open:rotate-180" />
                    </summary>
                    <div className="grid gap-1 px-4 pb-3">
                        {SLICE_SETTINGS.filter((d) => d.group === group).map((def) => {
                            const modified = overrides[def.key] !== undefined;
                            return (
                                <div key={def.key} className="flex items-center justify-between gap-3 py-1">
                                    <span
                                        className={cn(
                                            'min-w-0 flex-1 text-sm',
                                            modified && 'font-medium text-primary-strong',
                                        )}
                                    >
                                        {settingLabel(def.key)}
                                    </span>
                                    <Control
                                        def={def}
                                        value={overrides[def.key] ?? base[def.key]}
                                        onChange={(v) => onChange(def.key, v === base[def.key] ? undefined : v)}
                                    />
                                </div>
                            );
                        })}
                    </div>
                </details>
            ))}
            {changed > 0 && (
                <Button variant="ghost" size="sm" className="justify-self-start rounded-full" onClick={onReset}>
                    <RotateCcw /> {m.plate_settings_reset({ count: changed })}
                </Button>
            )}
        </div>
    );
}
