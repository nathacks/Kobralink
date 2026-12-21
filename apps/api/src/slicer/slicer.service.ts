import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {
    CreateSliceJobInput,
    SliceJobDto,
    SliceOverrides,
    SliceProfileDto,
    SlicerStatusDto,
} from '@kobralink/shared';
import {
    BadRequestException,
    ConflictException,
    Injectable,
    Logger,
    NotFoundException,
    ServiceUnavailableException,
} from '@nestjs/common';
import { loadEnv } from '../config/env';
import { GcodeService } from '../gcode/gcode.service';
import { m } from '../i18n/locale';
import { PrismaService } from '../prisma/prisma.service';
import { orcaCandidates, orcaError, parseOrcaVersion, resolveOrca, runOrca, sliceArgs } from './orca';
import { managedBinary, OrcaInstaller } from './orca-install';
import {
    applyOverrides,
    ProjectTooLargeError,
    profileSummary,
    readPlateImages,
    readProjectConfig,
    type SliceConfig,
    sanitizeConfig,
    withThumbnail,
    writeProjectConfig,
} from './project';

const TIMEOUT_MS = 10 * 60_000;
const KEEP_FINISHED_MS = 10 * 60_000;

interface Job extends SliceJobDto {
    input: Buffer;
    config: SliceConfig | null;
}

export class SliceError extends Error {}

@Injectable()
export class SlicerService {
    private readonly log = new Logger('Slicer');
    private readonly jobs = new Map<string, Job>();
    private chain: Promise<void> = Promise.resolve();
    private readonly versions = new Map<string, string>();
    private orcaInstaller: OrcaInstaller | null = null;
    binary: () => string | null = () =>
        resolveOrca(orcaCandidates(process.platform, process.env, managedBinary(this.installer.dir)));
    timeoutMs = TIMEOUT_MS;

    constructor(
        private readonly prisma: PrismaService,
        private readonly gcode: GcodeService,
    ) {}

    rootDir: string | null = null;

    private get root(): string {
        return this.rootDir ?? path.join(loadEnv().dataDir, 'slicing');
    }

    get installer(): OrcaInstaller {
        this.orcaInstaller ??= new OrcaInstaller(path.join(loadEnv().dataDir, 'orcaslicer'));
        return this.orcaInstaller;
    }

    set installer(value: OrcaInstaller) {
        this.orcaInstaller = value;
    }

    async status(): Promise<SlicerStatusDto> {
        const bin = this.binary();
        const base = {
            managed: !!bin && bin === managedBinary(this.installer.dir),
            installable: this.installer.installable,
            install: this.installer.snapshot(),
        };
        if (!bin) return { available: false, path: null, version: null, problem: null, ...base };
        let problem: string | null = null;
        if (!this.versions.has(bin)) {
            const run = await runOrca(bin, ['--help'], { cwd: path.dirname(bin), timeoutMs: 30_000 });
            const version = parseOrcaVersion(run.output);
            if (version) this.versions.set(bin, version);
            else
                problem =
                    run.output
                        .split('\n')
                        .find((l) => l.trim())
                        ?.trim()
                        .slice(0, 300) ?? `exit code ${run.code}`;
        }
        const version = this.versions.get(bin) ?? null;
        return { available: !!version, path: bin, version, problem, ...base };
    }

    install(): void {
        if (!this.installer.installable) throw new BadRequestException(m.api_slicer_not_installable());
        const run = this.installer.start();
        if (!run) throw new ConflictException(m.api_slicer_busy());
        void run.then(() => this.versions.clear());
    }

    async uninstall(): Promise<void> {
        const slicing = [...this.jobs.values()].some((j) => j.state !== 'done' && j.state !== 'error');
        if (this.installer.busy || slicing) throw new ConflictException(m.api_slicer_busy());
        await this.installer.uninstall();
        this.versions.clear();
    }

    async listProfiles(): Promise<SliceProfileDto[]> {
        const rows = await this.prisma.client.sliceProfile.findMany({ orderBy: { createdAt: 'asc' } });
        return rows.map((r) => this.toProfileDto(r));
    }

    async importProfile(filename: string, data: Buffer, name?: string): Promise<SliceProfileDto> {
        const config = readProjectConfig(data);
        if (!config) throw new BadRequestException(m.api_slicer_no_settings());
        const summary = profileSummary(config);
        const fallback = path.basename(filename).replace(/\.3mf$/i, '');
        const row = await this.prisma.client.sliceProfile.create({
            data: {
                name: (name?.trim() || summary.processPreset || fallback).slice(0, 80),
                config: JSON.stringify(sanitizeConfig(config)),
            },
        });
        return this.toProfileDto(row);
    }

    async removeProfile(id: string): Promise<void> {
        await this.prisma.client.sliceProfile.deleteMany({ where: { id } });
    }

    listJobs(printerId?: string): SliceJobDto[] {
        this.prune();
        return [...this.jobs.values()]
            .filter((j) => !printerId || j.printerId === printerId)
            .map((j) => this.toJobDto(j));
    }

    removeJob(id: string): void {
        const job = this.jobs.get(id);
        if (job && (job.state === 'done' || job.state === 'error')) this.jobs.delete(id);
    }

