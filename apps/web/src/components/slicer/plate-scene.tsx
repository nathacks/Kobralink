import type { BuildPlateStyle } from '@kobralink/shared';
import { Grid } from '@react-three/drei/core/Grid';
import { OrbitControls } from '@react-three/drei/core/OrbitControls';
import { Canvas, type ThreeEvent, useThree } from '@react-three/fiber';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
    BufferAttribute,
    BufferGeometry,
    DoubleSide,
    type Group,
    Mesh,
    type MeshStandardMaterial,
    Plane,
    type Ray,
    Shape,
    Vector2,
    Vector3,
} from 'three';
import { BuildPlate } from '@/components/printer/files/build-plate';
import { useThemeColors } from '@/hooks/use-theme-colors';
import { fitCamera } from '@/lib/scene-fit';
import {
    bake,
    baseOutline,
    collides,
    coplanarFace,
    grown,
    hull,
    outOfPlate,
    type Plate,
    type PlateObject,
    type PlatePreview,
} from './plate';

const BAD = '#ef4444';
const ADHESION = '#f59e0b';
const SKIRT_DISTANCE_MM = 2;
const RAFT_EXPANSION_MM = 1.5;
const NO_RAYCAST = () => null;

function useGeometry(positions: Float32Array | null) {
    const geometry = useMemo(() => {
        if (!positions || positions.length === 0) return null;
        const g = new BufferGeometry();
        g.setAttribute('position', new BufferAttribute(positions, 3));
        return g;
    }, [positions]);
    useEffect(() => () => geometry?.dispose(), [geometry]);
    return geometry;
}

function Tris({ positions, color }: { positions: Float32Array; color: string }) {
    const geometry = useGeometry(positions);
    if (!geometry) return null;
    return (
        <mesh geometry={geometry} raycast={NO_RAYCAST} renderOrder={1}>
            <meshBasicMaterial
                color={color}
                side={DoubleSide}
                polygonOffset
                polygonOffsetFactor={-2}
                polygonOffsetUnits={-2}
            />
        </mesh>
    );
}

const toShape = (outline: [number, number][]) => new Shape(outline.map(([x, y]) => new Vector2(x, y)));

function rgb(css: string): string {
    const ctx = document.createElement('canvas').getContext('2d');
    if (!ctx) return css;
    ctx.fillStyle = css;
    ctx.fillRect(0, 0, 1, 1);
    const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
    return `rgb(${r}, ${g}, ${b})`;
}
const IDLE = '#a1a1aa';

interface Handlers {
    onSelect: (id: string | null) => void;
    onMove: (id: string, x: number, y: number) => void;
    onLayFlat: (id: string, normal: Vector3) => void;
}

function PlateMesh({
    o,
    plate,
    selected,
    layFlat,
    color,
    preview,
    others,
    overlapping,
    dragging,
    setDragging,
    onSelect,
    onMove,
    onLayFlat,
}: Handlers & {
    o: PlateObject;
    plate: Plate;
    selected: boolean;
    layFlat: boolean;
    color: string;
    preview: PlatePreview;
    others: PlateObject[];
    overlapping: boolean;
    dragging: boolean;
    setDragging: (v: boolean) => void;
}) {
    const { geometry } = bake(o);
    const invalidate = useThree((s) => s.invalidate);
    const group = useRef<Group>(null);
    const material = useRef<MeshStandardMaterial>(null);
    const [hoverFace, setHoverFace] = useState<number | null>(null);
    const face = useMemo(
        () => (layFlat && hoverFace !== null ? coplanarFace(geometry, hoverFace) : null),
        [geometry, layFlat, hoverFace],
    );
    const base = useMemo(() => {
        const outline = baseOutline(geometry);
        if (outline.length < 3) return null;
        if (preview.raft > 0) return { raft: toShape(grown(outline, RAFT_EXPANSION_MM)) };
        if (preview.brim > 0) return { brim: toShape(grown(outline, preview.brim)) };
        return null;
    }, [geometry, preview.raft, preview.brim]);
    const lift = preview.raft;
    const drag = useRef<{ dx: number; dy: number; x: number; y: number } | null>(null);
    const plane = useMemo(() => new Plane(new Vector3(0, 1, 0), 0), []);
    const hit = useMemo(() => new Vector3(), []);
    const toPlate = (ray: Ray) =>
        ray.intersectPlane(plane, hit) ? { x: hit.x + plate.x / 2, y: plate.y / 2 - hit.z } : null;
    const bad = overlapping || outOfPlate(o, plate);

    const down = (e: ThreeEvent<PointerEvent>) => {
        e.stopPropagation();
        if (layFlat && e.face) {
            onLayFlat(o.id, e.face.normal.clone());
            return;
        }
        onSelect(o.id);
        const p = toPlate(e.ray);
        if (!p) return;
        drag.current = { dx: o.x - p.x, dy: o.y - p.y, x: o.x, y: o.y };
        (e.target as Element).setPointerCapture?.(e.pointerId);
        setDragging(true);
    };
    const move = (e: ThreeEvent<PointerEvent>) => {
        if (layFlat) {
            e.stopPropagation();
            if (e.faceIndex != null && e.faceIndex !== hoverFace) setHoverFace(e.faceIndex);
            return;
        }
        if (!drag.current) return;
        e.stopPropagation();
        const p = toPlate(e.ray);
        if (!p) return;
        const x = Math.round((p.x + drag.current.dx) * 10) / 10;
        const y = Math.round((p.y + drag.current.dy) * 10) / 10;
        drag.current = { ...drag.current, x, y };
        group.current?.position.set(x, y, 0);
        const moved = { ...o, x, y };
        const wrong = outOfPlate(moved, plate) || others.some((b) => b.id !== o.id && collides(moved, b));
        material.current?.color.set(wrong ? BAD : color);
        invalidate();
    };
    const up = (e: ThreeEvent<PointerEvent>) => {
        if (!drag.current) return;
        const { x, y } = drag.current;
        drag.current = null;
        (e.target as Element).releasePointerCapture?.(e.pointerId);
        setDragging(false);
        if (x !== o.x || y !== o.y) onMove(o.id, x, y);
    };

    return (
        <group ref={group} position={[o.x, o.y, 0]}>
            {base?.raft && (
                <mesh raycast={NO_RAYCAST}>
                    <extrudeGeometry args={[base.raft, { depth: lift, bevelEnabled: false }]} />
                    <meshStandardMaterial color={ADHESION} roughness={0.8} transparent opacity={0.7} />
                </mesh>
            )}
            {base?.brim && (
                <mesh raycast={NO_RAYCAST} position-z={0.05}>
                    <shapeGeometry args={[base.brim]} />
                    <meshBasicMaterial color={ADHESION} transparent opacity={0.55} depthWrite={false} />
                </mesh>
            )}
            <group position-z={lift}>
                <mesh
                    geometry={geometry}
                    raycast={dragging ? NO_RAYCAST : Mesh.prototype.raycast}
                    onPointerDown={down}
                    onPointerMove={move}
                    onPointerOut={() => setHoverFace(null)}
                    onPointerUp={up}
                    onPointerCancel={up}
                >
                    <meshStandardMaterial
                        ref={material}
                        color={bad ? BAD : selected ? color : IDLE}
                        roughness={0.55}
                        metalness={0.05}
                        emissive={selected ? color : '#000000'}
                        emissiveIntensity={selected ? 0.12 : 0}
                    />
                </mesh>
                {face && <Tris positions={face} color={color} />}
            </group>
        </group>
    );
}

