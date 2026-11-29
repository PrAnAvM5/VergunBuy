/**
 * Workspace 3D view, built only from registry data:
 *  - buildings from 3D BAG LoD 2.2 faces (real roof shapes); if missing, the BAG footprint
 *    extruded to its measured height (or 3 m, marked as assumed in the Inspector);
 *  - the plot and nearby public areas as ground: the road at 0, pavements, verges and the plot a
 *    kerb higher, the measured kerb along the road in front (lowered stretches with a ramp);
 *  - registered street trees, lamp posts and the laser scan's objects on and around the plot
 *    (plants green, solid things grey); objects the person removed are left out.
 * Same frame as the 2D plan: street at the front. three.js is loaded only when this view opens.
 */
import { smoothedPieces } from "./plotLine.ts";
import type { Building, PlotContext } from "@vergunbuy/data";
import { polyToLocal, toLocal, type Point, type Polygon } from "@vergunbuy/engine";
import * as THREE from "three";
import { isOtherHomeOnParcel } from "./format.ts";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";

export interface SceneHandle {
  dispose(): void;
  /** The live scene: objects added to it are drawn from the next frame on. */
  scene: THREE.Scene;
  /** Leaves out the scanned objects with these ids (the person marked them as removed). */
  setRemoved(ids: ReadonlySet<string>): void;
  /** Leaves out the fence and hedge pieces where the car crosses the plot line (plan points). */
  setCrossing(points: readonly Point[]): void;
  /** Ground height at a plan point: the road is lower than pavements and the plot. */
  groundAt(x: number, y: number): number;
}

/** Pavements, verges and gardens stand a kerb above the road. */
export const KERB_Y = 0.12;

function insideRing(ring: [number, number][], x: number, y: number): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i]!;
    const [xj, yj] = ring[j]!;
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

// Local plan (x, y) and height h → three.js (X = x, Y = h, Z = -y), so the street faces the camera.
const v3 = (x: number, y: number, h: number) => new THREE.Vector3(x, h, -y);

function faceGeometry(
  ctx: PlotContext,
  ring: [number, number, number][],
): THREE.BufferGeometry | undefined {
  if (ring.length < 3) return undefined;
  const pts = ring.map(([x, y, h]) => {
    const [lx, ly] = toLocal(ctx.frame, [x, y]);
    return v3(lx, ly, h);
  });
  // Newell normal → drop the dominant axis → triangulate in 2D.
  const n = new THREE.Vector3();
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i]!;
    const b = pts[(i + 1) % pts.length]!;
    n.x += (a.y - b.y) * (a.z + b.z);
    n.y += (a.z - b.z) * (a.x + b.x);
    n.z += (a.x - b.x) * (a.y + b.y);
  }
  const ax = Math.abs(n.x);
  const ay = Math.abs(n.y);
  const az = Math.abs(n.z);
  const flat = pts.map((p) =>
    ax >= ay && ax >= az
      ? new THREE.Vector2(p.y, p.z)
      : ay >= az
        ? new THREE.Vector2(p.x, p.z)
        : new THREE.Vector2(p.x, p.y),
  );
  const tris = THREE.ShapeUtils.triangulateShape(flat, []);
  if (!tris.length) return undefined;
  const g = new THREE.BufferGeometry().setFromPoints(pts);
  g.setIndex(tris.flat());
  g.computeVertexNormals();
  return g;
}

/** A ground surface raised to a height (pavement, verge), with its sides showing as a kerb. */
function raisedShape(
  ctx: PlotContext,
  poly: Polygon,
  h: number,
  material: THREE.Material,
): THREE.Mesh {
  const local = polyToLocal(ctx.frame, poly);
  const shape = new THREE.Shape(local.map(([x, yy]) => new THREE.Vector2(x, yy)));
  const geo = new THREE.ExtrudeGeometry(shape, { depth: h, bevelEnabled: false });
  geo.rotateX(-Math.PI / 2);
  const mesh = new THREE.Mesh(geo, material);
  mesh.userData.ground = true;
  return mesh;
}

