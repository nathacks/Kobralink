import type { BuildPlateStyle } from '@kobralink/shared';
import { Grid } from '@react-three/drei/core/Grid';
import { OrbitControls } from '@react-three/drei/core/OrbitControls';
import { Canvas, type ThreeEvent } from '@react-three/fiber';
import { useMemo, useRef, useState } from 'react';
import { Plane, type Ray, Vector3 } from 'three';
import { BuildPlate } from '@/components/printer/files/build-plate';
import { useThemeColors } from '@/hooks/use-theme-colors';
import { fitCamera } from '@/lib/scene-fit';
import { bake, outOfPlate, type Plate, type PlateObject } from './plate';

const BAD = '#ef4444';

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
    setDragging: (v: boolean) => void;
}) {
    const { geometry } = bake(o);
    const drag = useRef<{ dx: number; dy: number } | null>(null);
    const plane = useMemo(() => new Plane(new Vector3(0, 1, 0), 0), []);
    const hit = useMemo(() => new Vector3(), []);
    const toPlate = (ray: Ray) =>
        ray.intersectPlane(plane, hit) ? { x: hit.x + plate.x / 2, y: plate.y / 2 - hit.z } : null;
    const bad = outOfPlate(o, plate);

    const down = (e: ThreeEvent<PointerEvent>) => {
        e.stopPropagation();
        if (layFlat && e.face) {
            onLayFlat(o.id, e.face.normal.clone());
            return;
        }
        onSelect(o.id);
        const p = toPlate(e.ray);
        if (!p) return;
        drag.current = { dx: o.x - p.x, dy: o.y - p.y };
        (e.target as Element).setPointerCapture?.(e.pointerId);
        setDragging(true);
    };
    const move = (e: ThreeEvent<PointerEvent>) => {
        if (!drag.current) return;
        e.stopPropagation();
        const p = toPlate(e.ray);
        if (p)
            onMove(o.id, Math.round((p.x + drag.current.dx) * 10) / 10, Math.round((p.y + drag.current.dy) * 10) / 10);
    };
    const up = (e: ThreeEvent<PointerEvent>) => {
        if (!drag.current) return;
        drag.current = null;
        (e.target as Element).releasePointerCapture?.(e.pointerId);
        setDragging(false);
    };

    return (
        <mesh
            geometry={geometry}
            position={[o.x, o.y, 0]}
            onPointerDown={down}
            onPointerMove={move}
            onPointerUp={up}
            onPointerCancel={up}
        >
            <meshStandardMaterial
                color={bad ? BAD : selected ? color : IDLE}
                roughness={0.55}
                metalness={0.05}
                emissive={selected ? color : '#000000'}
                emissiveIntensity={selected ? 0.12 : 0}
            />
        </mesh>
    );
}

export function PlateScene({
    plate,
    plateStyle,
    objects,
    selected,
    layFlat,
    ...handlers
}: Handlers & {
    plate: Plate;
    plateStyle: BuildPlateStyle;
    objects: PlateObject[];
    selected: string | null;
    layFlat: boolean;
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
                        setDragging={setDragging}
                        {...handlers}
                    />
                ))}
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