    async createJob(filename: string, data: Buffer, input: CreateSliceJobInput & { overrides: SliceOverrides }) {
        if (!this.binary()) throw new ServiceUnavailableException(m.api_slicer_unavailable());
        let config: SliceConfig | null = null;
        let profileName: string | null = null;
        if (input.profileId) {
            const row = await this.prisma.client.sliceProfile.findUnique({ where: { id: input.profileId } });
            if (!row) throw new NotFoundException(m.api_slicer_profile_not_found());
            config = applyOverrides(JSON.parse(row.config) as SliceConfig, input.overrides);
            profileName = row.name;
        } else if (!/\.3mf$/i.test(filename) || !readProjectConfig(data)) {
            throw new BadRequestException(m.api_slicer_no_settings());
        }
        const job: Job = {
            id: randomUUID(),
            printerId: input.printerId,
            modelName: path.basename(filename),
            profileName,
            state: 'queued',
            error: null,
            fileIds: [],
            createdAt: new Date().toISOString(),
            finishedAt: null,
            input: data,
            config,
        };
        this.jobs.set(job.id, job);
        this.chain = this.chain.then(() => this.run(job));
        return this.toJobDto(job);
    }

    whenIdle(): Promise<void> {
        return this.chain;
    }

    private async run(job: Job): Promise<void> {
        const dir = path.join(this.root, 'jobs', job.id);
        const dataDir = path.join(this.root, 'orca-data');
        try {
            const bin = this.binary();
            if (!bin) throw new SliceError(m.api_slicer_unavailable());
            await fs.promises.mkdir(dir, { recursive: true });
            await fs.promises.mkdir(dataDir, { recursive: true });
            const ext = path.extname(job.modelName).toLowerCase();
            const source = path.join(dir, `model${ext}`);
            const fail = (r: { output: string; code: number }) =>
                new SliceError(
                    orcaError(
                        r.output.split(`${source}: `).join('').split(source).join(job.modelName).split(dir).join(''),
                        r.code,
                    ),
                );
            await fs.promises.writeFile(source, job.input);
            const images = ext === '.3mf' ? readPlateImages(job.input) : new Map<number, Uint8Array>();
            const project = path.join(dir, 'project.3mf');
            if (job.config) {
                job.state = 'converting';
                const out = await runOrca(bin, sliceArgs.toProject(dataDir, dir, 'bare.3mf', source), {
                    cwd: dir,
                    timeoutMs: this.timeoutMs,
                });
                const bare = path.join(dir, 'bare.3mf');
                if (out.code !== 0 || !fs.existsSync(bare)) throw fail(out);
                await fs.promises.writeFile(project, writeProjectConfig(await fs.promises.readFile(bare), job.config));
            } else {
                const config = readProjectConfig(job.input);
                if (!config) throw new SliceError(m.api_slicer_no_settings());
                await fs.promises.writeFile(project, writeProjectConfig(job.input, sanitizeConfig(config)));
            }
            job.input = Buffer.alloc(0);
            job.state = 'slicing';
            const outDir = path.join(dir, 'out');
            await fs.promises.mkdir(outDir, { recursive: true });
            const res = await runOrca(bin, sliceArgs.slice(dataDir, outDir, project, !!job.config), {
                cwd: dir,
                timeoutMs: this.timeoutMs,
            });
            const plates = (await fs.promises.readdir(outDir))
                .map((f) => Number(f.match(/^plate_(\d+)\.gcode$/)?.[1]))
                .filter((n) => n > 0)
                .sort((a, b) => a - b);
            if (res.code !== 0 || plates.length === 0) throw fail(res);
            job.state = 'saving';
            const stem = job.modelName.replace(/\.[^.]+$/, '');
            for (const n of plates) {
                const gcode = await fs.promises.readFile(path.join(outDir, `plate_${n}.gcode`));
                const name = plates.length > 1 ? `${stem}_plate${n}.gcode` : `${stem}.gcode`;
                const file = await this.gcode.save(job.printerId, name, withThumbnail(gcode, images.get(n)), true);
                job.fileIds.push(file.id);
            }
            job.state = 'done';
            this.log.log(`Sliced ${job.modelName} → ${plates.length} plate(s)`);
        } catch (e) {
            job.error =
                e instanceof ProjectTooLargeError
                    ? m.api_slicer_too_large()
                    : e instanceof SliceError
                      ? e.message
                      : (e as Error).message;
            job.state = 'error';
            this.log.warn(`Slicing ${job.modelName} failed: ${job.error}`);
        } finally {
            job.input = Buffer.alloc(0);
            job.config = null;
            job.finishedAt = new Date().toISOString();
            await fs.promises.rm(dir, { recursive: true, force: true }).catch(() => undefined);
        }
    }

    private prune() {
        const limit = Date.now() - KEEP_FINISHED_MS;
        for (const [id, j] of this.jobs) {
            if (j.finishedAt && Date.parse(j.finishedAt) < limit) this.jobs.delete(id);
        }
    }

    private toJobDto(j: Job): SliceJobDto {
        const { input: _input, config: _config, ...dto } = j;
        return { ...dto, fileIds: [...dto.fileIds] };
    }

    private toProfileDto(r: { id: string; name: string; config: string; createdAt: Date }): SliceProfileDto {
        return {
            id: r.id,
            name: r.name,
            ...profileSummary(JSON.parse(r.config) as SliceConfig),
            createdAt: r.createdAt.toISOString(),
        };
    }
}
