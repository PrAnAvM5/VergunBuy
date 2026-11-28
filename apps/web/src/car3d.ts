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
 * The reversing light is named "rev".
 */
export function makeCar(car: Car, shape: CarShape, paint: number): THREE.Group {
  const b = CAR_SHAPES[shape];
  const g = new THREE.Group();
  const w = car.w;
  const l = car.l;
  const H = b.heightM;
  const belt = b.beltM;
  const R = b.wheelR;
  const at = (f: number) => -l / 2 + f * l;
  const body = new THREE.MeshLambertMaterial({ color: paint });
  const glass = new THREE.MeshPhongMaterial({ color: 0x1e2731, shininess: 90, specular: 0x8899aa });
  const trim = new THREE.MeshLambertMaterial({ color: 0x24262a });
  const tyre = new THREE.MeshLambertMaterial({ color: 0x18191b });
  const rim = new THREE.MeshLambertMaterial({ color: 0xb9bdc2 });
  const head = new THREE.MeshBasicMaterial({ color: 0xf4f1e4 });
  const tail = new THREE.MeshBasicMaterial({ color: 0xb3261e });
  const rev = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0 });
  const add = (geo: THREE.BufferGeometry, m: THREE.Material, x = 0, y = 0, z = 0) => {
    const mesh = new THREE.Mesh(geo, m);
    mesh.position.set(x, y, z);
    g.add(mesh);
    return mesh;
  };

  // Lower body: bumper, bonnet, belt line, boot or tail.
  const low = R * 1.05;
  const nose = Math.min(0.32, l * 0.07);
  const lower: [number, number][] = [
    [at(0) + 0.06, low],
    [at(0), low + 0.12],
    [at(0) + 0.02, belt - 0.2],
    [at(0) + nose, belt - 0.06],
    [at(b.screen), belt],
    [at(b.boot ? b.rearFoot : b.rearFoot), belt + (b.boot ? 0.02 : 0)],
    ...(b.boot ? ([[at(b.boot), belt - 0.02]] as [number, number][]) : []),
    [at(1), belt - 0.08],
    [at(1) - 0.02, low + 0.12],
    [at(1) - 0.07, low],
  ];
  add(slab(lower, w - 0.04, 0.05), body);
  // Dark sill and bumper strips.
  add(new THREE.BoxGeometry(w - 0.03, 0.08, l * 0.97), trim, 0, low + 0.03, 0);

  // Cabin: glass all round, a roof slab, pillars implied by the inset glass.
  const roofH = H - 0.06;
  const cabin: [number, number][] = [
    [at(b.screen), belt],
    [at(b.roofFront), roofH],
    [at(b.roofEnd), roofH],
    [at(b.rearFoot), belt],
  ];
  add(slab(cabin, w * 0.86), glass);
  const roof: [number, number][] = [
    [at(b.roofFront) - 0.04, roofH - 0.02],
    [at(b.roofFront) + 0.05, H],
    [at(b.roofEnd) - 0.05, H],
    [at(b.roofEnd) + 0.04, roofH - 0.02],
  ];
  add(slab(roof, w * 0.9, 0.02), body);
  if (b.glassTo !== undefined) {
    // Panel van: the load area's sides are body colour.
    const panel: [number, number][] = [
      [at(b.glassTo), belt - 0.01],
      [at(b.glassTo), roofH],
      [at(b.roofEnd), roofH],
      [at(b.rearFoot), belt - 0.01],
    ];
    add(slab(panel, w * 0.9), body);
  }
  // Mirrors.
  for (const s of [-1, 1])
    add(
      new THREE.BoxGeometry(0.16, 0.1, 0.08),
      body,
      s * (w / 2 + 0.06),
      belt + 0.06,
      at(b.screen) + 0.12,
    );

  // Lights.
  for (const s of [-1, 1]) {
    add(new THREE.BoxGeometry(w * 0.22, 0.09, 0.06), head, s * w * 0.3, belt - 0.23, at(0) - 0.03);
    add(new THREE.BoxGeometry(w * 0.18, 0.1, 0.06), tail, s * w * 0.33, belt - 0.15, at(1) + 0.035);
  }
  const rl = add(new THREE.BoxGeometry(w * 0.3, 0.06, 0.06), rev, 0, belt - 0.27, at(1) + 0.03);
  rl.name = "rev";

  // Wheels: tyre and rim, front axle by the front overhang, rear axle from the planner's car.
  const tyreGeo = new THREE.CylinderGeometry(R, R, 0.22, 22);
  tyreGeo.rotateZ(Math.PI / 2);
  const rimGeo = new THREE.CylinderGeometry(R * 0.62, R * 0.62, 0.225, 16);
  rimGeo.rotateZ(Math.PI / 2);
  const rear = l / 2 - car.ro;
  // Wheelbase as the route planner takes it (0.6 of the length, see carOf).
  const front = rear - 0.6 * l;
  for (const z of [front, rear])
    for (const s of [-1, 1]) {
      add(tyreGeo, tyre, s * (w / 2 - 0.11), R, z);
      add(rimGeo, rim, s * (w / 2 - 0.105), R, z);
    }
  return g;
}