function groundShape(
  ctx: PlotContext,
  poly: Polygon,
  y: number,
  material: THREE.Material,
): THREE.Mesh {
  const local = polyToLocal(ctx.frame, poly);
  const shape = new THREE.Shape(local.map(([x, yy]) => new THREE.Vector2(x, yy)));
  const geo = new THREE.ShapeGeometry(shape);
  geo.rotateX(-Math.PI / 2);
  const mesh = new THREE.Mesh(geo, material);
  mesh.position.y = y;
  return mesh;
}

function buildingObject(
  ctx: PlotContext,
  b: Building,
  roof: THREE.Material,
  wall: THREE.Material,
): THREE.Object3D {
  const mesh = b.heights?.mesh;
  const group = new THREE.Group();
  if (mesh && mesh.faces.length) {
    for (const f of mesh.faces) {
      if (f.kind === "ground") continue;
      const g = faceGeometry(ctx, f.ring);
      if (g) group.add(new THREE.Mesh(g, f.kind === "roof" ? roof : wall));
    }
    if (group.children.length) return group;
  }
  // Fallback: extrude the footprint to the measured height (or 3 m).
  const local = polyToLocal(ctx.frame, b.outline);
  const shape = new THREE.Shape(local.map(([x, y]) => new THREE.Vector2(x, y)));
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: b.heights?.heightM ?? 3,
    bevelEnabled: false,
  });
  geo.rotateX(-Math.PI / 2);
  group.add(new THREE.Mesh(geo, wall));
  return group;
}

/** True when the browser can create a WebGL context. */
export function webglAvailable(): boolean {
  try {
    const c = document.createElement("canvas");
    return !!(c.getContext("webgl2") ?? c.getContext("webgl"));
  } catch {
    return false;
  }
}

/** One odd building (e.g. a broken roof face) must not take down the whole scene. */
function safeBuilding(
  ctx: PlotContext,
  b: Building,
  roof: THREE.Material,
  wall: THREE.Material,
): THREE.Object3D | undefined {
  try {
    return buildingObject(ctx, b, roof, wall);
  } catch (err) {
    console.warn("3D: skipped building", b.id, err);
    return undefined;
  }
}

