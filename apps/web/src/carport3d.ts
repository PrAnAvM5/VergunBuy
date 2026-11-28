/**
 * "Carport 3D": the 3D view of the plot (3D BAG buildings, laser-scan trees and shrubs) with the
 * selected carport, the parked car(s) and the car driving in and out. The controls and verdict are
 * the same as in "Carport 2D" and share its state.
 */
import type { PlotContext } from "@vergunbuy/data";
import {
  CARPORT_HEIGHT_M,
  distanceToBoundary,
  rectangle,
  type Car,
  type Pose,
} from "@vergunbuy/engine";
import * as THREE from "three";
import {
  bindControls,
  controlsHtml,
  getSession,
  verdictHtml,
  type Session,
} from "./carportSession.ts";
import { esc } from "./format.ts";
import { makeCar } from "./car3d.ts";
import { carportModel } from "./carportModels.ts";
import { KERB_Y, mountScene, webglAvailable } from "./scene3d.ts";

export interface CarportView {
  dispose(): void;
}

// Plan (x, y), height h → three.js (x, h, -y), as in the 3D view.
const v3 = (x: number, y: number, h: number) => new THREE.Vector3(x, h, -y);
const VCOL = { green: 0x2f7d32, amber: 0xd08a12, red: 0xb3261e } as const;

function poseCar(
  g: THREE.Group,
  car: Car,
  p: Pose,
  ground: (x: number, y: number) => number,
): void {
  const cx = p.x + car.bodyC * Math.sin(p.a);
  const cy = p.y + car.bodyC * Math.cos(p.a);
  g.position.copy(v3(cx, cy, ground(cx, cy)));
  g.rotation.y = -p.a;
  const rev = g.getObjectByName("rev") as THREE.Mesh | undefined;
  if (rev) (rev.material as THREE.MeshBasicMaterial).opacity = p.rev ? 1 : 0;
}

