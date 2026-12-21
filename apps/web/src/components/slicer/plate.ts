import type { SliceSettingValues } from '@kobralink/shared';
import { BufferAttribute, BufferGeometry, type Group, Matrix4, Mesh, type Object3D, Quaternion, Vector3 } from 'three';
import { ThreeMFLoader } from 'three/examples/jsm/loaders/3MFLoader.js';
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js';
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js';

export const PLATE_EXTENSIONS = ['.stl', '.obj', '.3mf'] as const;
export const PLATE_GAP_MM = 6;

export type Quat = [number, number, number, number];

export interface PlateObject {
    id: string;
    name: string;
    geometry: BufferGeometry;
    rotation: Quat;
    scale: number;
    x: number;
    y: number;
}

export interface Plate {
    x: number;
    y: number;
    z: number;
}

export interface Baked {
    geometry: BufferGeometry;
    size: { x: number; y: number; z: number };
}

export function isPlateFile(name: string): boolean {
    const lower = name.toLowerCase();
    return PLATE_EXTENSIONS.some((e) => lower.endsWith(e));
}

function positionsOnly(geometry: BufferGeometry, matrix: Matrix4): Float32Array {
    const flat = geometry.index ? geometry.toNonIndexed() : geometry;
    const out = new Float32Array(flat.getAttribute('position').array);
    const v = new Vector3();
    for (let i = 0; i < out.length; i += 3) {
        v.set(out[i], out[i + 1], out[i + 2]).applyMatrix4(matrix);
        out[i] = v.x;
        out[i + 1] = v.y;
        out[i + 2] = v.z;
    }
    return out;
}

export function geometryFromObject(root: Object3D): BufferGeometry {
    root.updateMatrixWorld(true);
    const chunks: Float32Array[] = [];
    root.traverse((o) => {
        if ((o as Mesh).isMesh) chunks.push(positionsOnly((o as Mesh).geometry, o.matrixWorld));
    });
    const total = chunks.reduce((n, c) => n + c.length, 0);
    if (total === 0) throw new Error('empty model');
    const positions = new Float32Array(total);
    let offset = 0;
    for (const c of chunks) {
        positions.set(c, offset);
        offset += c.length;
    }
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new BufferAttribute(positions, 3));
    return centered(geometry);
}

export function centered(geometry: BufferGeometry): BufferGeometry {
    geometry.computeBoundingBox();
    const box = geometry.boundingBox;
    if (box)
        geometry.translate(-(box.min.x + box.max.x) / 2, -(box.min.y + box.max.y) / 2, -(box.min.z + box.max.z) / 2);
    return geometry;
}

export async function loadModel(file: File): Promise<BufferGeometry> {
    const data = await file.arrayBuffer();
    const name = file.name.toLowerCase();
    if (name.endsWith('.stl')) return geometryFromObject(new Mesh(new STLLoader().parse(data)));
    if (name.endsWith('.obj')) return geometryFromObject(new OBJLoader().parse(new TextDecoder().decode(data)));
    return geometryFromObject(new ThreeMFLoader().parse(data) as Group);
}

const bakedCache = new WeakMap<BufferGeometry, { key: string; baked: Baked }>();

export function bake(o: Pick<PlateObject, 'geometry' | 'rotation' | 'scale'>): Baked {
    const key = `${o.rotation.join(',')}|${o.scale}`;
    const hit = bakedCache.get(o.geometry);
    if (hit?.key === key) return hit.baked;
    const geometry = o.geometry.clone();
    geometry.applyMatrix4(
        new Matrix4().compose(new Vector3(), new Quaternion(...o.rotation), new Vector3(o.scale, o.scale, o.scale)),
    );
    geometry.computeBoundingBox();
    const box = geometry.boundingBox as NonNullable<BufferGeometry['boundingBox']>;
    geometry.translate(-(box.min.x + box.max.x) / 2, -(box.min.y + box.max.y) / 2, -box.min.z);
    geometry.computeVertexNormals();
    geometry.computeBoundingBox();
    const baked = { geometry, size: { x: box.max.x - box.min.x, y: box.max.y - box.min.y, z: box.max.z - box.min.z } };
    hit?.baked.geometry.dispose();
    bakedCache.set(o.geometry, { key, baked });
    return baked;
}

export function rotated(rotation: Quat, axis: 'x' | 'y' | 'z', degrees: number): Quat {
    const unit = new Vector3(axis === 'x' ? 1 : 0, axis === 'y' ? 1 : 0, axis === 'z' ? 1 : 0);
    const q = new Quaternion().setFromAxisAngle(unit, (degrees * Math.PI) / 180).multiply(new Quaternion(...rotation));
    return [q.x, q.y, q.z, q.w];
}

