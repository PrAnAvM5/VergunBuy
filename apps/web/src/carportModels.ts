/**
 * 3D models of the carport styles (carportStyles.ts). Model space: centre of the footprint at the
 * origin on the ground, x across the width, z along the length, y up; top at most `h`.
 * side: which long side carries the posts of a two-post style (-1: x = -w/2, 1: x = +w/2).
 */
import * as THREE from "three";
import type { CarportStyle } from "./carportStyles.ts";

const alu = () =>
  new THREE.MeshStandardMaterial({ color: 0x3a3e44, metalness: 0.6, roughness: 0.4 });
const timber = () => new THREE.MeshStandardMaterial({ color: 0xa8774a, roughness: 0.75 });
const opal = () =>
  new THREE.MeshStandardMaterial({
    color: 0xeef3f6,
    roughness: 0.35,
    transparent: true,
    opacity: 0.6,
    side: THREE.DoubleSide,
  });

/** A roof surface swept along z from a cross-section (x, y), with a little thickness. */
function sweptRoof(
  section: [number, number][],
  length: number,
  mat: THREE.Material,
  t = 0.04,
): THREE.Mesh {
  const z0 = -length / 2;
  const z1 = length / 2;
  const pos: number[] = [];
  const idx: number[] = [];
  const n = section.length;
  // Two layers (top and underside) so it reads as a sheet, joined at the ends.
  for (const off of [0, -t]) for (const [x, y] of section) pos.push(x, y + off, z0, x, y + off, z1);
  const v = (layer: number, i: number, end: number) => layer * n * 2 + i * 2 + end;
  for (let i = 0; i < n - 1; i++)
    for (const layer of [0, 1]) {
      const a = v(layer, i, 0);
      const b = v(layer, i, 1);
      const c = v(layer, i + 1, 0);
      const d = v(layer, i + 1, 1);
      if (layer === 0) idx.push(a, b, c, b, d, c);
      else idx.push(a, c, b, b, c, d);
    }
  // Gable ends and side edges.
  for (let i = 0; i < n - 1; i++)
    for (const end of [0, 1]) {
      const a = v(0, i, end);
      const b = v(0, i + 1, end);
      const c = v(1, i, end);
      const d = v(1, i + 1, end);
      idx.push(a, c, b, b, c, d);
    }
  for (const i of [0, n - 1]) {
    const a = v(0, i, 0);
    const b = v(0, i, 1);
    const c = v(1, i, 0);
    const d = v(1, i, 1);
    idx.push(a, b, c, b, d, c);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return new THREE.Mesh(g, mat);
}

/** Points along a quadratic curve through p0 and p2 with control point p1. */
function curve(
  p0: [number, number],
  p1: [number, number],
  p2: [number, number],
  n = 24,
): [number, number][] {
  const out: [number, number][] = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const a = (1 - t) * (1 - t);
    const b = 2 * (1 - t) * t;
    const c = t * t;
    out.push([a * p0[0] + b * p1[0] + c * p2[0], a * p0[1] + b * p1[1] + c * p2[1]]);
  }
  return out;
}

