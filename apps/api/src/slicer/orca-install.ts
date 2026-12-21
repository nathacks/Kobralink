import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { OrcaInstallState, SlicerStatusDto } from '@kobralink/shared';
import { runOrca } from './orca';

const RELEASE_URL = 'https://api.github.com/repos/OrcaSlicer/OrcaSlicer/releases/latest';

export interface ReleaseAsset {
    name: string;
    browser_download_url: string;
    size: number;
    digest?: string | null;
}

export function pickAsset(assets: ReleaseAsset[], arch: string): ReleaseAsset | null {
    const appImages = assets.filter((a) => /^OrcaSlicer_Linux_AppImage_.*\.AppImage$/.test(a.name));
    if (arch === 'arm64') return appImages.find((a) => a.name.includes('aarch64')) ?? null;
    if (arch === 'x64') return appImages.find((a) => !/aarch64|arm64/i.test(a.name)) ?? null;
    return null;
}

export function managedBinary(dir: string): string {
    return path.join(dir, 'app', 'AppRun');
}

export class OrcaInstaller {
    state: OrcaInstallState = 'idle';
    progress = 0;
    error: string | null = null;
    fetch: typeof fetch = (input, init) => fetch(input, init);

    constructor(
        readonly dir: string,
        readonly platform: NodeJS.Platform = process.platform,
        readonly arch: string = process.arch,
    ) {}

    get installable(): boolean {
        return this.platform === 'linux' && (this.arch === 'x64' || this.arch === 'arm64');
    }

    get busy(): boolean {
        return this.state === 'downloading' || this.state === 'extracting';
    }

    snapshot(): SlicerStatusDto['install'] {
        return { state: this.state, progress: this.progress, error: this.error };
    }

    start(): Promise<void> | null {
        if (!this.installable || this.busy) return null;
        this.state = 'downloading';
        this.progress = 0;
        this.error = null;
        return this.run();
    }

    async uninstall(): Promise<void> {
        await fs.promises.rm(this.dir, { recursive: true, force: true });
        this.state = 'idle';
        this.progress = 0;
        this.error = null;
    }

    private async run(): Promise<void> {
        const tmp = path.join(this.dir, 'tmp');
        try {
            await fs.promises.rm(tmp, { recursive: true, force: true });
            await fs.promises.mkdir(tmp, { recursive: true });
            const rel = await this.fetch(RELEASE_URL, {
                headers: { accept: 'application/vnd.github+json', 'user-agent': 'kobralink' },
                signal: AbortSignal.timeout(15_000),
            });
            if (!rel.ok) throw new Error(`GitHub HTTP ${rel.status}`);
            const asset = pickAsset(((await rel.json()) as { assets?: ReleaseAsset[] }).assets ?? [], this.arch);
            const digest = asset?.digest?.match(/^sha256:([0-9a-f]{64})$/)?.[1];
            if (!asset || !digest) throw new Error('No OrcaSlicer AppImage with a checksum for this platform');
            const res = await this.fetch(asset.browser_download_url, { signal: AbortSignal.timeout(60 * 60_000) });
            if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
            const total = Number(res.headers.get('content-length')) || asset.size;
            const hash = createHash('sha256');
            let received = 0;
            const counter = new Transform({
                transform: (chunk: Buffer, _enc, cb) => {
                    hash.update(chunk);
                    received += chunk.length;
                    this.progress = total > 0 ? Math.min(1, received / total) : 0;
                    cb(null, chunk);
                },
            });
            const file = path.join(tmp, 'orca.AppImage');
            await pipeline(
                Readable.fromWeb(res.body as import('node:stream/web').ReadableStream),
                counter,
                fs.createWriteStream(file, { mode: 0o755 }),
            );
            if (hash.digest('hex') !== digest) throw new Error('Checksum mismatch');
            this.state = 'extracting';
            const out = await runOrca(file, ['--appimage-extract'], { cwd: tmp, timeoutMs: 10 * 60_000 });
            const extracted = path.join(tmp, 'squashfs-root');
            if (out.code !== 0 || !fs.existsSync(path.join(extracted, 'AppRun'))) {
                throw new Error(`Extraction failed (exit ${out.code})`);
            }
            await fs.promises.rm(path.join(this.dir, 'app'), { recursive: true, force: true });
            await fs.promises.rename(extracted, path.join(this.dir, 'app'));
            this.state = 'idle';
            this.progress = 1;
        } catch (e) {
            this.state = 'error';
            this.error = (e as Error).message;
        } finally {
            await fs.promises.rm(tmp, { recursive: true, force: true }).catch(() => undefined);
        }
    }
}
