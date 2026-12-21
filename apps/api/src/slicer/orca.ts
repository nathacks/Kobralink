import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const PATH_NAMES = ['orca-slicer', 'OrcaSlicer', 'orca-slicer.exe', 'OrcaSlicer.exe'];

export function orcaCandidates(
    platform: NodeJS.Platform = process.platform,
    env = process.env,
    managed?: string,
): string[] {
    if (env.KOBRALINK_ORCASLICER) return [env.KOBRALINK_ORCASLICER];
    const known: string[] = managed ? [managed] : [];
    if (platform === 'darwin') {
        const app = 'OrcaSlicer.app/Contents/MacOS/OrcaSlicer';
        known.push(path.join('/Applications', app), path.join(os.homedir(), 'Applications', app));
    } else if (platform === 'win32') {
        for (const base of [
            env.ProgramFiles,
            env['ProgramFiles(x86)'],
            env.LOCALAPPDATA && `${env.LOCALAPPDATA}\\Programs`,
        ]) {
            if (base) known.push(path.win32.join(base, 'OrcaSlicer', 'orca-slicer.exe'));
        }
    } else {
        known.push('/opt/orca-slicer/bin/orca-slicer', '/opt/OrcaSlicer/bin/orca-slicer');
    }
    const dirs = (env.PATH ?? '').split(path.delimiter).filter(Boolean);
    return [...known, ...dirs.flatMap((d) => PATH_NAMES.map((n) => path.join(d, n)))];
}

export function resolveOrca(candidates = orcaCandidates()): string | null {
    for (const c of candidates) {
        try {
            if (fs.statSync(c).isFile()) return c;
        } catch {}
    }
    return null;
}

export interface OrcaRun {
    code: number;
    output: string;
}

export function runOrca(bin: string, args: string[], opts: { cwd: string; timeoutMs: number }): Promise<OrcaRun> {
    return new Promise((resolve) => {
        execFile(
            bin,
            args,
            { cwd: opts.cwd, timeout: opts.timeoutMs, maxBuffer: 16 * 1024 * 1024, windowsHide: true },
            (err, stdout, stderr) => {
                const output = `${stdout ?? ''}\n${stderr ?? ''}`;
                if (!err) return resolve({ code: 0, output });
                const e = err as NodeJS.ErrnoException & { code?: number | string; killed?: boolean };
                if (e.killed) return resolve({ code: -1, output: `${output}\ntimeout` });
                resolve({ code: typeof e.code === 'number' ? e.code : -1, output: output || e.message });
            },
        );
    });
}

export function parseOrcaVersion(output: string): string | null {
    return output.match(/OrcaSlicer[- ]v?(\d+\.\d+(?:\.\d+)?)/i)?.[1] ?? null;
}

export function orcaError(output: string, code: number): string {
    const lines = output
        .split(/\r?\n/)
        .map((l) => l.replace(/run found error, exit/i, '').trim())
        .filter((l) => l && !/^warning:/i.test(l) && !/^\[.*\]$/.test(l));
    const last = lines.at(-1);
    if (last === 'timeout') return 'timeout';
    return last ? last.replace(/^operator\(\):\s*/, '').slice(0, 300) : `exit code ${code}`;
}

export const sliceArgs = {
    toProject: (dataDir: string, outDir: string, outName: string, inputs: string[]) => [
        '--datadir',
        dataDir,
        '--outputdir',
        outDir,
        '--export-3mf',
        outName,
        ...inputs,
    ],
    slice: (dataDir: string, outDir: string, input: string, arrange: boolean) => [
        '--datadir',
        dataDir,
        ...(arrange ? ['--arrange', '1'] : []),
        '--slice',
        '0',
        '--outputdir',
        outDir,
        input,
    ],
};
