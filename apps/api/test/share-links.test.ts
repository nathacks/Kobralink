import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { NotFoundException } from '@nestjs/common';
import type { BridgeRegistry } from '../src/bridge/bridge.registry';
import type { PrinterBridge } from '../src/bridge/printer-bridge';
import { hashToken, ShareService } from '../src/share/share.service';
import { seedPrinter, type TestDb, testDb } from './helpers/db';

let db: TestDb;
let svc: ShareService;
const live = {
    printerId: 'p1',
    connected: true,
    printState: 'printing',
    progress: 0.42,
    currLayer: 12,
    totalLayers: 100,
    printDurationSec: 600,
    remainTimeSec: 900,
    nozzleTemp: 219,
    nozzleTarget: 220,
    bedTemp: 60,
    bedTarget: 60,
    filename: 'cube.gcode',
    thumbnail: 'iVBOR',
    cameraUrl: 'http://192.168.1.50:18088/flv',
};
const bridge = { config: { name: 'Kobra X', ip: '192.168.1.50' }, snapshot: () => live } as unknown as PrinterBridge;
const registry = { has: (id: string) => id === 'p1', get: () => bridge } as unknown as BridgeRegistry;

beforeAll(async () => {
    db = await testDb();
    await seedPrinter(db.client, 'p1', 'Kobra X');
    svc = new ShareService(db.prisma, registry);
});

afterAll(() => db.close());

describe('share links', () => {
    it('stores only a hash of the token and resolves it until it expires', async () => {
        const link = await svc.create('p1', { hours: 2, label: 'Paul' });
        expect(link.token).toMatch(/^[A-Za-z0-9_-]{32}$/);
        const row = await db.client.shareLink.findUniqueOrThrow({ where: { id: link.id } });
        expect(row.tokenHash).toBe(hashToken(link.token));
        expect(JSON.stringify(row)).not.toContain(link.token);
        const left = Date.parse(link.expiresAt) - Date.now();
        expect(left).toBeGreaterThan(2 * 3600_000 - 5000);
        expect(left).toBeLessThanOrEqual(2 * 3600_000);
        expect((await svc.resolve(link.token)).bridge).toBe(bridge);
        await db.client.shareLink.update({ where: { id: link.id }, data: { expiresAt: new Date(Date.now() - 1) } });
        await expect(svc.resolve(link.token)).rejects.toBeInstanceOf(NotFoundException);
        expect((await svc.list('p1')).map((l) => l.id)).not.toContain(link.id);
    });

    it('refuses unknown, malformed and revoked tokens', async () => {
        await expect(svc.resolve('x'.repeat(32))).rejects.toBeInstanceOf(NotFoundException);
        await expect(svc.resolve('../../etc')).rejects.toBeInstanceOf(NotFoundException);
        const link = await svc.create('p1', { hours: 1, label: '' });
        expect((await svc.list('p1')).map((l) => l.id)).toContain(link.id);
        await svc.remove('p1', link.id);
        await expect(svc.resolve(link.token)).rejects.toBeInstanceOf(NotFoundException);
        await expect(svc.remove('p1', link.id)).rejects.toBeInstanceOf(NotFoundException);
        await expect(svc.create('nope', { hours: 1, label: '' })).rejects.toBeInstanceOf(NotFoundException);
    });

    it('exposes progress and temperatures but never the address of the printer', async () => {
        const { sharedView } = await import('../src/share/share.service');
        const view = sharedView('Kobra X', live as never, new Date('2026-12-21T00:00:00Z'));
        expect(view).toMatchObject({ printerName: 'Kobra X', progress: 0.42, currLayer: 12, hasCamera: true });
        const json = JSON.stringify(view);
        expect(json).not.toContain('192.168');
        expect(json).not.toContain('p1');
    });
});
