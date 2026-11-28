/**
 * Pilot dashboard: back-yard study. The municipal back-yard rule against the engine's back yard on
 * every pilot home (scripts/backyard-study.ts → pilot/backyard.json), with a viewer per home and a
 * private verdict per home (kept in this browser) to send back.
 */
import { esc } from "../format.ts";

type Pt = [number, number];
type Reg = { o: Pt[]; h: Pt[][] }[];
interface Reading {
  basis: "address-street" | "nearest-public";
  wall: Pt[];
  angleDeg: number;
  line: Pt[];
  exits: Pt[];
  sideLines: Pt[][];
  back: Reg;
  area: number;
  pieces: { pts: Pt[]; role: "front" | "side" | "rear"; kind: string; lengthM: number }[];
  notes: string[];
}
interface Home {
  address: string;
  gate?: string;
  error?: string;
  front?: { method: string; site: string };
  buildingsQuality?: { status: string; reasons?: string[] } | null;
  plot?: Pt[];
  house?: Pt[][];
  others?: Pt[][];
  edges?: { a: Pt; b: Pt; kind: string }[];
  engine?: { back: Reg; lineY: number; method: string; area: number };
  model?: { status: string; notes: string[]; back: Reg; area: number; readings: Reading[] };
  diff?: { modelOnly: Reg; engineOnly: Reg; modelOnlyM2: number; engineOnlyM2: number };
  spots?: {
    size: string;
    n: number;
    rect: Pt[];
    colour: string;
    engineCheck: string | null;
    inEngine: boolean;
    inModel: boolean;
    inReadings: boolean[];
  }[];
}
interface Study {
  commit: string;
  at: string;
  homes: Record<string, Home>;
}

const base = `${import.meta.env?.BASE_URL ?? "/"}pilot/`;
let study: Study | null = null;
let current: string | null = null;
let layer: "compare" | "engine" | "model" | "a" | "b" = "compare";
const VKEY = "vergunbuy.backyard.verdicts";
const verdicts = (): Record<string, { v: string; note: string }> => {
  try {
    return JSON.parse(localStorage.getItem(VKEY) ?? "{}") as Record<
      string,
      { v: string; note: string }
    >;
  } catch {
    return {};
  }
};
const saveVerdict = (id: string, v: string, note: string) => {
  try {
    const all = verdicts();
    all[id] = { v, note };
    localStorage.setItem(VKEY, JSON.stringify(all));
  } catch {
    // storage unavailable: verdicts live only for this view
  }
};

const EDGE: Record<string, { c: string; t: string; dash?: string }> = {
  public: { c: "#8a8a84", t: "public area" },
  water: { c: "#378ADD", t: "water (counted as public: strict)" },
  unknown: { c: "#7F77DD", t: "unknown (counted as public: strict)", dash: "4 3" },
  "rear-path": { c: "#D85A30", t: "rear path (not public)", dash: "4 3" },
  neighbour: { c: "#c9c7bf", t: "neighbour", dash: "2 3" },
  "shared-wall": { c: "#444441", t: "shared wall" },
};
const ROLE: Record<string, string> = { front: "#D85A30", side: "#7F77DD", rear: "#888780" };

export function svgOf(h: Home, as: typeof layer = layer): string {
  const prev = layer;
  layer = as;
  try {
    return svgInner(h);
  } finally {
    layer = prev;
  }
}

