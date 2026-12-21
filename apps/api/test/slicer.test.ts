import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { extractThumbnail } from '@kobralink/kobra-protocol';
import { modelProfileMismatch, slicePlateSchema, sliceSettingsSchema } from '@kobralink/shared';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import type { GcodeService } from '../src/gcode/gcode.service';
import { installI18n } from '../src/i18n/locale';
import type { PrismaService } from '../src/prisma/prisma.service';
import { orcaCandidates, orcaError, parseOrcaVersion, resolveOrca, sliceArgs } from '../src/slicer/orca';
import { managedBinary, OrcaInstaller, pickAsset } from '../src/slicer/orca-install';
import {
    applyOverrides,
    CONFIG_ENTRY,
    clampRanges,
    PlacementError,
    placeItems,
    profileSettings,
    profileSummary,
    rangeErrors,
    readProjectConfig,
    withThumbnail,
    writeProjectConfig,
} from '../src/slicer/project';
import { displayName, SlicerService } from '../src/slicer/slicer.service';

installI18n();

const CONFIG = {
    printer_model: 'Anycubic Kobra X',
    printer_settings_id: 'Anycubic Kobra X 0.4 nozzle',
    print_settings_id: '0.20mm Standard @Anycubic Kobra X',
    filament_settings_id: ['Anycubic PLA @Anycubic Kobra X'],
    layer_height: '0.2',
    sparse_infill_density: '15%',
    enable_support: '0',
    brim_type: 'auto_brim',
    post_process: ['/bin/evil'],
};
const PNG = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAIAAAADCAYAAAC56t6BAAAAEUlEQVR4nGNgYGD4z8DAwMAAAA0ABRC0WFUAAAAASUVORK5CYII=',
    'base64',
);

function project(config: object | null, extra: Record<string, Uint8Array> = {}) {
    const files: Record<string, Uint8Array> = { '3D/3dmodel.model': strToU8('<model/>'), ...extra };
    if (config) files[CONFIG_ENTRY] = strToU8(JSON.stringify(config));
    return Buffer.from(zipSync(files));
}

describe('OrcaSlicer binary', () => {
    it('prefers KOBRALINK_ORCASLICER, then known install paths, then PATH', () => {
        expect(orcaCandidates('darwin', { KOBRALINK_ORCASLICER: '/x/orca' })).toEqual(['/x/orca']);
        const mac = orcaCandidates('darwin', { PATH: '/usr/bin' });
        expect(mac[0]).toBe('/Applications/OrcaSlicer.app/Contents/MacOS/OrcaSlicer');
        expect(mac).toContain('/usr/bin/orca-slicer');
        const win = orcaCandidates('win32', { ProgramFiles: 'C:\\Program Files' });
        expect(win[0]).toBe('C:\\Program Files\\OrcaSlicer\\orca-slicer.exe');
        expect(resolveOrca(['/nope', process.execPath])).toBe(process.execPath);
        expect(resolveOrca(['/nope'])).toBeNull();
    });

    it('reads the version and the error line', () => {
        expect(parseOrcaVersion('OrcaSlicer-2.5.2:\nUsage: orca-slicer')).toBe('2.5.2');
        expect(
            orcaError(
                'warning: x.json: value "enabled" is not valid\nAdd "G92 E0" to layer_gcode.\nrun found error, exit\n',
                205,
            ),
        ).toBe('Add "G92 E0" to layer_gcode.');
        expect(orcaError("operator():file m.json's from unsupportedrun found error, exit", 1)).toBe(
            "file m.json's from unsupported",
        );
        expect(orcaError('', 134)).toBe('exit code 134');
    });

    it('builds the argument lists', () => {
        expect(sliceArgs.slice('/d', '/o', '/p.3mf', true)).toEqual([
            '--datadir',
            '/d',
            '--arrange',
            '1',
            '--slice',
            '0',
            '--outputdir',
            '/o',
            '/p.3mf',
        ]);
        expect(sliceArgs.slice('/d', '/o', '/p.3mf', false)).not.toContain('--arrange');
        expect(sliceArgs.toProject('/d', '/o', 'bare.3mf', ['/m.stl', '/n.stl'])).toEqual([
            '--datadir',
            '/d',
            '--outputdir',
            '/o',
            '--export-3mf',
            'bare.3mf',
            '/m.stl',
            '/n.stl',
        ]);
    });
});