export function laidOnFace(rotation: Quat, normal: { x: number; y: number; z: number }): Quat {
    const n = new Vector3(normal.x, normal.y, normal.z).normalize();
    const q = new Quaternion()
        .setFromUnitVectors(n, new Vector3(0, 0, -1))
        .multiply(new Quaternion(...rotation))
        .normalize();
    return [q.x, q.y, q.z, q.w];
}

export function footprint(o: PlateObject) {
    const { size } = bake(o);
    return { minX: o.x - size.x / 2, maxX: o.x + size.x / 2, minY: o.y - size.y / 2, maxY: o.y + size.y / 2, size };
}

export function outOfPlate(o: PlateObject, plate: Plate): boolean {
    const f = footprint(o);
    return f.minX < 0 || f.minY < 0 || f.maxX > plate.x || f.maxY > plate.y || f.size.z > plate.z;
}

export function overlaps(a: PlateObject, b: PlateObject): boolean {
    const fa = footprint(a);
    const fb = footprint(b);
    return fa.minX < fb.maxX && fb.minX < fa.maxX && fa.minY < fb.maxY && fb.minY < fa.maxY;
}

export function arranged(objects: PlateObject[], plate: Plate, gap = PLATE_GAP_MM): PlateObject[] {
    const items = objects
        .map((o) => ({ o, size: bake(o).size }))
        .sort((a, b) => b.size.y - a.size.y || b.size.x - a.size.x);
    const rows: { items: { o: PlateObject; x: number; w: number }[]; width: number; depth: number }[] = [];
    for (const item of items) {
        let row = rows.at(-1);
        if (!row || (row.width > 0 && row.width + gap + item.size.x > plate.x)) {
            row = { items: [], width: 0, depth: 0 };
            rows.push(row);
        }
        const x = row.width === 0 ? 0 : row.width + gap;
        row.items.push({ o: item.o, x, w: item.size.x });
        row.width = x + item.size.x;
        row.depth = Math.max(row.depth, item.size.y);
    }
    const total = rows.reduce((d, r, i) => d + r.depth + (i ? gap : 0), 0);
    const placed = new Map<string, { x: number; y: number }>();
    let y = (plate.y + total) / 2;
    for (const row of rows) {
        const left = (plate.x - row.width) / 2;
        for (const item of row.items) placed.set(item.o.id, { x: left + item.x + item.w / 2, y: y - row.depth / 2 });
        y -= row.depth + gap;
    }
    return objects.map((o) => ({ ...o, ...placed.get(o.id) }));
}

export function toBinaryStl(o: PlateObject): ArrayBuffer {
    const flat = bake(o).geometry.getAttribute('position');
    const triangles = flat.count / 3;
    const buffer = new ArrayBuffer(84 + triangles * 50);
    const view = new DataView(buffer);
    view.setUint32(80, triangles, true);
    const a = new Vector3();
    const b = new Vector3();
    const c = new Vector3();
    const n = new Vector3();
    let offset = 84;
    for (let t = 0; t < triangles; t++) {
        a.fromBufferAttribute(flat, t * 3);
        b.fromBufferAttribute(flat, t * 3 + 1);
        c.fromBufferAttribute(flat, t * 3 + 2);
        n.subVectors(c, b).cross(new Vector3().subVectors(a, b)).normalize();
        for (const v of [n, a, b, c]) {
            view.setFloat32(offset, v.x, true);
            view.setFloat32(offset + 4, v.y, true);
            view.setFloat32(offset + 8, v.z, true);
            offset += 12;
        }
        offset += 2;
    }
    return buffer;
}

export function coplanarFace(geometry: BufferGeometry, faceIndex: number): Float32Array {
    const p = geometry.getAttribute('position').array as Float32Array;
    const a = new Vector3();
    const b = new Vector3();
    const c = new Vector3();
    const normalOf = (t: number, out: Vector3) => {
        a.fromArray(p, t * 9);
        b.fromArray(p, t * 9 + 3);
        c.fromArray(p, t * 9 + 6);
        return out.subVectors(c, b).cross(new Vector3().subVectors(a, b)).normalize();
    };
    const n = normalOf(faceIndex, new Vector3()).clone();
    const d = n.dot(a);
    const ni = new Vector3();
    const out: number[] = [];
    for (let t = 0; t < p.length / 9; t++) {
        if (normalOf(t, ni).dot(n) < 0.9995) continue;
        if (Math.abs(n.dot(a) - d) > 0.05 || Math.abs(n.dot(b) - d) > 0.05 || Math.abs(n.dot(c) - d) > 0.05) continue;
        for (let k = 0; k < 9; k++) out.push(p[t * 9 + k]);
    }
    return new Float32Array(out);
}