function svgInner(h: Home): string {
  const plot = h.plot!;
  const xs = plot.map((p) => p[0]);
  const ys = plot.map((p) => p[1]);
  const [x0, x1, y0, y1] = [
    Math.min(...xs) - 4,
    Math.max(...xs) + 4,
    Math.min(...ys) - 4,
    Math.max(...ys) + 4,
  ];
  const W = 640;
  const s = Math.min(W / (x1 - x0), 520 / (y1 - y0));
  const Hh = (y1 - y0) * s;
  const X = (x: number) => ((x - x0) * s).toFixed(1);
  const Y = (y: number) => ((y1 - y) * s).toFixed(1);
  const pts = (r: Pt[]) => r.map((p) => `${X(p[0])},${Y(p[1])}`).join(" ");
  const path = (r: Reg) =>
    r
      .map((p) =>
        [p.o, ...p.h]
          .map((ring) => `M${ring.map((q) => `${X(q[0])},${Y(q[1])}`).join("L")}Z`)
          .join(""),
      )
      .join("");
  const m = h.model!;
  const rA = m.readings[0];
  const rB = m.readings[1];
  let o = `<svg viewBox="0 0 ${W} ${Hh.toFixed(0)}" width="100%" class="pd-by-svg" role="img" aria-label="Back yard of ${esc(h.address)}">`;
  o += `<polygon points="${pts(plot)}" fill="#888780" fill-opacity=".1" stroke="none"/>`;
  const fill = (r: Reg, c: string, op = 0.45) =>
    `<path d="${path(r)}" fill="${c}" fill-opacity="${op}" fill-rule="evenodd"/>`;
  if (layer === "compare") {
    o += fill(m.back, "#1D9E75");
    o += fill(h.diff!.modelOnly, "#EF9F27", 0.65);
    o += fill(h.diff!.engineOnly, "#E24B4A", 0.7);
  } else if (layer === "engine") o += fill(h.engine!.back, "#534AB7");
  else if (layer === "model") o += fill(m.back, "#1D9E75");
  else if (layer === "a" && rA) o += fill(rA.back, "#1D9E75");
  else if (layer === "b" && rB) o += fill(rB.back, "#1D9E75");
  for (const e of h.edges ?? []) {
    const k = EDGE[e.kind] ?? EDGE.neighbour!;
    o += `<line x1="${X(e.a[0])}" y1="${Y(e.a[1])}" x2="${X(e.b[0])}" y2="${Y(e.b[1])}" stroke="${k.c}" stroke-width="3" ${k.dash ? `stroke-dasharray="${k.dash}"` : ""}><title>${esc(k.t)}</title></line>`;
  }
  for (const b of h.others ?? [])
    o += `<polygon points="${pts(b)}" fill="#B4B2A9" stroke="#5F5E5A" stroke-dasharray="3 2"/>`;
  for (const b of h.house ?? [])
    o += `<polygon points="${pts(b)}" fill="#5F5E5A" stroke="#2C2C2A"/>`;
  const show = layer === "b" ? (rB ?? rA) : rA;
  const readingsToDraw = layer === "compare" || layer === "model" ? m.readings : show ? [show] : [];
  for (const r of readingsToDraw) {
    const dash = r.basis === "nearest-public" ? "3 3" : "7 4";
    for (const p of r.pieces)
      o += `<polyline points="${pts(p.pts)}" fill="none" stroke="${ROLE[p.role]}" stroke-width="2" stroke-opacity=".8"><title>${esc(`${p.kind}, ${p.lengthM} m, ${p.role} (${r.basis})`)}</title></polyline>`;
    o += `<polyline points="${pts(r.wall)}" fill="none" stroke="#D85A30" stroke-width="5"/>`;
    o += `<polyline points="${pts(r.line)}" fill="none" stroke="#D85A30" stroke-width="2.2" stroke-dasharray="${dash}"/>`;
    for (const l of r.sideLines)
      o += `<polyline points="${pts(l)}" fill="none" stroke="#7F77DD" stroke-width="1.6" stroke-dasharray="3 3"/>`;
    for (const e of r.exits) o += `<circle cx="${X(e[0])}" cy="${Y(e[1])}" r="4" fill="#D85A30"/>`;
  }
  if (layer === "engine" || layer === "compare")
    o += `<line x1="0" y1="${Y(h.engine!.lineY)}" x2="${W}" y2="${Y(h.engine!.lineY)}" stroke="#534AB7" stroke-width="1.6" stroke-dasharray="2 4"/>`;
  for (const sp of h.spots ?? []) {
    const ok =
      layer === "engine"
        ? sp.inEngine
        : layer === "a"
          ? sp.inReadings[0]
          : layer === "b"
            ? sp.inReadings[1]
            : sp.inModel;
    o += `<polygon points="${pts(sp.rect)}" fill="#FAC775" fill-opacity=".55" stroke="${ok ? "#0F6E56" : "#A32D2D"}" stroke-width="2"><title>${esc(`${sp.size} #${sp.n}: engine ${sp.inEngine ? "in" : "out"} (check ${sp.engineCheck}), model ${sp.inModel ? "in" : "out"}`)}</title></polygon>`;
    const c = sp.rect.reduce((t, p) => [t[0] + p[0] / 4, t[1] + p[1] / 4], [0, 0]);
    o += `<text x="${X(c[0])}" y="${Y(c[1])}" text-anchor="middle" dominant-baseline="central" font-size="11" fill="#412402">${sp.size === "double" ? "D" : "S"}${sp.n}</text>`;
  }
  return `${o}</svg>`;
}

