import { describe, expect, it } from 'bun:test';
import fs from 'node:fs';
import path from 'node:path';
import { renderMetrics } from '../src/metrics/metrics';

const dashboard = JSON.parse(
    fs.readFileSync(path.join(__dirname, '../../web/public/grafana-dashboard.json'), 'utf8'),
) as {
    __inputs: { name: string }[];
    templating: { list: { name: string; regex: string }[] };
    panels: { id: number; title: string; targets: { expr: string; datasource: { uid: string } }[] }[];
};
const exprs = dashboard.panels.flatMap((p) => p.targets.map((t) => t.expr));

describe('Grafana dashboard', () => {
    it('only queries metrics that Kobralink exports', () => {
        const exported = new Set([...renderMetrics([]).matchAll(/^# TYPE (\S+)/gm)].map((m) => m[1]));
        const used = new Set(exprs.flatMap((e) => [...e.matchAll(/kobralink_\w+/g)].map((m) => m[0])));
        expect(used.size).toBeGreaterThan(10);
        for (const name of used) expect(exported).toContain(name);
    });

    it('asks for the Prometheus data source on import and filters on the printer variable', () => {
        expect(dashboard.__inputs.map((i) => i.name)).toEqual(['DS_PROMETHEUS']);
        for (const p of dashboard.panels) {
            for (const t of p.targets) {
                expect(t.datasource.uid).toBe(`$\{DS_PROMETHEUS}`);
                expect(t.expr).toContain('printer_id=~"$printer"');
            }
        }
        expect(new Set(dashboard.panels.map((p) => p.id)).size).toBe(dashboard.panels.length);
    });

    it('names printers in the variable from the info metric', () => {
        const { regex } = dashboard.templating.list[0];
        const body = regex.slice(1, regex.lastIndexOf('/'));
        const series =
            'kobralink_printer_info{firmware="1.2", instance="nas:7100", job="kobralink", name="Atelier, Kobra", printer_id="cm1"}';
        expect(series.match(new RegExp(body))?.groups).toEqual({ text: 'Atelier, Kobra', value: 'cm1' });
    });
});
