import {
    fromOrcaValue,
    SLICE_SETTINGS,
    type SliceOverrides,
    type SliceSettingValues,
    toOrcaValue,
} from '@kobralink/shared';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';

export const CONFIG_ENTRY = 'Metadata/project_settings.config';
const MODEL_ENTRY = '3D/3dmodel.model';
const OBJECTS_ENTRY = 'Metadata/model_settings.config';
const MAX_CONFIG_BYTES = 8 * 1024 * 1024;
const MAX_UNZIPPED_BYTES = 1024 * 1024 * 1024;

export type SliceConfig = Record<string, unknown>;

export class ProjectTooLargeError extends Error {}

export function readProjectConfig(data: Uint8Array): SliceConfig | null {
    let files: Record<string, Uint8Array>;
    try {
        files = unzipSync(data, { filter: (f) => f.name === CONFIG_ENTRY && f.originalSize <= MAX_CONFIG_BYTES });
    } catch {
        return null;
    }
    const raw = files[CONFIG_ENTRY];
    if (!raw) return null;
    try {
        const parsed = JSON.parse(strFromU8(raw)) as unknown;
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
        const config = parsed as SliceConfig;
        return typeof config.printer_settings_id === 'string' || typeof config.layer_height === 'string'
            ? config
            : null;
    } catch {
        return null;
    }
}

export function readPlateImages(data: Uint8Array): Map<number, Uint8Array> {
    const out = new Map<number, Uint8Array>();
    try {
        const files = unzipSync(data, {
            filter: (f) => /^Metadata\/plate_\d+\.png$/.test(f.name) && f.originalSize <= MAX_CONFIG_BYTES,
        });
        for (const [name, bytes] of Object.entries(files)) {
            out.set(Number(name.match(/(\d+)\.png$/)?.[1]), bytes);
        }
    } catch {}
    return out;
}

export class PlacementError extends Error {}

export interface PlateItem {
    x: number;
    y: number;
    name?: string;
}

export function writeProjectConfig(data: Uint8Array, config: SliceConfig, places?: PlateItem[]): Uint8Array {
    let total = 0;
    const files = unzipSync(data, {
        filter: (f) => {
            total += f.originalSize;
            if (total > MAX_UNZIPPED_BYTES) throw new ProjectTooLargeError();
            return f.name !== CONFIG_ENTRY;
        },
    });
    files[CONFIG_ENTRY] = strToU8(JSON.stringify(config));
    if (places) {
        const placed = placeItems(
            strFromU8(files[MODEL_ENTRY] ?? new Uint8Array()),
            strFromU8(files[OBJECTS_ENTRY] ?? new Uint8Array()),
            places,
        );
        files[MODEL_ENTRY] = strToU8(placed.model);
        files[OBJECTS_ENTRY] = strToU8(placed.objects);
    }
    return zipSync(files, { level: 0 });
}

