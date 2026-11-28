/**
 * Car body types: typical sizes and turning circles per class (the route planner uses these) and
 * the proportions the 3D view draws them with. Generic classes, not any maker's model. No three.js
 * here, so the 2D view can use it without loading 3D.
 */
import type { VehicleParams } from "@vergunbuy/engine";

export type CarShape = "city" | "hatch" | "sedan" | "estate" | "suv" | "van";

export interface Body {
  label: string;
  /** Typical size of the class; clearance is kept from the person's settings. */
  size: Omit<VehicleParams, "clearanceM">;
  heightM: number;
  beltM: number;
  wheelR: number;
  /** Along the length from the front (0) to the rear (1): windscreen foot, roof front, roof
   *  end, rear-window foot; boot: the rear deck height when there is a separate boot. */
  screen: number;
  roofFront: number;
  roofEnd: number;
  rearFoot: number;
  boot?: number;
  /** Side glass only up to here (a panel van); the rest of the side is body. */
  glassTo?: number;
  /** Paint colour in the 3D view, so the body types are easy to tell apart. */
  paint: number;
  /** Roof rails (estate, SUV). */
  rails?: boolean;
}

export const CAR_SHAPES: Record<CarShape, Body> = {
  city: {
    paint: 0xd4473a,
    label: "City car",
    size: { widthM: 1.65, lengthM: 3.6, outerRadiusM: 5 },
    heightM: 1.5,
    beltM: 0.92,
    wheelR: 0.3,
    screen: 0.27,
    roofFront: 0.44,
    roofEnd: 0.88,
    rearFoot: 0.97,
  },
  // The standard car of the check (decision 2026-11-26).
  hatch: {
    paint: 0x2f6fbf,
    label: "Hatchback",
    size: { widthM: 1.8, lengthM: 4.5, outerRadiusM: 6 },
    heightM: 1.47,
    beltM: 0.95,
    wheelR: 0.32,
    screen: 0.31,
    roofFront: 0.46,
    roofEnd: 0.82,
    rearFoot: 0.96,
  },
  sedan: {
    paint: 0x3d434c,
    label: "Saloon",
    size: { widthM: 1.83, lengthM: 4.8, outerRadiusM: 6 },
    heightM: 1.44,
    beltM: 0.93,
    wheelR: 0.33,
    screen: 0.3,
    roofFront: 0.45,
    roofEnd: 0.68,
    rearFoot: 0.82,
    boot: 0.98,
  },
  estate: {
    paint: 0x2d6a50,
    rails: true,
    label: "Estate",
    size: { widthM: 1.83, lengthM: 4.8, outerRadiusM: 6 },
    heightM: 1.48,
    beltM: 0.95,
    wheelR: 0.33,
    screen: 0.3,
    roofFront: 0.45,
    roofEnd: 0.92,
    rearFoot: 0.98,
  },
  suv: {
    paint: 0xeeece6,
    rails: true,
    label: "SUV",
    size: { widthM: 1.9, lengthM: 4.7, outerRadiusM: 6.1 },
    heightM: 1.68,
    beltM: 1.08,
    wheelR: 0.37,
    screen: 0.29,
    roofFront: 0.43,
    roofEnd: 0.88,
    rearFoot: 0.97,
  },
  van: {
    paint: 0xe07b2a,
    label: "Van",
    size: { widthM: 2.05, lengthM: 5.4, outerRadiusM: 6.6 },
    heightM: 1.98,
    beltM: 1.08,
    wheelR: 0.34,
    screen: 0.17,
    roofFront: 0.28,
    roofEnd: 0.99,
    rearFoot: 1,
    glassTo: 0.38,
  },
};

/** The body type whose size is closest (for a car whose size was typed in). */
export function nearestShape(p: VehicleParams): CarShape {
  let best: CarShape = "hatch";
  let d = Infinity;
  for (const [k, b] of Object.entries(CAR_SHAPES) as [CarShape, Body][]) {
    const e = Math.abs(b.size.lengthM - p.lengthM) + 2 * Math.abs(b.size.widthM - p.widthM);
    if (e < d) {
      d = e;
      best = k;
    }
  }
  return best;
}