export function mountScene(
  el: HTMLElement,
  ctx: PlotContext,
  removed: ReadonlySet<string> = new Set(),
): SceneHandle {
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
  // Film-like tone mapping and soft sun shadows.
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.15;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  el.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color("#dde6ee");
  // Reflections for the shiny materials (the car's paint and glass).
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envMap = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environment = envMap;
  scene.environmentIntensity = 0.6;
  scene.add(new THREE.HemisphereLight(0xf4f7ff, 0x7d7566, 0.85));
  const sun = new THREE.DirectionalLight(0xfff4e2, 1.6);
  scene.add(sun, sun.target);

  const L = ctx.layout;
  const cx = (L.plot.minX + L.plot.maxX) / 2;
  const cy = (L.plot.minY + L.plot.maxY) / 2;
  const size = Math.max(L.plotWidthM, L.plotDepthM, 20);
  const range = size * 0.9 + 15;
  const inRange = (poly: Polygon) =>
    polyToLocal(ctx.frame, poly).some(
      ([x, y]) => Math.abs(x - cx) < range && Math.abs(y - cy) < range,
    );

  // The sun from the south-west, high; its shadows cover the plot and its surroundings.
  sun.position.set(cx - 30, 55, -cy + 35);
  sun.target.position.set(cx, 0, -cy);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.camera.left = -range;
  sun.shadow.camera.right = range;
  sun.shadow.camera.top = range;
  sun.shadow.camera.bottom = -range;
  sun.shadow.camera.near = 1;
  sun.shadow.camera.far = 200;
  sun.shadow.bias = -0.0015;
  sun.shadow.normalBias = 0.06;
  scene.fog = new THREE.Fog("#dde6ee", range * 1.4, range * 3.2);

  const base = new THREE.Mesh(
    new THREE.PlaneGeometry(range * 2.4, range * 2.4),
    new THREE.MeshLambertMaterial({ color: "#d6d3cb" }),
  );
  base.rotation.x = -Math.PI / 2;
  base.position.set(cx, -0.03, -cy);
  scene.add(base);

  const mats = {
    road: new THREE.MeshLambertMaterial({ color: "#7d7f83" }),
    path: new THREE.MeshLambertMaterial({ color: "#b9b1a2" }),
    green: new THREE.MeshLambertMaterial({ color: "#8fbf6f" }),
    kerb: new THREE.MeshLambertMaterial({ color: "#e1ded6" }),
    kerbLow: new THREE.MeshLambertMaterial({ color: "#e8c35a" }),
    solid: new THREE.MeshLambertMaterial({ color: "#8d9095" }),
    shrub: new THREE.MeshLambertMaterial({ color: "#7fae4a", transparent: true, opacity: 0.9 }),
    unclear: new THREE.MeshLambertMaterial({ color: "#d9a520", transparent: true, opacity: 0.85 }),
    water: new THREE.MeshLambertMaterial({ color: "#8fbfe6" }),
    exit: new THREE.MeshLambertMaterial({ color: "#f2b134" }),
    plot: new THREE.MeshLambertMaterial({ color: "#f7f5ef" }),
    houseRoof: new THREE.MeshLambertMaterial({ color: "#a2513b", side: THREE.DoubleSide }),
    houseWall: new THREE.MeshLambertMaterial({ color: "#f1ebe0", side: THREE.DoubleSide }),
    outRoof: new THREE.MeshLambertMaterial({ color: "#7d6fd6", side: THREE.DoubleSide }),
    outWall: new THREE.MeshLambertMaterial({ color: "#d9d3f5", side: THREE.DoubleSide }),
    otherRoof: new THREE.MeshLambertMaterial({ color: "#2a9d8f", side: THREE.DoubleSide }),
    otherWall: new THREE.MeshLambertMaterial({ color: "#bfe3de", side: THREE.DoubleSide }),
    nbRoof: new THREE.MeshLambertMaterial({ color: "#9a958c", side: THREE.DoubleSide }),
    nbWall: new THREE.MeshLambertMaterial({ color: "#d8d4cc", side: THREE.DoubleSide }),
    trunk: new THREE.MeshLambertMaterial({ color: "#6b4f35" }),
    crown: new THREE.MeshLambertMaterial({ color: "#4d8f3f", transparent: true, opacity: 0.9 }),
    obstacle: new THREE.MeshLambertMaterial({ color: "#d9a520", transparent: true, opacity: 0.85 }),
    overhang: new THREE.MeshLambertMaterial({ color: "#8a7fd6", transparent: true, opacity: 0.55 }),
  };

  // Roads and water lie low; pavements, squares and verges a kerb higher; a registered exit is a
  // yellow ramp between the two.
  const roads: [number, number][][] = [];
  for (const a of ctx.publicAreas ?? []) {
    if (!inRange(a.outline)) continue;
    const isExit = ctx.exits.some((e) => e.id === a.id);
    if (isExit) scene.add(groundShape(ctx, a.outline, KERB_Y / 2, mats.exit));
    else if (a.kind === "road" || a.kind === "water") {
      scene.add(
        groundShape(
          ctx,
          a.outline,
          a.kind === "water" ? -0.05 : 0.004,
          a.kind === "water" ? mats.water : mats.road,
        ),
      );
      if (a.kind === "road") roads.push(polyToLocal(ctx.frame, a.outline));
    } else
      scene.add(
        raisedShape(
          ctx,
          a.outline,
          a.kind === "green" ? KERB_Y + 0.004 : KERB_Y,
          a.kind === "green" ? mats.green : mats.path,
        ),
      );
  }
  // Registered planting near the plot (verges, borders) as green patches.
  for (const v of ctx.otherVegetation ?? [])
    if (v.outline && inRange(v.outline))
      scene.add(groundShape(ctx, v.outline, KERB_Y + 0.008, mats.green));
  scene.add(groundShape(ctx, ctx.plot.outline, KERB_Y + 0.006, mats.plot));
  // Registered structures: a pool as water with a low rim, a canopy as a thin roof on four posts.
  {
    const water = new THREE.MeshLambertMaterial({ color: "#4fb3d9", side: THREE.DoubleSide });
    const rim = new THREE.MeshLambertMaterial({ color: "#e8e4dc", side: THREE.DoubleSide });
    const roof = new THREE.MeshLambertMaterial({
      color: "#b9b4aa",
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.85,
    });
    for (const st of ctx.structures) {
      if (!inRange(st.outline)) continue;
      const local = polyToLocal(ctx.frame, st.outline);
      if (st.type === "overkapping") {
        const H = 2.4;
        const shape = new THREE.Shape(local.map(([x, y]) => new THREE.Vector2(x, y)));
        const slab = new THREE.ExtrudeGeometry(shape, { depth: 0.12, bevelEnabled: false });
        slab.rotateX(-Math.PI / 2);
        const m = new THREE.Mesh(slab, roof);
        m.position.y = KERB_Y + H;
        scene.add(m);
        const xs = local.map((p) => p[0]);
        const ys = local.map((p) => p[1]);
        // Posts at the corners of the outline (the four outermost points).
        const corners = [
          local.reduce((a, b) => (b[0] + b[1] < a[0] + a[1] ? b : a)),
          local.reduce((a, b) => (b[0] - b[1] > a[0] - a[1] ? b : a)),
          local.reduce((a, b) => (b[0] + b[1] > a[0] + a[1] ? b : a)),
          local.reduce((a, b) => (b[1] - b[0] > a[1] - a[0] ? b : a)),
        ];
        if (Math.max(...xs) - Math.min(...xs) > 0.5 && Math.max(...ys) - Math.min(...ys) > 0.5)
          for (const [x, y] of corners) {
            const post = new THREE.Mesh(new THREE.BoxGeometry(0.1, H, 0.1), roof);
            post.position.copy(v3(x, y, KERB_Y + H / 2));
            scene.add(post);
          }
      } else {
        // Pool or other structure: a low rim, water (or a flat top) just below it.
        const shape = new THREE.Shape(local.map(([x, y]) => new THREE.Vector2(x, y)));
        const edge = new THREE.ExtrudeGeometry(shape, { depth: 0.15, bevelEnabled: false });
        edge.rotateX(-Math.PI / 2);
        const e = new THREE.Mesh(edge, rim);
        e.position.y = KERB_Y;
        scene.add(e);
        const top = groundShape(
          ctx,
          st.outline,
          KERB_Y + 0.152,
          st.type === "bassin" ? water : rim,
        );
        scene.add(top);
      }
    }
  }
  const plotLocal = polyToLocal(ctx.frame, ctx.plot.outline);
  const groundAt = (x: number, y: number) =>
    !insideRing(plotLocal, x, y) && roads.some((r) => insideRing(r, x, y)) ? 0 : KERB_Y;

  // The kerb along the road in front, as the laser measured it: raised stones at their height,
  // lowered stretches low and yellow with a ramp up from the road.
  if (ctx.kerb) {
    const ramp = new THREE.MeshLambertMaterial({ color: "#a9a59c" });
    for (const k of ctx.kerb.windows) {
      const [ax, ay] = toLocal(ctx.frame, k.a);
      const [bx, by] = toLocal(ctx.frame, k.b);
      const len = Math.hypot(bx - ax, by - ay);
      if (len < 0.05) continue;
      const lowered = k.state === "lowered" || !!k.flush;
      const h = lowered ? 0.03 : Math.min(0.22, Math.max(0.08, k.stepM ?? KERB_Y));
      const stone = new THREE.Mesh(
        new THREE.BoxGeometry(len + 0.01, h, 0.14),
        lowered ? mats.kerbLow : mats.kerb,
      );
      const mx = (ax + bx) / 2;
      const my = (ay + by) / 2;
      const ang = Math.atan2(by - ay, bx - ax);
      stone.position.copy(v3(mx, my, h / 2));
      stone.rotation.y = ang;
      scene.add(stone);
      if (lowered) {
        // Ramp on the road side (away from the plot centre).
        const nx = -(by - ay) / len;
        const ny = (bx - ax) / len;
        const side = (cx - mx) * nx + (cy - my) * ny > 0 ? -1 : 1;
        const w = 0.45;
        const geo = new THREE.BufferGeometry();
        const hw = len / 2 + 0.005;
        const ux = (bx - ax) / len;
        const uy = (by - ay) / len;
        const P = (along: number, out: number, z: number) =>
          v3(mx + ux * along + nx * side * out, my + uy * along + ny * side * out, z);
        const pts = [
          P(-hw, 0.07, KERB_Y),
          P(hw, 0.07, KERB_Y),
          P(hw, 0.07 + w, 0.005),
          P(-hw, 0.07 + w, 0.005),
        ];
        geo.setFromPoints(pts);
        geo.setIndex([0, 1, 2, 0, 2, 3, 0, 2, 1, 0, 3, 2]);
        geo.computeVertexNormals();
        scene.add(new THREE.Mesh(geo, ramp));
      }
    }
  }
  // Plot boundary as a dark line.
  const boundary = polyToLocal(ctx.frame, ctx.plot.outline).map(([x, y]) =>
    v3(x, y, KERB_Y + 0.04),
  );
  boundary.push(boundary[0]!.clone());
  scene.add(
    new THREE.Line(
      new THREE.BufferGeometry().setFromPoints(boundary),
      new THREE.LineBasicMaterial({ color: "#1d1f24" }),
    ),
  );

  const add = (o: THREE.Object3D | undefined) => o && scene.add(o);
  for (const b of ctx.house) add(safeBuilding(ctx, b, mats.houseRoof, mats.houseWall));
  for (const b of ctx.outbuildings) add(safeBuilding(ctx, b, mats.outRoof, mats.outWall));
  for (const b of ctx.neighbours)
    if (inRange(b.outline))
      add(
        isOtherHomeOnParcel(b)
          ? safeBuilding(ctx, b, mats.otherRoof, mats.otherWall)
          : safeBuilding(ctx, b, mats.nbRoof, mats.nbWall),
      );
  // Objects from the height scan as columns of their measured height, by what they are made of:
  // tree crowns green, shrubs light green, solid things grey, unclear amber, a neighbour's
  // overhanging tree violet. Objects the person removed are left out.
  const obsGroup = new THREE.Group();
  scene.add(obsGroup);
  const columns = (cells: (readonly [Point, number])[], mat: THREE.Material, res: number) => {
    if (!cells.length) return;
    const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(res, 1, res), mat, cells.length);
    const mx = new THREE.Matrix4();
    cells.forEach(([p, h], i) => {
      const [x, y] = toLocal(ctx.frame, p);
      const hh = Math.max(h, 0.2);
      mx.makeScale(1, hh, 1).setPosition(v3(x, y, KERB_Y + hh / 2));
      mesh.setMatrixAt(i, mx);
    });
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    obsGroup.add(mesh);
  };
  const buildObstacles = (gone: ReadonlySet<string>) => {
    for (const c of obsGroup.children) if (c instanceof THREE.Mesh) c.geometry.dispose();
    obsGroup.clear();
    if (!ctx.obstacles) return;
    const res = ctx.obstacles.res;
    const all = ctx.obstacles.obstacles
      .filter((o) => !gone.has(o.id))
      .flatMap((o) =>
        o.cells.map((p, i) => ({
          p,
          h: o.cellHeights[i] ?? 1,
          overhang: o.kind === "overhang",
          m: o.cellMaterials?.[i] ?? o.material ?? null,
        })),
      );
    const pick = (f: (c: (typeof all)[number]) => boolean) =>
      all.filter(f).map((c) => [c.p, c.h] as const);
    columns(
      pick((c) => c.overhang),
      mats.overhang,
      res,
    );
    columns(
      pick((c) => !c.overhang && c.m === "solid"),
      mats.solid,
      res,
    );
    columns(
      pick((c) => !c.overhang && c.m !== "solid" && c.h >= 2.5),
      mats.crown,
      res,
    );
    columns(
      pick((c) => !c.overhang && c.m === "plant" && c.h < 2.5),
      mats.shrub,
      res,
    );
    columns(
      pick((c) => !c.overhang && c.m !== "solid" && c.m !== "plant" && c.h < 2.5),
      mats.unclear,
      res,
    );
  };
  buildObstacles(removed);
  // What the scan found on public ground just outside the plot (verge planting, street furniture).
  {
    const out = (ctx.boundary?.outside ?? []).filter((c) => {
      const [x, y] = toLocal(ctx.frame, c.at);
      return Math.abs(x - cx) < range && Math.abs(y - cy) < range;
    });
    const res = ctx.obstacles?.res ?? 0.5;
    const outGroup = new THREE.Group();
    const col = (list: typeof out, mat: THREE.Material) => {
      if (!list.length) return;
      const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(res, 1, res), mat, list.length);
      const mx = new THREE.Matrix4();
      list.forEach((c, i) => {
        const [x, y] = toLocal(ctx.frame, c.at);
        const hh = Math.max(c.heightM, 0.2);
        mx.makeScale(1, hh, 1).setPosition(v3(x, y, KERB_Y + hh / 2));
        mesh.setMatrixAt(i, mx);
      });
      outGroup.add(mesh);
    };
    col(
      out.filter((c) => c.material === "solid"),
      mats.solid,
    );
    col(
      out.filter((c) => c.material !== "solid" && c.heightM >= 2.5),
      mats.crown,
    );
    col(
      out.filter((c) => c.material !== "solid" && c.heightM < 2.5),
      mats.shrub,
    );
    scene.add(outGroup);
  }
  for (const t of ctx.trees ?? []) {
    const [x, y] = toLocal(ctx.frame, t.at);
    if (Math.abs(x - cx) > range || Math.abs(y - cy) > range) continue;
    const r = t.crownM / 2;
    const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.2, 3.2, 8), mats.trunk);
    trunk.position.copy(v3(x, y, KERB_Y + 1.6));
    scene.add(trunk);
    // A lumpy crown: three overlapping blobs.
    for (const [dx, dy, dz, k] of [
      [0, 0, 0, 1],
      [r * 0.45, r * 0.2, -r * 0.25, 0.7],
      [-r * 0.35, -r * 0.3, -r * 0.15, 0.75],
    ] as const) {
      const blob = new THREE.Mesh(new THREE.IcosahedronGeometry(r * k, 1), mats.crown);
      blob.position.copy(v3(x + dx, y + dy, KERB_Y + 3 + r - 0.4 + dz));
      scene.add(blob);
    }
  }

  const lineGroup = new THREE.Group();
  // The car's way across the plot line: pieces within reach of it are not drawn (the line is
  // drawn smoothed, and a short gap the car uses could otherwise show as hedge).
  const setCrossing = (pts: readonly Point[]) => {
    for (const m of lineGroup.children) {
      const [ax, ay, bx, by] = m.userData.seg as number[];
      const dx = bx! - ax!;
      const dy = by! - ay!;
      const l2 = dx * dx + dy * dy || 1;
      m.visible = !pts.some(([x, y]) => {
        const t = Math.max(0, Math.min(1, ((x - ax!) * dx + (y - ay!) * dy) / l2));
        return Math.hypot(x - (ax! + t * dx), y - (ay! + t * dy)) < 0.9;
      });
    }
  };
  // What stands on the street side of the plot line: hedges green, fences and walls dark, each
  // piece at its scanned height (at least 0.6 m, so it shows), and exits as a low yellow kerb.
  {
    const hedgeMat = new THREE.MeshLambertMaterial({ color: 0x2f7d32 });
    const wallMat = new THREE.MeshLambertMaterial({ color: 0x3a3a3a });
    const exitMat = new THREE.MeshLambertMaterial({ color: 0xf2b134 });
    scene.add(lineGroup);
    for (const p of smoothedPieces(ctx.boundary?.pieces ?? [])) {
      if (p.side !== "street" || p.state === "open" || p.state === "unknown") continue;
      const [ax, ay] = toLocal(ctx.frame, p.a);
      const [bx, by] = toLocal(ctx.frame, p.b);
      const len = Math.hypot(bx - ax, by - ay);
      if (len < 0.05) continue;
      const exit = p.state === "exit";
      const h = exit ? 0.08 : Math.max(0.6, p.heightM ?? 1);
      const thick = p.state === "hedge" ? 0.6 : exit ? 0.3 : 0.15;
      const m = new THREE.Mesh(
        new THREE.BoxGeometry(len + 0.02, h, thick),
        exit ? exitMat : p.state === "hedge" ? hedgeMat : wallMat,
      );
      m.position.copy(v3((ax + bx) / 2, (ay + by) / 2, KERB_Y + h / 2));
      m.rotation.y = Math.atan2(by - ay, bx - ax);
      m.userData.seg = [ax, ay, bx, by];
      lineGroup.add(m);
    }
  }
  // Lamp posts (5 m, with a head) and other poles and cabinets in the street.
  {
    const poleMat = new THREE.MeshLambertMaterial({ color: 0x4a4f57 });
    const lampMat = new THREE.MeshBasicMaterial({ color: 0xffd23f });
    for (const o of ctx.streetObjects ?? []) {
      const [x, y] = toLocal(ctx.frame, o.at);
      if (Math.abs(x - cx) > range || Math.abs(y - cy) > range) continue;
      if (o.kind === "lamp post") {
        const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.09, 5, 8), poleMat);
        pole.position.copy(v3(x, y, KERB_Y + 2.5));
        const arm = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.06, 0.06), poleMat);
        arm.position.copy(v3(x + 0.3, y, KERB_Y + 4.95));
        const head = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.1, 0.22), lampMat);
        head.position.copy(v3(x + 0.6, y, KERB_Y + 4.88));
        scene.add(pole, arm, head);
      } else if (o.kind.includes("cabinet")) {
        const box = new THREE.Mesh(new THREE.BoxGeometry(0.6, 1.2, 0.35), poleMat);
        box.position.copy(v3(x, y, KERB_Y + 0.6));
        scene.add(box);
      } else {
        const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 2.4, 6), poleMat);
        pole.position.copy(v3(x, y, KERB_Y + 1.2));
        scene.add(pole);
      }
    }
  }

  const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 2000);
  const target = new THREE.Vector3(cx, 2, -cy);
  camera.position.set(cx - size * 0.35, size * 0.75 + 8, -L.plot.minY + size * 0.9 + 8);
  // Shadows: everything standing casts one; the ground only receives.
  scene.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    const flat =
      o.geometry instanceof THREE.ShapeGeometry ||
      o.geometry instanceof THREE.PlaneGeometry ||
      !!o.userData.ground;
    o.receiveShadow = true;
    o.castShadow = !flat;
  });
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.target.copy(target);
  controls.enableDamping = true;
  controls.maxPolarAngle = Math.PI * 0.48;
  controls.update();
  // Development only: lets a test script move the camera.
  if (import.meta.env?.DEV) Object.assign(window, { __view3d: { camera, controls } });

  const resize = () => {
    const w = el.clientWidth || 800;
    const h = Math.round(w * 0.72);
    renderer.setSize(w, h, false);
    renderer.domElement.style.width = "100%";
    renderer.domElement.style.height = "auto";
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  };
  const ro = new ResizeObserver(resize);
  ro.observe(el);
  resize();

  let running = true;
  const loop = () => {
    if (!running) return;
    controls.update();
    renderer.render(scene, camera);
    requestAnimationFrame(loop);
  };
  loop();

  return {
    scene,
    setRemoved: buildObstacles,
    setCrossing,
    groundAt,
    dispose() {
      running = false;
      ro.disconnect();
      controls.dispose();
      renderer.dispose();
      envMap.dispose();
      pmrem.dispose();
      scene.traverse((o) => {
        if (o instanceof THREE.Mesh) o.geometry.dispose();
      });
      el.innerHTML = "";
    },
  };
}