function viewer(id: string, h: Home): string {
  if (h.gate || h.error)
    return `<div class="pd-by-view"><h3>${esc(h.address)}</h3><p class="muted">${esc(h.gate ?? h.error ?? "")}</p><p class="muted">Not evaluated for a carport, so there is no back yard to compare.</p></div>`;
  const m = h.model!;
  const v = verdicts()[id];
  const btn = (k: typeof layer, t: string, on = true) =>
    on
      ? `<button class="chip${layer === k ? " on" : ""}" data-by-layer="${k}">${esc(t)}</button>`
      : "";
  const why = [
    ...m.notes,
    ...m.readings.flatMap((r) => [
      `${r.basis === "address-street" ? "Reading A (address-street side)" : "Reading B (main wall nearest public area)"}: front wall at ${r.angleDeg}° to the public area it faces; back yard ${r.area} m².`,
      ...r.notes,
    ]),
    `Old engine (replaced by the model on 28 Nov): ${h.engine!.method}; back yard ${h.engine!.area} m².`,
    ...(h.buildingsQuality && h.buildingsQuality.status !== "complete"
      ? [
          `Building data ${h.buildingsQuality.status}: ${(h.buildingsQuality.reasons ?? []).join(" ")}`,
        ]
      : []),
  ];
  const spots = (h.spots ?? [])
    .map(
      (s) =>
        `<tr${s.inEngine !== s.inModel ? ' class="pd-by-diff"' : ""}><td>${s.size} #${s.n}</td><td>${s.inEngine ? "in" : "out"}</td><td>${esc(s.engineCheck ?? "–")}</td><td>${s.inModel ? "in" : "out"}</td><td>${esc(s.colour)}</td></tr>`,
    )
    .join("");
  return `<div class="pd-by-view">
    <h3>${esc(h.address)}</h3>
    <div class="pd-by-layers">${btn("compare", "Compare")}${btn("model", "Model")}${btn("engine", "Old engine")}${btn("a", "Reading A")}${btn("b", "Reading B", m.readings.length > 1)}</div>
    ${svgOf(h)}
    <div class="pd-by-legend muted small">
      ${layer === "compare" ? '<span><i style="background:#1D9E75"></i>back yard (model)</span><span><i style="background:#EF9F27"></i>model only: engine stricter</span><span><i style="background:#E24B4A"></i>engine only: engine more generous</span>' : ""}
      <span><i class="ln" style="border-color:#D85A30"></i>front wall · back-yard line · exit points</span>
      <span><i class="ln dash" style="border-color:#7F77DD"></i>side-street line</span>
      <span><i class="ln dash" style="border-color:#534AB7"></i>old engine line</span>
      <span>Public pieces: <b style="color:#D85A30">front</b> <b style="color:#7F77DD">side</b> <b style="color:#888780">rear</b></span>
      <span>Edges: ${Object.entries(EDGE)
        .map(([, k]) => `<span style="color:${k.c}">${esc(k.t)}</span>`)
        .join(" · ")}</span>
    </div>
    <table class="pd-table"><thead><tr><th>Spot</th><th>Old engine</th><th>Check now (model)</th><th>Model</th><th>Colour now</th></tr></thead><tbody>${spots}</tbody></table>
    <h4>Why</h4><ol class="small">${why.map((w) => `<li>${esc(w)}</li>`).join("")}</ol>
    <h4>Your verdict</h4>
    <div class="pd-by-verdict">
      ${["model right", "engine right", "both wrong", "unsure"].map((t) => `<button class="chip${v?.v === t ? " on" : ""}" data-by-verdict="${t}">${t}</button>`).join("")}
      <input type="text" data-by-note placeholder="What a council would draw differently" value="${esc(v?.note ?? "")}">
    </div>
  </div>`;
}

function table(): string {
  const rows = Object.entries(study!.homes)
    .map(([id, h]) => ({ id, h }))
    .sort((p, q) => {
      const d = (x: Home) => (x.diff ? x.diff.modelOnlyM2 + x.diff.engineOnlyM2 : -1);
      return d(q.h) - d(p.h);
    });
  const v = verdicts();
  return `<table class="pd-table pd-by-table"><thead><tr><th>Home</th><th>Model</th><th class="num">Engine m²</th><th class="num">Model m²</th><th class="num">Engine stricter</th><th class="num">Engine more generous</th><th class="num">Spots differ</th><th>Verdict</th></tr></thead><tbody>${rows
    .map(({ id, h }) => {
      if (!h.model)
        return `<tr data-by-home="${id}"${current === id ? ' class="on"' : ""}><td>${esc(h.address)}</td><td colspan="6" class="muted">${esc(h.gate ? "not evaluated (shared plot or flat)" : (h.error ?? ""))}</td><td>${esc(v[id]?.v ?? "")}</td></tr>`;
      const diff = (h.spots ?? []).filter((s) => s.inEngine !== s.inModel).length;
      return `<tr data-by-home="${id}"${current === id ? ' class="on"' : ""}><td>${esc(h.address)}</td><td>${esc(h.model.status)}</td><td class="num">${Math.round(h.engine!.area)}</td><td class="num">${Math.round(h.model.area)}</td><td class="num">${Math.round(h.diff!.modelOnlyM2)}</td><td class="num${h.diff!.engineOnlyM2 > 5 ? " bad" : ""}">${Math.round(h.diff!.engineOnlyM2)}</td><td class="num${diff ? " bad" : ""}">${diff || ""}</td><td>${esc(v[id]?.v ?? "")}</td></tr>`;
    })
    .join("")}</tbody></table>`;
}