const xmlEscape = (s: string) =>
    s.replace(/[<>&"']/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' })[c] ?? c);

export function placeItems(model: string, objects: string, places: PlateItem[]): { model: string; objects: string } {
    const indexOf = new Map<string, number>();
    for (const m of objects.matchAll(/<object id="(\d+)"[^>]*>\s*<metadata key="name" value="part_(\d+)\.stl"\/>/g)) {
        indexOf.set(m[1], Number(m[2]) - 1);
    }
    const seen = new Set<number>();
    const placedModel = model.replace(/<item\b[^>]*?\/?>/g, (item) => {
        const index = indexOf.get(item.match(/objectid="(\d+)"/)?.[1] ?? '');
        const place = index === undefined ? undefined : places[index];
        if (!place || index === undefined) return item;
        seen.add(index);
        const transform = `transform="1 0 0 0 1 0 0 0 1 ${place.x} ${place.y} 0"`;
        return /transform="[^"]*"/.test(item)
            ? item.replace(/transform="[^"]*"/, transform)
            : item.replace(/^<item\b/, `<item ${transform}`);
    });
    if (seen.size !== places.length) throw new PlacementError(`placed ${seen.size} of ${places.length} objects`);
    const renamed = objects.replace(/(<metadata key="name" value=")part_(\d+)\.stl(")/g, (all, pre, n, post) => {
        const name = places[Number(n) - 1]?.name;
        return name ? `${pre}${xmlEscape(name)}${post}` : all;
    });
    return { model: placedModel, objects: renamed };
}

const str = (v: unknown) => (Array.isArray(v) ? String(v[0] ?? '') : typeof v === 'string' ? v : '');

export function sanitizeConfig(config: SliceConfig): SliceConfig {
    return { ...config, post_process: [] };
}

export function applyOverrides(config: SliceConfig, o: SliceOverrides, settings: SliceSettingValues = {}): SliceConfig {
    const next = sanitizeConfig(config);
    const changed: string[] = [];
    const put = (key: string, value: string) => {
        next[key] = value;
        changed.push(key);
    };
    if (o.supports !== undefined) put('enable_support', o.supports ? '1' : '0');
    if (o.infill !== undefined) put('sparse_infill_density', `${o.infill}%`);
    if (o.brim !== undefined) {
        const current = str(config.brim_type);
        put('brim_type', o.brim ? (current && current !== 'no_brim' ? current : 'outer_only') : 'no_brim');
    }
    for (const def of SLICE_SETTINGS) {
        const value = settings[def.key];
        if (value !== undefined) put(def.key, toOrcaValue(def, value));
    }
    const diff = next.different_settings_to_system;
    if (changed.length && Array.isArray(diff)) {
        const process = String(diff[0] ?? '')
            .split(';')
            .filter(Boolean);
        next.different_settings_to_system = [[...new Set([...process, ...changed])].join(';'), ...diff.slice(1)];
    }
    return next;
}

export function profileSummary(config: SliceConfig) {
    const filaments = config.filament_settings_id;
    return {
        printerModel: str(config.printer_model),
        printerPreset: str(config.printer_settings_id),
        processPreset: str(config.print_settings_id),
        filamentPresets: Array.isArray(filaments) ? filaments.map(String) : filaments ? [String(filaments)] : [],
        layerHeight: Number.parseFloat(str(config.layer_height)) || 0,
        infill: Number.parseFloat(str(config.sparse_infill_density)) || 0,
        supports: str(config.enable_support) === '1' || str(config.enable_support) === 'true',
        brim: !!str(config.brim_type) && str(config.brim_type) !== 'no_brim',
        settings: profileSettings(config),
    };
}

export interface OrcaRange {
    key: string;
    min: number;
    max: number;
}

export function rangeErrors(output: string): OrcaRange[] {
    return [...output.matchAll(/^\s*([a-z0-9_]+): \S+ not in range \[(-?[\d.]+), (-?[\d.]+)\]/gm)].map((m) => ({
        key: m[1],
        min: Number(m[2]),
        max: Number(m[3]),
    }));
}

export function clampRanges(config: SliceConfig, ranges: OrcaRange[]): SliceConfig {
    const next = { ...config };
    for (const { key, min, max } of ranges) {
        const fit = (v: unknown) => {
            const n = Number.parseFloat(String(v));
            return Number.isFinite(n) ? String(Math.min(max, Math.max(min, n))) : String(min);
        };
        const value = next[key];
        next[key] = Array.isArray(value) ? value.map(fit) : fit(value);
    }
    const diff = next.different_settings_to_system;
    if (Array.isArray(diff)) {
        next.different_settings_to_system = diff.map((slot) =>
            [...new Set([...String(slot).split(';').filter(Boolean), ...ranges.map((r) => r.key)])].join(';'),
        );
    }
    return next;
}

export function profileSettings(config: SliceConfig): SliceSettingValues {
    const out: SliceSettingValues = {};
    for (const def of SLICE_SETTINGS) {
        const value = fromOrcaValue(def, config[def.key]);
        if (value !== undefined) out[def.key] = value;
    }
    return out;
}

export function pngSize(png: Uint8Array): { width: number; height: number } | null {
    if (png.length < 24 || png[0] !== 0x89 || png[1] !== 0x50) return null;
    const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
    return { width: view.getUint32(16), height: view.getUint32(20) };
}

export function withThumbnail(gcode: Buffer, png: Uint8Array | undefined): Buffer {
    const size = png && pngSize(png);
    if (!png || !size || gcode.includes('; thumbnail begin')) return gcode;
    const b64 = Buffer.from(png).toString('base64');
    const lines = b64.match(/.{1,78}/g) ?? [];
    const block = [
        '; THUMBNAIL_BLOCK_START',
        `; thumbnail begin ${size.width}x${size.height} ${b64.length}`,
        ...lines.map((l) => `; ${l}`),
        '; thumbnail end',
        '; THUMBNAIL_BLOCK_END',
        '',
    ].join('\n');
    const marker = '; HEADER_BLOCK_END\n';
    const at = gcode.indexOf(marker);
    if (at < 0) return Buffer.concat([Buffer.from(block), gcode]);
    const cut = at + marker.length;
    return Buffer.concat([gcode.subarray(0, cut), Buffer.from(`\n${block}`), gcode.subarray(cut)]);
}
