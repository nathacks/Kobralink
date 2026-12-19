const LAYER_MARK = /^;[ \t]*LAYER_CHANGE[ \t]*\r?\n/gm;
const MARK_TAIL = /^;\s*(Z|HEIGHT):[^\n]*\n/i;

export function slicerPauseCommand(data: Buffer): string | null {
    const tail = data.subarray(Math.max(0, data.length - 256 * 1024)).toString('latin1');
    const match = tail.match(/^;[ \t]*machine_pause_gcode[ \t]*=[ \t]*(.*)$/m);
    const command = match?.[1].replace(/\\n/g, '\n').trim();
    return command ? command : null;
}

export function layerStarts(text: string): number[] {
    const starts: number[] = [];
    for (const m of text.matchAll(LAYER_MARK)) {
        let at = (m.index ?? 0) + m[0].length;
        for (
            let tail = MARK_TAIL.exec(text.slice(at, at + 200));
            tail;
            tail = MARK_TAIL.exec(text.slice(at, at + 200))
        ) {
            at += tail[0].length;
        }
        starts.push(at);
    }
    return starts;
}

export class PauseLayerError extends Error {
    constructor(
        readonly layer: number,
        readonly layers: number,
    ) {
        super(layers ? `Layer ${layer} is outside 2-${layers}` : 'The G-code has no layer markers');
    }
}

export function insertPauses(data: Buffer, layers: number[], command: string): Buffer {
    const text = data.toString('latin1');
    const starts = layerStarts(text);
    const wanted = [...new Set(layers)].sort((a, b) => a - b);
    const bad = wanted.find((n) => n < 2 || n > starts.length);
    if (bad !== undefined || !starts.length) throw new PauseLayerError(bad ?? wanted[0] ?? 0, starts.length);
    const parts: Buffer[] = [];
    let from = 0;
    for (const n of wanted) {
        const at = starts[n - 1];
        parts.push(data.subarray(from, at), Buffer.from(`; KOBRALINK_PAUSE before layer ${n}\n${command}\n`, 'latin1'));
        from = at;
    }
    parts.push(data.subarray(from));
    return Buffer.concat(parts);
}