function summary(): string {
  const hs = Object.values(study!.homes);
  const ev = hs.filter((h) => h.model);
  const spots = ev.flatMap((h) => h.spots ?? []);
  const n = (f: (s: (typeof spots)[number]) => boolean) => spots.filter(f).length;
  const v = Object.values(verdicts());
  return `<div class="pd-kpis">
    <div class="pd-kpi"><div class="muted small">Homes evaluated</div><div class="big">${ev.length}</div><div class="muted small">${hs.length - ev.length} not evaluated (shared plot / flat)</div></div>
    <div class="pd-kpi"><div class="muted small">Front in doubt (two readings)</div><div class="big">${ev.filter((h) => h.model!.status === "two-fronts").length}</div></div>
    <div class="pd-kpi"><div class="muted small">Spots: engine in, model out</div><div class="big">${n((s) => s.inEngine && !s.inModel)}</div><div class="muted small">false-green risk if the model is right</div></div>
    <div class="pd-kpi"><div class="muted small">Spots: model in, engine out</div><div class="big">${n((s) => !s.inEngine && s.inModel)}</div><div class="muted small">greens the model would add</div></div>
    <div class="pd-kpi"><div class="muted small">Your verdicts</div><div class="big">${v.length}</div><div class="muted small"><button class="chip" data-by-export>Copy verdicts</button></div></div>
  </div>
  <p class="muted small">Study of commit ${esc(study!.commit)}, ${esc(study!.at.slice(0, 16).replace("T", " "))}. Click a row to open the home. Verdicts stay in this browser; "Copy verdicts" puts them on the clipboard to send back.</p>`;
}

function paint(el: HTMLElement): void {
  el.innerHTML = `${summary()}<div class="pd-by-grid"><div class="pd-by-list">${table()}</div>${current ? viewer(current, study!.homes[current]!) : '<div class="pd-by-view muted">Pick a home on the left.</div>'}</div>`;
  el.querySelectorAll<HTMLElement>("[data-by-home]").forEach((r) =>
    r.addEventListener("click", () => {
      current = r.dataset.byHome!;
      paint(el);
    }),
  );
  el.querySelectorAll<HTMLElement>("[data-by-layer]").forEach((b) =>
    b.addEventListener("click", () => {
      layer = b.dataset.byLayer as typeof layer;
      paint(el);
    }),
  );
  el.querySelectorAll<HTMLElement>("[data-by-verdict]").forEach((b) =>
    b.addEventListener("click", () => {
      const note = el.querySelector<HTMLInputElement>("[data-by-note]")?.value ?? "";
      saveVerdict(current!, b.dataset.byVerdict!, note);
      paint(el);
    }),
  );
  el.querySelector<HTMLInputElement>("[data-by-note]")?.addEventListener("change", (ev) => {
    const v = verdicts()[current!];
    saveVerdict(current!, v?.v ?? "unsure", (ev.target as HTMLInputElement).value);
  });
  el.querySelector("[data-by-export]")?.addEventListener("click", () => {
    const text = JSON.stringify({ commit: study!.commit, verdicts: verdicts() }, null, 1);
    void navigator.clipboard?.writeText(text).catch(() => undefined);
  });
}

export async function mountBackyard(el: HTMLElement | null): Promise<void> {
  if (!el) return;
  try {
    if (!study) {
      const res = await fetch(`${base}backyard.json`);
      if (!res.ok) throw new Error(String(res.status));
      study = (await res.json()) as Study;
    }
    paint(el);
  } catch {
    el.innerHTML = `<p class="muted">No back-yard study yet: run <code>npx tsx scripts/backyard-study.ts</code>.</p>`;
  }
}