describe('3MF settings', () => {
    it('reads, rewrites and summarises the project settings', () => {
        expect(readProjectConfig(project(null))).toBeNull();
        expect(readProjectConfig(Buffer.from('not a zip'))).toBeNull();
        expect(readProjectConfig(project({ hello: 1 }))).toBeNull();
        expect(readProjectConfig(project(CONFIG))).toEqual(CONFIG);
        const next = writeProjectConfig(project({ layer_height: '0.1' }), { layer_height: '0.3' });
        const files = unzipSync(next);
        expect(strFromU8(files['3D/3dmodel.model'])).toBe('<model/>');
        expect(JSON.parse(strFromU8(files[CONFIG_ENTRY]))).toEqual({ layer_height: '0.3' });
        expect(profileSummary(CONFIG)).toMatchObject({
            printerModel: 'Anycubic Kobra X',
            printerPreset: 'Anycubic Kobra X 0.4 nozzle',
            processPreset: '0.20mm Standard @Anycubic Kobra X',
            filamentPresets: ['Anycubic PLA @Anycubic Kobra X'],
            layerHeight: 0.2,
            infill: 15,
            supports: false,
            brim: true,
            settings: { layer_height: 0.2, sparse_infill_density: 15, enable_support: false, brim_type: 'auto_brim' },
        });
    });

    it('applies overrides and always drops post-processing scripts', () => {
        expect(applyOverrides(CONFIG, {}).post_process).toEqual([]);
        const on = applyOverrides({ ...CONFIG, brim_type: 'no_brim' }, { supports: true, infill: 40, brim: true });
        expect([on.enable_support, on.sparse_infill_density, on.brim_type]).toEqual(['1', '40%', 'outer_only']);
        expect(applyOverrides(CONFIG, { brim: true }).brim_type).toBe('auto_brim');
        expect(applyOverrides(CONFIG, { brim: false }).brim_type).toBe('no_brim');
        const based = { ...CONFIG, different_settings_to_system: ['wall_loops', 'filament_x', ''] };
        expect(applyOverrides(based, { infill: 20, supports: true }).different_settings_to_system).toEqual([
            'wall_loops;enable_support;sparse_infill_density',
            'filament_x',
            '',
        ]);
        expect(applyOverrides(based, {}).different_settings_to_system).toEqual(based.different_settings_to_system);
    });

    it('places each object of the plate by its name, whatever order Orca wrote them in', () => {
        const model =
            '<model><build><item objectid="2" transform="1 0 0 0 1 0 0 0 1 100 106 0" printable="1"/>' +
            '<item objectid="4" printable="1"/></build></model>';
        const objects = [
            '<config><object id="2" auto_drop="1">',
            '<metadata key="name" value="part_2.stl"/><part id="1"><metadata key="name" value="part_2.stl"/>',
            '<metadata key="source_file" value="part_2.stl"/></part></object>',
            '<object id="4"><metadata key="name" value="part_1.stl"/></object></config>',
        ].join('');
        const places = [
            { x: 40, y: 40.5, name: 'Cube' },
            { x: 130, y: 120, name: 'Tour <A&B>' },
        ];
        const placed = placeItems(model, objects, places);
        expect(placed.model).toBe(
            '<model><build><item objectid="2" transform="1 0 0 0 1 0 0 0 1 130 120 0" printable="1"/>' +
                '<item transform="1 0 0 0 1 0 0 0 1 40 40.5 0" objectid="4" printable="1"/></build></model>',
        );
        expect(placed.objects).toContain('<metadata key="name" value="Tour &lt;A&amp;B&gt;"/><part id="1">');
        expect(placed.objects).toContain('<metadata key="source_file" value="part_2.stl"/>');
        expect(placed.objects).toContain('<object id="4"><metadata key="name" value="Cube"/>');
        expect(() => placeItems(model, objects, [...places, { x: 3, y: 3 }])).toThrow(PlacementError);
        const files = unzipSync(
            writeProjectConfig(
                project(
                    { a: 1 },
                    { '3D/3dmodel.model': strToU8(model), 'Metadata/model_settings.config': strToU8(objects) },
                ),
                { b: 2 },
                places,
            ),
        );
        expect(strFromU8(files['3D/3dmodel.model'])).toContain('0 0 1 40 40.5 0');
    });

    it('applies the plate settings in the Orca format and reads them back from a profile', () => {
        const based = { ...CONFIG, different_settings_to_system: ['', '', ''], wall_loops: '2', enable_support: '1' };
        const next = applyOverrides(
            based,
            {},
            {
                layer_height: 0.16,
                sparse_infill_density: 40,
                enable_support: false,
                sparse_infill_pattern: 'gyroid',
            },
        );
        expect([
            next.layer_height,
            next.sparse_infill_density,
            next.enable_support,
            next.sparse_infill_pattern,
        ]).toEqual(['0.16', '40%', '0', 'gyroid']);
        expect(
            String((next.different_settings_to_system as string[])[0])
                .split(';')
                .sort(),
        ).toEqual(['enable_support', 'layer_height', 'sparse_infill_density', 'sparse_infill_pattern']);
        expect(profileSettings(based)).toMatchObject({
            layer_height: 0.2,
            sparse_infill_density: 15,
            enable_support: true,
            wall_loops: 2,
            brim_type: 'auto_brim',
        });
        expect(profileSettings({ sparse_infill_pattern: 'unknown' }).sparse_infill_pattern).toBeUndefined();
    });

    it('only accepts known settings within their range', () => {
        const ok = sliceSettingsSchema.safeParse({
            layer_height: 0.2,
            enable_support: true,
            support_type: 'tree(auto)',
        });
        expect(ok.success).toBe(true);
        for (const bad of [
            { layer_height: 2 },
            { wall_loops: 1.5 },
            { support_type: 'tree(manual)' },
            { post_process: '/bin/evil' },
            { enable_support: 'yes' },
        ]) {
            expect(sliceSettingsSchema.safeParse(bad).success).toBe(false);
        }
        expect(slicePlateSchema.safeParse({ printerId: 'p', profileId: 'x', name: 'a', objects: [] }).success).toBe(
            false,
        );
    });

    it('reads the out-of-range settings OrcaSlicer reports and clamps them', () => {
        const out =
            'run found error, exit\nParam values in 3mf/config error: \nretraction_distances_when_cut: 0 not in range [10, 18]\n' +
            'wall_loops: 99 not in range [0, 50]\n';
        const ranges = rangeErrors(out);
        expect(ranges).toEqual([
            { key: 'retraction_distances_when_cut', min: 10, max: 18 },
            { key: 'wall_loops', min: 0, max: 50 },
        ]);
        expect(clampRanges({ retraction_distances_when_cut: ['0', '25'], wall_loops: '99' }, ranges)).toMatchObject({
            retraction_distances_when_cut: ['10', '18'],
            wall_loops: '50',
        });
        expect(rangeErrors('Model needs support')).toEqual([]);
        expect(displayName('_local/f283b7c4-2c3c-40ae-ad7f-b9f6332ee2f1/PLA 0.20mm STD')).toBe('PLA 0.20mm STD');
        expect(displayName('0.20mm Standard @Anycubic Kobra X')).toBe('0.20mm Standard @Anycubic Kobra X');
    });

    it('adds the plate picture as a G-code thumbnail', () => {
        const gcode = Buffer.from('; HEADER_BLOCK_START\n; HEADER_BLOCK_END\nG1 X1\n');
        const out = withThumbnail(gcode, PNG);
        expect(extractThumbnail(out)).toBe(PNG.toString('base64'));
        expect(out.toString()).toContain('; thumbnail begin 2x3 ');
        expect(out.toString().endsWith('G1 X1\n')).toBe(true);
        expect(withThumbnail(out, PNG)).toBe(out);
        expect(withThumbnail(gcode, undefined)).toBe(gcode);
    });

    it('warns when the profile is for another printer model', () => {
        expect(modelProfileMismatch('Anycubic Kobra X', 'Kobra X')).toBe(false);
        expect(modelProfileMismatch('Bambu Lab A1 mini', 'Kobra X')).toBe(true);
        expect(modelProfileMismatch('Bambu Lab A1 mini', null)).toBe(false);
    });
});