type Point = [number, number];

export function hull(points: Point[]): Point[] {
    const pts = [...points].sort((p, q) => p[0] - q[0] || p[1] - q[1]);
    if (pts.length < 3) return pts;
    const cross = (o: Point, p: Point, q: Point) => (p[0] - o[0]) * (q[1] - o[1]) - (p[1] - o[1]) * (q[0] - o[0]);
    const half = (list: Point[]) => {
        const h: Point[] = [];
        for (const pt of list) {
            while (h.length >= 2 && cross(h[h.length - 2], h[h.length - 1], pt) <= 0) h.pop();
            h.push(pt);
        }
        h.pop();
        return h;
    };
    return [...half(pts), ...half(pts.reverse())];
}

export function grown(outline: Point[], radius: number): Point[] {
    if (radius <= 0) return outline;
    const ring: Point[] = [];
    for (const [x, y] of outline)
        for (let i = 0; i < 16; i++) {
            const t = (i / 16) * Math.PI * 2;
            ring.push([x + Math.cos(t) * radius, y + Math.sin(t) * radius]);
        }
    return hull(ring);
}

const baseCache = new WeakMap<BufferGeometry, Point[]>();

export function baseOutline(geometry: BufferGeometry): Point[] {
    const hit = baseCache.get(geometry);
    if (hit) return hit;
    const p = geometry.getAttribute('position').array as Float32Array;
    const pts: Point[] = [];
    for (let i = 0; i < p.length; i += 3) if (p[i + 2] < 0.3) pts.push([p[i], p[i + 1]]);
    const outline = hull(pts);
    baseCache.set(geometry, outline);
    return outline;
}

export interface PlatePreview {
    brim: number;
    skirt: boolean;
    raft: number;
}

export function platePreview(s: SliceSettingValues): PlatePreview {
    const num = (v: unknown, fallback = 0) => (typeof v === 'number' ? v : fallback);
    const brimType = typeof s.brim_type === 'string' ? s.brim_type : 'no_brim';
    return {
        brim: brimType === 'no_brim' || brimType === 'inner_only' ? 0 : num(s.brim_width),
        skirt: num(s.skirt_loops) > 0,
        raft: num(s.raft_layers) * num(s.layer_height, 0.2),
    };
}

const projectionCache = new WeakMap<BufferGeometry, Point[]>();

function projectedOutline(geometry: BufferGeometry): Point[] {
    const hit = projectionCache.get(geometry);
    if (hit) return hit;
    const p = geometry.getAttribute('position').array as Float32Array;
    const pts: Point[] = [];
    for (let i = 0; i < p.length; i += 3) pts.push([p[i], p[i + 1]]);
    const outline = hull(pts);
    projectionCache.set(geometry, outline);
    return outline;
}

function separated(a: Point[], b: Point[]): boolean {
    for (const poly of [a, b])
        for (let i = 0; i < poly.length; i++) {
            const [x1, y1] = poly[i];
            const [x2, y2] = poly[(i + 1) % poly.length];
            const ax = y1 - y2;
            const ay = x2 - x1;
            const range = (pts: Point[]) => {
                const d = pts.map(([x, y]) => x * ax + y * ay);
                return [Math.min(...d), Math.max(...d)];
            };
            const [minA, maxA] = range(a);
            const [minB, maxB] = range(b);
            const eps = 0.01 * Math.hypot(ax, ay);
            if (maxA <= minB + eps || maxB <= minA + eps) return true;
        }
    return false;
}

export function collides(a: PlateObject, b: PlateObject): boolean {
    if (!overlaps(a, b)) return false;
    const at = (o: PlateObject) => projectedOutline(bake(o).geometry).map(([x, y]): Point => [x + o.x, y + o.y]);
    return !separated(at(a), at(b));
}

export function colliding(objects: PlateObject[]): Set<string> {
    const ids = new Set<string>();
    for (let i = 0; i < objects.length; i++)
        for (let j = i + 1; j < objects.length; j++)
            if (collides(objects[i], objects[j])) ids.add(objects[i].id).add(objects[j].id);
    return ids;
}