export function carportModel(
  style: CarportStyle,
  w: number,
  l: number,
  h: number,
  side: -1 | 1,
): THREE.Group {
  const g = new THREE.Group();
  const box = (
    sx: number,
    sy: number,
    sz: number,
    m: THREE.Material,
    x: number,
    y: number,
    z: number,
  ) => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(sx, sy, sz), m);
    mesh.position.set(x, y, z);
    g.add(mesh);
    return mesh;
  };
  const P = 0.12; // post size
  const ox = w / 2 - P / 2;
  const oz = l / 2 - P / 2;
  const corners = [
    [-ox, -oz],
    [ox, -oz],
    [-ox, oz],
    [ox, oz],
  ] as const;
  const fourPosts = (m: THREE.Material, top: (x: number) => number, size = P) => {
    for (const [x, z] of corners) box(size, top(x), size, m, x, top(x) / 2, z);
  };
  /** Beams along the length at each side, at a height per side. */
  const sideBeams = (m: THREE.Material, y: (x: number) => number, depth = 0.16) => {
    for (const x of [-ox, ox]) box(0.08, depth, l + 0.1, m, x, y(x) - depth / 2, 0);
  };

  switch (style) {
    case "flat-4": {
      const m = alu();
      const top = h - 0.12;
      fourPosts(m, () => top);
      // Fascia all round, roof sheet inside it.
      box(w + 0.2, 0.12, 0.06, m, 0, h - 0.06, -l / 2 - 0.07);
      box(w + 0.2, 0.12, 0.06, m, 0, h - 0.06, l / 2 + 0.07);
      box(0.06, 0.12, l + 0.2, m, -w / 2 - 0.07, h - 0.06, 0);
      box(0.06, 0.12, l + 0.2, m, w / 2 + 0.07, h - 0.06, 0);
      box(w + 0.1, 0.02, l + 0.1, opal(), 0, h - 0.04, 0);
      for (let i = 1; i < 4; i++) box(0.05, 0.08, l + 0.1, m, -w / 2 + (w * i) / 4, h - 0.1, 0);
      break;
    }
    case "cantilever-2": {
      const m = alu();
      const px = side * ox;
      for (const z of [-oz + 0.3, oz - 0.3]) {
        box(0.16, h - 0.1, 0.16, m, px, (h - 0.1) / 2, z);
        // Tapered arm: from the post across the width, deeper at the post.
        const arm = new THREE.Mesh(new THREE.BoxGeometry(w + 0.2, 0.18, 0.1), m);
        arm.position.set(0, h - 0.19, z);
        g.add(arm);
      }
      box(0.1, 0.22, l + 0.2, m, px, h - 0.2, 0);
      box(w + 0.25, 0.04, l + 0.25, opal(), 0, h - 0.06, 0);
      box(0.05, 0.1, l + 0.25, m, -side * (w / 2 + 0.12), h - 0.08, 0);
      break;
    }
    case "arch-4": {
      const m = alu();
      const eave = h - 0.38;
      fourPosts(m, () => eave);
      sideBeams(m, () => eave + 0.02);
      const sec = curve([-w / 2 - 0.12, eave], [0, eave + 0.72], [w / 2 + 0.12, eave]);
      g.add(sweptRoof(sec, l + 0.2, opal()));
      // Curved ribs at the ends and middle.
      for (const z of [-l / 2 - 0.08, 0, l / 2 + 0.08]) {
        const rib = new THREE.Mesh(
          new THREE.TubeGeometry(
            new THREE.CatmullRomCurve3(sec.map(([x, y]) => new THREE.Vector3(x, y - 0.03, z))),
            24,
            0.035,
            6,
          ),
          m,
        );
        g.add(rib);
      }
      break;
    }
    case "wave-2": {
      const m = alu();
      const px = side * (w / 2 - 0.1);
      const postTop = h - 0.4;
      const sec = curve([px, postTop], [0, h + 0.3], [-side * (w / 2 + 0.15), h - 0.3]);
      // A curve's top is lower than its control point: keep it under h.
      const top = Math.max(...sec.map((p) => p[1]));
      const lift = Math.min(0, h - 0.02 - top);
      const s2 = sec.map(([x, y]) => [x, y + lift] as [number, number]);
      for (const z of [-oz + 0.35, oz - 0.35]) {
        box(0.16, postTop + lift, 0.16, m, px, (postTop + lift) / 2, z);
        g.add(
          new THREE.Mesh(
            new THREE.TubeGeometry(
              new THREE.CatmullRomCurve3(s2.map(([x, y]) => new THREE.Vector3(x, y - 0.06, z))),
              32,
              0.06,
              8,
            ),
            m,
          ),
        );
      }
      g.add(sweptRoof(s2, l + 0.2, opal()));
      break;
    }
    case "gable-4": {
      const m = timber();
      const eave = h - 0.55;
      fourPosts(m, () => eave, 0.15);
      sideBeams(m, () => eave + 0.02, 0.2);
      // Rafters at the ends and middle, then the roof.
      const sec: [number, number][] = [
        [-w / 2 - 0.25, eave - 0.05],
        [0, h],
        [w / 2 + 0.25, eave - 0.05],
      ];
      const roofMat = new THREE.MeshStandardMaterial({
        color: 0x4a4d52,
        roughness: 0.8,
        side: THREE.DoubleSide,
      });
      g.add(sweptRoof(sec, l + 0.4, roofMat, 0.06));
      for (const z of [-oz, 0, oz]) box(w - 0.1, 0.08, 0.1, m, 0, eave - 0.02, z);
      // Gable boards.
      for (const z of [-l / 2 - 0.2, l / 2 + 0.2]) {
        const tri = new THREE.Shape([
          new THREE.Vector2(-w / 2, eave),
          new THREE.Vector2(0, h - 0.06),
          new THREE.Vector2(w / 2, eave),
        ]);
        const geo = new THREE.ShapeGeometry(tri);
        const mesh = new THREE.Mesh(
          geo,
          new THREE.MeshStandardMaterial({
            color: 0xc89a66,
            roughness: 0.8,
            side: THREE.DoubleSide,
          }),
        );
        mesh.position.z = z;
        g.add(mesh);
      }
      break;
    }
    case "lean-4": {
      const m = alu();
      const hi = h - 0.05;
      const lo = h - 0.5;
      // High on the post side (`side`), low on the other.
      const y = (x: number) => lo + (hi - lo) * (side === 1 ? (x + w / 2) / w : (w / 2 - x) / w);
      fourPosts(m, (x) => y(x) - 0.08);
      sideBeams(m, (x) => y(x));
      const sec: [number, number][] = [
        [-w / 2 - 0.15, y(-w / 2 - 0.15)],
        [w / 2 + 0.15, y(w / 2 + 0.15)],
      ];
      g.add(sweptRoof(sec, l + 0.2, opal(), 0.05));
      // Gutter on the low side.
      const lowX = side === 1 ? -w / 2 - 0.2 : w / 2 + 0.2;
      box(0.1, 0.08, l + 0.25, m, lowX, y(lowX) - 0.02, 0);
      break;
    }
    case "solar-4": {
      const m = new THREE.MeshStandardMaterial({
        color: 0x9aa1a8,
        metalness: 0.7,
        roughness: 0.35,
      });
      const top = h - 0.2;
      fourPosts(m, () => top, 0.14);
      sideBeams(m, () => top + 0.02, 0.18);
      for (const z of [-oz, 0, oz]) box(w, 0.1, 0.08, m, 0, top - 0.04, z);
      // Panels in a grid, dark blue with a thin silver frame, slightly tilted.
      const panel = new THREE.MeshStandardMaterial({
        color: 0x1a2a48,
        metalness: 0.5,
        roughness: 0.18,
      });
      const frame = new THREE.MeshStandardMaterial({
        color: 0xd8dde2,
        metalness: 0.8,
        roughness: 0.3,
      });
      const cols = Math.max(2, Math.round(w / 1.05));
      const rows = Math.max(2, Math.round(l / 1.75));
      const pw = (w + 0.2) / cols;
      const pl = (l + 0.2) / rows;
      for (let i = 0; i < cols; i++)
        for (let j = 0; j < rows; j++) {
          const x = -w / 2 - 0.1 + pw * (i + 0.5);
          const z = -l / 2 - 0.1 + pl * (j + 0.5);
          box(pw - 0.02, 0.05, pl - 0.02, frame, x, h - 0.1, z);
          box(pw - 0.07, 0.052, pl - 0.07, panel, x, h - 0.095, z);
        }
      break;
    }
  }
  g.traverse((o) => {
    if (o instanceof THREE.Mesh) o.castShadow = o.receiveShadow = true;
  });
  return g;
}