const FAKE_ORCA = `#!/bin/sh
out=""; name=""; input=""; mode=""
while [ $# -gt 0 ]; do
  case "$1" in
    --outputdir) out="$2"; shift;;
    --export-3mf) name="$2"; mode=export; shift;;
    --datadir|--arrange) shift;;
    --slice) mode=slice; shift;;
    --help) echo "OrcaSlicer-9.9.1:"; exit 0;;
    *) input="$1";;
  esac
  shift
done
echo "$mode $(basename "$input")" >> "$FAKE_ORCA_LOG"
if [ -f "$FAKE_ORCA_LOG.fail" ]; then echo "$input: Model needs support"; echo "run found error, exit"; exit 205; fi
if [ "$mode" = export ]; then cp "$FAKE_ORCA_BARE" "$out/$name"; exit 0; fi
if grep -q 'when_cut":\\["0"\\]' "$input"; then echo "Param values in 3mf/config error: "; echo "retraction_distances_when_cut: 0 not in range [10, 18]"; echo "run found error, exit"; exit 238; fi
cp "$input" "$FAKE_ORCA_SEEN"
printf '; HEADER_BLOCK_START\\n; estimated printing time (normal mode) = 1m 2s\\n; HEADER_BLOCK_END\\nG1 X1\\n' > "$out/plate_1.gcode"
`;

