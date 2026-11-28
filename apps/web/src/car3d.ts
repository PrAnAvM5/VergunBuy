/**
 * The 3D car for the carport view: a simple body per body type (carShapes.ts), built from a side
 * profile. Generic shapes, not any maker's model.
 */
import type { Car } from "@vergunbuy/engine";
import * as THREE from "three";
import { CAR_SHAPES, type CarShape } from "./carShapes.ts";

/** A side profile (u along the length, front at -l/2; v up) extruded across the width. */
function slab(profile: [number, number][], width: number, bevel = 0): THREE.BufferGeometry {
  const shape = new THREE.Shape(profile.map(([u, v]) => new THREE.Vector2(u, v)));
  const depth = Math.max(0.01, width - 2 * bevel);
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: bevel > 0,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: 3,
    curveSegments: 6,
  });
  geo.translate(0, 0, -depth / 2);
  // Extrusion along z → across the car (x); profile u → along the car (z, front at -z).
  geo.rotateY(-Math.PI / 2);
  geo.computeVertexNormals();
  return geo;
}

/**
 * The car in model space: body centre at the origin on the ground, front towards -z.
 * paint: null for the body type's own colour. The reversing light is named "rev".
 */
export function makeCar(car: Car, shape: CarShape, paint: number | null = null): THREE.Group {
  const b = CAR_SHAPES[shape];
  const g = new THREE.Group();
  const w = car.w;
  const l = car.l;
  const H = b.heightM;
  const belt = b.beltM;
  const R = b.wheelR;
  const at = (f: number) => -l / 2 + f * l;
  const body = new THREE.MeshStandardMaterial({
    color: paint ?? b.paint,
    metalness: 0.45,
    roughness: 0.32,
  });
  const glass = new THREE.MeshStandardMaterial({
    color: 0x101820,
    metalness: 0.6,
    roughness: 0.12,
    envMapIntensity: 0.45,
  });
  const trim = new THREE.MeshStandardMaterial({ color: 0x1c1e22, metalness: 0.1, roughness: 0.7 });
  const tyre = new THREE.MeshStandardMaterial({ color: 0x151618, roughness: 0.92 });
  const rim = new THREE.MeshStandardMaterial({ color: 0xc7ccd2, metalness: 0.95, roughness: 0.25 });
  const head = new THREE.MeshStandardMaterial({
    color: 0xf6f3e8,
    emissive: 0x77746a,
    roughness: 0.2,
  });
  const tail = new THREE.MeshStandardMaterial({
    color: 0xa3201a,
    emissive: 0x4a0906,
    roughness: 0.3,
  });
  const plate = new THREE.MeshStandardMaterial({ color: 0xf2c51c, roughness: 0.5 });
  const rev = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0 });
  const add = (geo: THREE.BufferGeometry, m: THREE.Material, x = 0, y = 0, z = 0) => {
    const mesh = new THREE.Mesh(geo, m);
    mesh.position.set(x, y, z);
    mesh.castShadow = true;
    g.add(mesh);
    return mesh;
  };

  // Lower body: rounded bumper, bonnet rising to the windscreen, belt line, boot or tail.
  const low = R * 1.05;
  const nose = Math.min(0.34, l * 0.075);
  const lower: [number, number][] = [
    [at(0) + 0.1, low],
    [at(0) + 0.02, low + 0.08],
    [at(0), low + 0.2],
    [at(0) + 0.03, belt - 0.16],
    [at(0) + nose * 0.5, belt - 0.09],
    [at(0) + nose, belt - 0.06],
    [at(b.screen), belt],
    [at(b.rearFoot), belt + (b.boot ? 0.02 : 0)],
    ...(b.boot ? ([[at(b.boot) - 0.05, belt - 0.01]] as [number, number][]) : []),
    [at(1) - 0.02, belt - 0.07],
    [at(1), belt - 0.16],
    [at(1) - 0.01, low + 0.18],
    [at(1) - 0.04, low + 0.07],
    [at(1) - 0.12, low],
  ];
  add(slab(lower, w - 0.04, 0.06), body);
  // Dark sills along the bottom and bumper inserts front and back.
  add(new THREE.BoxGeometry(w - 0.02, 0.07, l * 0.9), trim, 0, low + 0.025, 0);
  add(new THREE.BoxGeometry(w * 0.86, 0.09, 0.06), trim, 0, low + 0.1, at(0) - 0.02);
  add(new THREE.BoxGeometry(w * 0.86, 0.09, 0.06), trim, 0, low + 0.1, at(1) + 0.02);
  // Wheel arches: dark discs just proud of the body sides, the tyre in front of them.
  const rear = l / 2 - car.ro;
  // Wheelbase as the route planner takes it (0.6 of the length, see carOf).
  const front = rear - 0.6 * l;
  const archGeo = new THREE.CylinderGeometry(
    R + 0.07,
    R + 0.07,
    w - 0.015,
    26,
    1,
    false,
    0,
    Math.PI,
  );
  archGeo.rotateZ(Math.PI / 2);
  for (const z of [front, rear]) add(archGeo, trim, 0, R, z);

  // Cabin: glass all round, the roof slab on top.
  const roofH = H - 0.06;
  const cabin: [number, number][] = [
    [at(b.screen), belt],
    [at(b.roofFront), roofH],
    [at(b.roofEnd), roofH],
    [at(b.rearFoot), belt],
  ];
  add(slab(cabin, w * 0.84, 0.02), glass);
  const roof: [number, number][] = [
    [at(b.roofFront) - 0.03, roofH - 0.02],
    [at(b.roofFront) + 0.08, H],
    [at(b.roofEnd) - 0.08, H],
    [at(b.roofEnd) + 0.03, roofH - 0.02],
  ];
  add(slab(roof, w * 0.88, 0.03), body);
  // Pillars between the side windows (B pillar) in the body colour.
  const bz = at((b.roofFront + Math.min(b.roofEnd, b.glassTo ?? 1)) / 2);
  add(new THREE.BoxGeometry(w * 0.86, roofH - belt, 0.09), body, 0, (roofH + belt) / 2, bz);
  if (b.glassTo !== undefined) {
    // Panel van: the load area's sides are body colour.
    const panel: [number, number][] = [
      [at(b.glassTo), belt - 0.01],
      [at(b.glassTo), roofH],
      [at(b.roofEnd), roofH],
      [at(b.rearFoot), belt - 0.01],
    ];
    add(slab(panel, w * 0.88), body);
  }
  if (b.rails)
    for (const sx of [-1, 1])
      add(
        new THREE.BoxGeometry(0.04, 0.05, (b.roofEnd - b.roofFront) * l * 0.85),
        trim,
        sx * w * 0.36,
        H + 0.025,
        at((b.roofFront + b.roofEnd) / 2),
      );
  // Mirrors.
  for (const sx of [-1, 1])
    add(
      new THREE.BoxGeometry(0.17, 0.11, 0.09),
      body,
      sx * (w / 2 + 0.05),
      belt + 0.07,
      at(b.screen) + 0.12,
    );

  // Lights, grille and the yellow number plates.
  for (const sx of [-1, 1]) {
    add(new THREE.BoxGeometry(w * 0.24, 0.08, 0.05), head, sx * w * 0.3, belt - 0.17, at(0) - 0.04);
    add(new THREE.BoxGeometry(w * 0.2, 0.09, 0.05), tail, sx * w * 0.33, belt - 0.15, at(1) + 0.04);
  }
  add(new THREE.BoxGeometry(w * 0.34, 0.1, 0.05), trim, 0, belt - 0.2, at(0) - 0.035);
  add(new THREE.BoxGeometry(0.52, 0.11, 0.02), plate, 0, low + 0.24, at(0) - 0.05);
  add(new THREE.BoxGeometry(0.52, 0.11, 0.02), plate, 0, belt - 0.28, at(1) + 0.05);
  const rl = add(new THREE.BoxGeometry(w * 0.16, 0.05, 0.05), rev, 0, belt - 0.14, at(1) + 0.045);
  rl.name = "rev";

  // Wheels: tyre, rim and hub.
  const tyreGeo = new THREE.CylinderGeometry(R, R, 0.22, 28);
  tyreGeo.rotateZ(Math.PI / 2);
  const rimGeo = new THREE.CylinderGeometry(R * 0.64, R * 0.64, 0.226, 20);
  rimGeo.rotateZ(Math.PI / 2);
  const hubGeo = new THREE.CylinderGeometry(R * 0.18, R * 0.18, 0.232, 10);
  hubGeo.rotateZ(Math.PI / 2);
  for (const z of [front, rear])
    for (const sx of [-1, 1]) {
      add(tyreGeo, tyre, sx * (w / 2 - 0.11), R, z);
      add(rimGeo, rim, sx * (w / 2 - 0.107), R, z);
      add(hubGeo, trim, sx * (w / 2 - 0.105), R, z);
    }
  return g;
}