export async function mountCarport3D(el: HTMLElement, ctx: PlotContext): Promise<CarportView> {
  const got = await getSession(ctx);
  if ("gate" in got) {
    el.innerHTML = `<div class="carport-msg"><h3>No carport check for this home</h3><p>${esc(got.gate)}</p></div>`;
    return { dispose: () => (el.innerHTML = "") };
  }
  const s: Session = got;
  if (import.meta.env?.DEV) Object.assign(window, { __carport: s });
  el.innerHTML = `<div id="cp-controls"></div><div class="view3d" id="cp-3d"></div>
    <div class="small muted cp-legend">Drag to rotate · scroll to zoom · right-drag to move. Move or resize the carport in “Carport 2D”; it stays the same here. Buildings from 3D BAG (CC BY 4.0); roads, pavements, verges, street trees and lamp posts from the BGT; objects from the AHN laser scan (plants green, solid things grey, unclear amber); the kerb in front as the laser measured it (lowered stretches yellow).</div>
    <div id="cp-verdict"></div>`;
  const controls = el.querySelector<HTMLElement>("#cp-controls")!;
  const verdictEl = el.querySelector<HTMLElement>("#cp-verdict")!;
  const stage = el.querySelector<HTMLElement>("#cp-3d")!;
  if (!webglAvailable()) {
    stage.innerHTML = `<div class="carport-msg"><p>This browser cannot show 3D (WebGL is off). “Carport 2D” shows the same.</p></div>`;
  }
  const handle = webglAvailable() ? mountScene(stage, ctx, s.cleared) : null;
  const ground = handle ? handle.groundAt : () => KERB_Y;
  let shownCleared = new Set(s.cleared);
  let shownShape = s.carShape;
  let shownStyle = s.carportStyle;
  const group = new THREE.Group();
  handle?.scene.add(group);
  let movCar: THREE.Group | null = null;
  let shownVerdict: unknown = null;
  let shownBay = -1;
  let shownParams = s.params;

  const build = () => {
    group.clear();
    movCar = null;
    const v = s.verdict;
    if (!s.pl || !v) return;
    const car = s.prep.vehicle.car;
    const r = rectangle(s.pl);
    const colour = VCOL[v.colour];
    const h = CARPORT_HEIGHT_M;
    const rot = -(s.pl.rotation * Math.PI) / 180;
    // Two-post styles: posts on the long side nearest the house or the plot line.
    const local = (lx: number): [number, number] => {
      const c = Math.cos(rot);
      const sn = Math.sin(rot);
      // three.js (x, z) = (lx·cos, -lx·sin) after turning by rot about y; plan y = -z.
      return [s.pl!.x + lx * c, s.pl!.y + lx * sn];
    };
    const near = (p: [number, number]) =>
      Math.min(
        distanceToBoundary(s.site.plot, p),
        ...s.site.house.map((x) => distanceToBoundary(x.outline, p)),
      );
    const side: -1 | 1 = near(local(-s.pl.widthM / 2)) <= near(local(s.pl.widthM / 2)) ? -1 : 1;
    const model = carportModel(s.carportStyle, s.pl.widthM, s.pl.lengthM, h, side);
    model.position.copy(v3(s.pl.x, s.pl.y, KERB_Y));
    model.rotation.y = rot;
    group.add(model);
    // The footprint on the ground in the verdict's colour (green, amber, red).
    const edgeMat = new THREE.MeshBasicMaterial({ color: colour });
    const rr = r.map((q) => v3(q[0], q[1], KERB_Y + 0.015));
    rr.forEach((a, i) => {
      const b = rr[(i + 1) % rr.length]!;
      const len = a.distanceTo(b);
      const strip = new THREE.Mesh(new THREE.BoxGeometry(len + 0.12, 0.02, 0.12), edgeMat);
      strip.position.copy(a.clone().add(b).multiplyScalar(0.5));
      strip.rotation.y = -Math.atan2(b.z - a.z, b.x - a.x);
      group.add(strip);
    });
    // Swept path on the ground for the selected bay.
    const B = v.access.bays[s.bay];
    handle?.setCrossing(B?.route?.crossing ?? []);
    if (B?.route) {
      const pts = B.route.poses.map((p) =>
        v3(p.x + car.bodyC * Math.sin(p.a), p.y + car.bodyC * Math.cos(p.a), KERB_Y + 0.06),
      );
      group.add(
        new THREE.Line(
          new THREE.BufferGeometry().setFromPoints(pts),
          new THREE.LineDashedMaterial({ color: 0x1f6fd1, dashSize: 0.6, gapSize: 0.4 }),
        ).computeLineDistances(),
      );
    }
    if (v.access.fit.fits)
      v.access.bays.forEach((b, i) => {
        const g = makeCar(car, s.carShape, i === s.bay ? null : 0xd5d7da);
        poseCar(g, car, b.parked, ground);
        group.add(g);
        if (i === s.bay) movCar = g;
      });
    group.traverse((o) => {
      if (o instanceof THREE.Mesh) o.castShadow = o.receiveShadow = true;
    });
  };

  const render = () => {
    const removedNow =
      s.cleared.size !== shownCleared.size || [...s.cleared].some((id) => !shownCleared.has(id));
    if (removedNow) {
      handle?.setRemoved(s.cleared);
      shownCleared = new Set(s.cleared);
    }
    if (
      s.verdict !== shownVerdict ||
      s.bay !== shownBay ||
      s.params !== shownParams ||
      s.carShape !== shownShape ||
      s.carportStyle !== shownStyle
    ) {
      shownShape = s.carShape;
      shownStyle = s.carportStyle;
      build();
      shownVerdict = s.verdict;
      shownBay = s.bay;
      shownParams = s.params;
      controls.innerHTML = controlsHtml(s);
      bindControls(controls, s);
      verdictEl.innerHTML = verdictHtml(s);
    } else if (!s.anim) {
      controls.innerHTML = controlsHtml(s);
      bindControls(controls, s);
    }
    const car = s.prep.vehicle.car;
    const B = s.verdict?.access.bays[s.bay];
    if (movCar && B) poseCar(movCar, car, s.moving ?? B.parked, ground);
  };
  s.listeners.add(render);
  render();
  return {
    dispose: () => {
      s.listeners.delete(render);
      handle?.dispose();
      el.innerHTML = "";
    },
  };
}