describe('slicing jobs', () => {
    let dir: string;
    const saved: { printerId: string | null; name: string; data: Buffer; web: boolean }[] = [];
    let svc: SlicerService;
    let profileConfig = '';

    beforeAll(() => {
        dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kl-slicer-'));
        const bin = path.join(dir, 'orca');
        fs.writeFileSync(bin, FAKE_ORCA, { mode: 0o755 });
        fs.writeFileSync(path.join(dir, 'bare.3mf'), project({ layer_height: '0.1' }));
        process.env.FAKE_ORCA_LOG = path.join(dir, 'log.txt');
        process.env.FAKE_ORCA_BARE = path.join(dir, 'bare.3mf');
        process.env.FAKE_ORCA_SEEN = path.join(dir, 'seen.3mf');
        const prisma = {
            client: {
                sliceProfile: {
                    findUnique: async () => ({ id: 'p1', name: 'PLA fin', config: profileConfig }),
                    create: async ({ data }: { data: { name: string; config: string } }) => {
                        profileConfig = data.config;
                        return { id: 'p1', ...data, createdAt: new Date(0) };
                    },
                },
            },
        };
        const gcode = {
            save: async (printerId: string | null, name: string, data: Buffer, web: boolean) => {
                saved.push({ printerId, name, data, web });
                return { id: `f${saved.length}` };
            },
        };
        svc = new SlicerService(prisma as unknown as PrismaService, gcode as unknown as GcodeService);
        svc.binary = () => bin;
        svc.rootDir = path.join(dir, 'root');
    });

    afterAll(() => {
        fs.rmSync(dir, { recursive: true, force: true });
    });

    it('reports the binary and its version', async () => {
        expect(await svc.status()).toMatchObject({
            available: true,
            path: path.join(dir, 'orca'),
            version: '9.9.1',
            managed: false,
        });
    });

    it('stores a profile without post-processing scripts', async () => {
        const p = await svc.importProfile('mine.3mf', project(CONFIG));
        expect(p.name).toBe('0.20mm Standard @Anycubic Kobra X');
        expect(JSON.parse(profileConfig).post_process).toEqual([]);
        await expect(svc.importProfile('x.3mf', project(null))).rejects.toThrow();
    });

    it('converts an STL, injects the profile and saves the G-code', async () => {
        const job = await svc.createJob('benchy.stl', Buffer.from('solid x'), {
            printerId: 'pr1',
            profileId: 'p1',
            overrides: { supports: true },
        });
        expect(job.state).toBe('queued');
        await svc.whenIdle();
        const [done] = svc.listJobs('pr1');
        expect(done).toMatchObject({ state: 'done', fileIds: ['f1'], profileName: 'PLA fin', error: null });
        expect(fs.readFileSync(path.join(dir, 'log.txt'), 'utf8').trim().split('\n')).toEqual([
            'export model.stl',
            'slice project.3mf',
        ]);
        const seen = readProjectConfig(fs.readFileSync(path.join(dir, 'seen.3mf')));
        expect(seen).toMatchObject({ enable_support: '1', post_process: [], printer_model: 'Anycubic Kobra X' });
        expect(saved[0]).toMatchObject({ printerId: 'pr1', name: 'benchy.gcode', web: true });
        expect(fs.readdirSync(path.join(dir, 'root', 'jobs'))).toEqual([]);
        expect(svc.listJobs('other')).toEqual([]);
    });

    it('slices a 3MF with its own settings and keeps its plate picture', async () => {
        fs.rmSync(path.join(dir, 'log.txt'));
        await svc.createJob('part.3mf', project(CONFIG, { 'Metadata/plate_1.png': PNG }), {
            printerId: 'pr1',
            profileId: null,
            overrides: {},
        });
        await svc.whenIdle();
        expect(fs.readFileSync(path.join(dir, 'log.txt'), 'utf8').trim()).toBe('slice project.3mf');
        expect(readProjectConfig(fs.readFileSync(path.join(dir, 'seen.3mf')))?.post_process).toEqual([]);
        expect(extractThumbnail(saved[1].data)).toBe(PNG.toString('base64'));
        await expect(
            svc.createJob('part.stl', Buffer.from('x'), { printerId: 'pr1', profileId: null, overrides: {} }),
        ).rejects.toThrow();
    });

    it('keeps the OrcaSlicer error and lets the user dismiss it', async () => {
        fs.writeFileSync(`${process.env.FAKE_ORCA_LOG}.fail`, '');
        const job = await svc.createJob('bad.stl', Buffer.from('x'), {
            printerId: 'pr2',
            profileId: 'p1',
            overrides: {},
        });
        await svc.whenIdle();
        expect(svc.listJobs('pr2')[0]).toMatchObject({ state: 'error', error: 'Model needs support' });
        svc.removeJob(job.id);
        expect(svc.listJobs('pr2')).toEqual([]);
        fs.rmSync(`${process.env.FAKE_ORCA_LOG}.fail`);
    });

    it('slices a plate of several placed objects with the chosen settings', async () => {
        fs.rmSync(path.join(dir, 'log.txt'), { force: true });
        const twoItems =
            '<model><build><item objectid="2" printable="1"/><item objectid="4" printable="1"/></build></model>';
        const names =
            '<config><object id="2"><metadata key="name" value="part_2.stl"/></object>' +
            '<object id="4"><metadata key="name" value="part_1.stl"/></object></config>';
        const bare = path.join(dir, 'bare2.3mf');
        fs.writeFileSync(
            bare,
            project(
                { layer_height: '0.1' },
                { '3D/3dmodel.model': strToU8(twoItems), 'Metadata/model_settings.config': strToU8(names) },
            ),
        );
        const previous = process.env.FAKE_ORCA_BARE;
        process.env.FAKE_ORCA_BARE = bare;
        try {
            await svc.createPlateJob([Buffer.from('solid a'), Buffer.from('solid b')], {
                printerId: 'pr3',
                profileId: 'p1',
                name: 'Plateau atelier',
                settings: { wall_loops: 4 },
                objects: [
                    { x: 50, y: 60, name: 'Cube' },
                    { x: 150, y: 160, name: 'Tour' },
                ],
            });
            await svc.whenIdle();
        } finally {
            process.env.FAKE_ORCA_BARE = previous;
        }
        expect(svc.listJobs('pr3')[0]).toMatchObject({ state: 'done', modelName: 'Plateau atelier', error: null });
        expect(fs.readFileSync(path.join(dir, 'log.txt'), 'utf8').trim().split('\n')).toEqual([
            'export part_2.stl',
            'slice project.3mf',
        ]);
        const seen = unzipSync(fs.readFileSync(path.join(dir, 'seen.3mf')));
        expect(strFromU8(seen['3D/3dmodel.model'])).toContain(
            '<item transform="1 0 0 0 1 0 0 0 1 150 160 0" objectid="2"',
        );
        expect(strFromU8(seen['Metadata/model_settings.config'])).toContain('value="Cube"');
        expect(JSON.parse(strFromU8(seen[CONFIG_ENTRY]))).toMatchObject({ wall_loops: '4', post_process: [] });
        expect(saved.at(-1)).toMatchObject({ printerId: 'pr3', name: 'Plateau atelier.gcode' });
    });

    it('pulls settings OrcaSlicer rejects back into range and slices again', async () => {
        const previous = profileConfig;
        profileConfig = JSON.stringify({
            ...CONFIG,
            retraction_distances_when_cut: ['0'],
            different_settings_to_system: ['a', 'b', ''],
        });
        try {
            await svc.createJob('slicer.stl', Buffer.from('solid x'), {
                printerId: 'pr4',
                profileId: 'p1',
                overrides: {},
            });
            await svc.whenIdle();
        } finally {
            profileConfig = previous;
        }
        expect(svc.listJobs('pr4')[0]).toMatchObject({ state: 'done', error: null });
        const seen = readProjectConfig(fs.readFileSync(path.join(dir, 'seen.3mf')));
        expect(seen?.retraction_distances_when_cut).toEqual(['10']);
        expect(seen?.different_settings_to_system).toEqual([
            'a;retraction_distances_when_cut',
            'b;retraction_distances_when_cut',
            'retraction_distances_when_cut',
        ]);
    });

    it('refuses to slice when OrcaSlicer is missing', async () => {
        const fresh = new SlicerService({} as PrismaService, {} as GcodeService);
        fresh.binary = () => null;
        expect(await fresh.status()).toMatchObject({ available: false, path: null, version: null, problem: null });
        await expect(
            fresh.createJob('a.stl', Buffer.from('x'), { printerId: 'p', profileId: 'p1', overrides: {} }),
        ).rejects.toThrow();
    });
});