function Skirt({ objects, preview }: { objects: PlateObject[]; preview: PlatePreview }) {
    const points = useMemo(() => {
        if (!preview.skirt || objects.length === 0) return null;
        const margin = SKIRT_DISTANCE_MM + (preview.raft > 0 ? RAFT_EXPANSION_MM : preview.brim);
        const all = objects.flatMap((o) =>
            baseOutline(bake(o).geometry).map(([x, y]): [number, number] => [x + o.x, y + o.y]),
        );
        const ring = grown(hull(all), margin);
        return ring.length < 3 ? null : new Float32Array(ring.flatMap(([x, y]) => [x, y, 0.1]));
    }, [objects, preview.skirt, preview.raft, preview.brim]);
    const geometry = useGeometry(points);
    if (!geometry) return null;
    return (
        <lineLoop geometry={geometry} raycast={NO_RAYCAST}>
            <lineBasicMaterial color={ADHESION} />
        </lineLoop>
    );
}

export function PlateScene({
    plate,
    plateStyle,
    objects,
    selected,
    layFlat,
    preview,
    overlapping,
    ...handlers
}: Handlers & {
    plate: Plate;
    plateStyle: BuildPlateStyle;
    objects: PlateObject[];
    selected: string | null;
    layFlat: boolean;
    preview: PlatePreview;
    overlapping: Set<string>;
}) {
    const colors = useThemeColors();
    const selectedColor = useMemo(() => rgb(colors.primary), [colors.primary]);
    const [dragging, setDragging] = useState(false);
    const fit = fitCamera({ x: plate.x, y: plate.y, z: Math.min(plate.z, 80) }, 40);

    return (
        <Canvas
            frameloop="demand"
            dpr={[1, 2]}
            resize={{ offsetSize: true }}
            camera={{ position: [0, fit.distance * 0.6, fit.distance * 0.68], fov: 40, near: 1, far: 20000 }}
            onPointerMissed={() => handlers.onSelect(null)}
            style={{ cursor: layFlat ? 'crosshair' : undefined }}
        >
            <ambientLight intensity={0.85} />
            <hemisphereLight args={['#ffffff', '#444444', 0.6]} />
            <directionalLight position={[plate.x, plate.z * 2, plate.y]} intensity={1.6} />
            <directionalLight position={[-plate.x, plate.z, -plate.y]} intensity={0.5} />
            {plateStyle === 'none' ? (
                <Grid
                    args={[plate.x, plate.y]}
                    cellSize={10}
                    cellThickness={0.6}
                    cellColor={colors.border}
                    sectionSize={50}
                    sectionThickness={1}
                    sectionColor={colors.muted}
                    fadeDistance={Math.hypot(plate.x, plate.y) * 3}
                />
            ) : (
                <BuildPlate size={plate} position={[0, 0, 0]} style={plateStyle} />
            )}
            <group rotation-x={-Math.PI / 2} position={[-plate.x / 2, 0, plate.y / 2]}>
                {objects.map((o) => (
                    <PlateMesh
                        key={o.id}
                        o={o}
                        plate={plate}
                        selected={o.id === selected}
                        layFlat={layFlat}
                        color={selectedColor}
                        preview={preview}
                        others={objects}
                        overlapping={overlapping.has(o.id)}
                        dragging={dragging}
                        setDragging={setDragging}
                        {...handlers}
                    />
                ))}
                <Skirt objects={objects} preview={preview} />
            </group>
            <OrbitControls
                makeDefault
                enabled={!dragging}
                target={[0, 0, 0]}
                enableDamping
                dampingFactor={0.12}
                maxPolarAngle={Math.PI / 2.05}
                minDistance={20}
                maxDistance={fit.distance * 4}
            />
        </Canvas>
    );
}