const FAKE_APPIMAGE = `#!/bin/sh
if [ "$1" = "--appimage-extract" ]; then
  mkdir -p squashfs-root
  printf '#!/bin/sh\\necho "OrcaSlicer-9.9.9:"\\n' > squashfs-root/AppRun
  chmod +x squashfs-root/AppRun
fi
`;

describe('OrcaSlicer installer', () => {
    const NAMES = [
        'OrcaSlicer-Linux-flatpak_V2.5.4_aarch64.flatpak',
        'OrcaSlicer_Linux_AppImage_Ubuntu2404_aarch64_V2.5.4.AppImage',
        'OrcaSlicer_Linux_AppImage_Ubuntu2404_V2.5.4.AppImage',
        'OrcaSlicer_Mac_universal_V2.5.4.dmg',
    ];
    const assets = NAMES.map((name) => ({ name, browser_download_url: `https://dl/${name}`, size: 1 }));

    it('picks the AppImage for the CPU', () => {
        expect(pickAsset(assets, 'arm64')?.name).toBe(NAMES[1]);
        expect(pickAsset(assets, 'x64')?.name).toBe(NAMES[2]);
        expect(pickAsset(assets, 'ia32')).toBeNull();
        expect(new OrcaInstaller('/x', 'darwin', 'arm64').installable).toBe(false);
        expect(new OrcaInstaller('/x', 'linux', 'x64').installable).toBe(true);
    });

    function setup(digestOf: string) {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kl-orca-install-'));
        const installer = new OrcaInstaller(path.join(dir, 'orcaslicer'), 'linux', 'arm64');
        const digest = createHash('sha256').update(digestOf).digest('hex');
        const release = { assets: assets.map((a) => ({ ...a, digest: `sha256:${digest}` })) };
        installer.fetch = (async (url: string) =>
            String(url).includes('api.github.com')
                ? Response.json(release)
                : new Response(FAKE_APPIMAGE, {
                      headers: { 'content-length': String(FAKE_APPIMAGE.length) },
                  })) as typeof fetch;
        return { dir, installer };
    }

    it('downloads, checks, extracts and uninstalls OrcaSlicer', async () => {
        const { dir, installer } = setup(FAKE_APPIMAGE);
        const svc = new SlicerService({} as PrismaService, {} as GcodeService);
        svc.installer = installer;
        await installer.start();
        expect(installer.snapshot()).toEqual({ state: 'idle', progress: 1, error: null });
        expect(fs.existsSync(managedBinary(installer.dir))).toBe(true);
        expect(fs.existsSync(path.join(installer.dir, 'tmp'))).toBe(false);
        expect(await svc.status()).toMatchObject({
            available: true,
            managed: true,
            version: '9.9.9',
            installable: true,
        });
        await svc.uninstall();
        expect(fs.existsSync(installer.dir)).toBe(false);
        expect((await svc.status()).managed).toBe(false);
        fs.rmSync(dir, { recursive: true, force: true });
    });

    it('refuses a download whose checksum does not match', async () => {
        const { dir, installer } = setup('something else');
        await installer.start();
        expect(installer.snapshot()).toMatchObject({ state: 'error', error: 'Checksum mismatch' });
        expect(fs.existsSync(path.join(installer.dir, 'app'))).toBe(false);
        fs.rmSync(dir, { recursive: true, force: true });
    });

    it('reports an OrcaSlicer that does not start', async () => {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kl-orca-broken-'));
        const bin = path.join(dir, 'orca');
        fs.writeFileSync(
            bin,
            '#!/bin/sh\necho "Error: missing host OpenGL runtime library libOpenGL.so.0."\necho "On Arch, install: libglvnd"\nexit 1\n',
            { mode: 0o755 },
        );
        const svc = new SlicerService({} as PrismaService, {} as GcodeService);
        svc.binary = () => bin;
        expect(await svc.status()).toMatchObject({
            available: false,
            path: bin,
            problem: 'Error: missing host OpenGL runtime library libOpenGL.so.0.',
        });
        fs.rmSync(dir, { recursive: true, force: true });
    });

    it('only installs on Linux', () => {
        const svc = new SlicerService({} as PrismaService, {} as GcodeService);
        svc.installer = new OrcaInstaller('/nope', 'darwin', 'arm64');
        expect(() => svc.install()).toThrow();
    });
});
