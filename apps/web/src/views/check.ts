/**
 * The address page: everything about one plot on one screen.
 * Main panel with three views of the same data (Map with aerial photo, 2D plan with the street
 * at the bottom, 3D model), and side cards: summary, surroundings per side, warnings, data
 * completeness and the Inspector. A click in the Map or 2D plan opens the object in the Inspector.
 */
import { ACCESS_TEXT, esc, FLAG_TEXT, HOUSE_TYPE_TEXT, m2, qualityCard } from "../format.ts";
import { bindAnswers, renderInspector } from "../inspector.ts";
import { AERIAL_YEARS, legend, type Layers } from "../plan.ts";
import { drawWorkspacePlan } from "../plan2d.ts";
import { lastRun, runCheck, type RunProgress, type RunResult } from "../run.ts";
import type { SceneHandle } from "../scene3d.ts";
import type { MapHandle, OverlayId } from "../map.ts";
import { lookAround } from "../streetview.ts";
import { rememberExample } from "../remember.ts";
import { STRUCTURE_TEXT, SURFACE_TEXT, type PlotContext } from "@vergunbuy/data";

export type View = "map" | "2d" | "3d" | "street" | "carport2d" | "carport3d";

let scene: SceneHandle | undefined;
let mapView: MapHandle | undefined;
/** Counts page visits: a lookup that finishes after the person left its page draws nothing. */
let visit = 0;
export const pageVisit = () => {
  visit += 1;
};
/** The mounted carport planner, released when the page changes (its session outlives the page). */
let carportHandle: { dispose(): void } | undefined;
const disposeMap = () => {
  mapView?.dispose();
  mapView = undefined;
};
/** Releases the 3D scene and the interactive map (WebGL contexts, listeners). */
export const disposeScene = () => {
  scene?.dispose();
  scene = undefined;
  carportHandle?.dispose();
  carportHandle = undefined;
  disposeMap();
};

const VIA_TEXT: Record<string, string> = {
  voetpad: "the pavement",
  "verge on the road's parcel": "a verge that belongs to the road",
  "gras- en kruidachtigen": "a grass verge",
  heesters: "a shrub border",
  green: "public green",
};

const SIDE_TEXT: Record<string, string> = {
  front: "Front",
  rear: "Rear",
  left: "Left side",
  right: "Right side",
};

const sameQuery = (a: RunResult["query"], b: RunResult["query"]) =>
  a.postcode.replace(/\s/g, "").toUpperCase() === b.postcode.replace(/\s/g, "").toUpperCase() &&
  String(a.number) === String(b.number) &&
  (a.addition ?? "") === (b.addition ?? "");

/**
 * Loads three.js and builds the scene, with a clear message instead of an endless spinner when:
 *  - the site was updated while this page was open (the old 3D file no longer exists) → reload;
 *  - the browser cannot start WebGL (switched off, old GPU driver, some privacy modes);
 *  - the scene itself fails on unusual data (the error is logged for the developer view).
 */
const load3d = () => import("../scene3d.ts");

async function open3d(
  el: HTMLElement,
  ctx: PlotContext,
  stillWanted: () => boolean,
): Promise<SceneHandle | undefined> {
  let mod: Awaited<ReturnType<typeof load3d>>;
  try {
    mod = await load3d();
  } catch (err) {
    console.error(err);
    const key = "vergunbuy-reloaded-for-3d";
    if (!sessionStorageGet(key)) {
      sessionStorageSet(key, "1");
      location.reload();
      return undefined;
    }
    el.innerHTML = message3d(
      "The 3D view could not be loaded",
      "The site was probably updated while this page was open.",
      true,
    );
    return undefined;
  }
  if (!stillWanted()) return undefined;
  if (!mod.webglAvailable()) {
    el.innerHTML = message3d(
      "Your browser could not start 3D",
      "WebGL is switched off or not supported here. Try another browser, or turn on hardware acceleration in the browser settings.",
      false,
    );
    return undefined;
  }
  try {
    el.innerHTML = "";
    return mod.mountScene(el, ctx);
  } catch (err) {
    console.error(err);
    el.innerHTML = message3d(
      "The 3D model could not be built for this plot",
      `The map and 2D plan still work. Technical detail: ${err instanceof Error ? err.message : String(err)}`,
      true,
    );
    return undefined;
  }
}

/** Keeps the open tab in the address, so a reload or a shared link opens the same view. */
function rememberView(view: View): void {
  const [path = "", search = ""] = location.hash.split("?");
  const params = new URLSearchParams(search);
  if (view === "map") params.delete("view");
  else params.set("view", view);
  const q = params.toString();
  history.replaceState(null, "", `${path}${q ? `?${q}` : ""}`);
  rememberExample();
}

const EXCLUSION_TEXT: Record<string, string> = {
  "ex-monument-2227": "Monuments",
  "ex-village-view-2227": "Protected village view",
  "ex-archaeology-2227": "Archaeology",
  "ex-monument-village-2236": "Monument or view (allowed-by-law route)",
  "ex-safety-2236": "External safety",
};
const STATE_PILL: Record<string, { cls: string; label: string }> = {
  clear: { cls: "ok", label: "Clear" },
  applies: { cls: "bad", label: "Applies" },
  "depends-on-placement": { cls: "warn", label: "Depends on position" },
  unknown: { cls: "warn", label: "Needs a check" },
};

/** Zoning plans, monuments and safety: the exceptions in the carport rules, from the registers. */
function legalCard(ctx: PlotContext): string {
  const l = ctx.legal;
  if (!l) return "";
  const plans = l.zoning.plans;
  const ex = l.exclusions.filter((e) => e.ruleId !== "ex-monument-village-2236");
  const toCheck = ex.filter((e) => e.state !== "clear").length;
  return `<details class="card">
    <summary><h3>Zoning and monuments</h3><span class="sumnote">${
      l.zoning.status === "missing"
        ? "plans missing"
        : `${plans.length} plan${plans.length === 1 ? "" : "s"}`
    } · ${toCheck ? `${toCheck} to check` : "all clear"}</span></summary>
    <p class="small muted" style="margin:8px 0 6px">${plans.map((p) => esc(p.name)).join("; ")}</p>
    ${ex
      .map(
        (e) =>
          `<div class="qrow"><div><div>${esc(EXCLUSION_TEXT[e.ruleId] ?? e.ruleId)} <span class="pill ${STATE_PILL[e.state]?.cls ?? "grey"}">${STATE_PILL[e.state]?.label ?? e.state}</span></div>${e.state === "clear" ? "" : `<div class="small muted">${esc(e.reason)}</div>`}</div></div>`,
      )
      .join("")}
  </details>`;
}

const STAGE_TEXT: Record<string, { cls: string; label: string }> = {
  granted: { cls: "ok", label: "Granted" },
  refused: { cls: "bad", label: "Refused" },
  applied: { cls: "grey", label: "Applied" },
  notice: { cls: "grey", label: "Notice" },
  other: { cls: "grey", label: "Publication" },
};

/** Published permit applications and decisions for this home. */
function permitCard(ctx: PlotContext): string {
  const p = ctx.permits;
  if (!p) return "";
  return `<details class="card">
    <summary><h3>Permit history</h3><span class="sumnote">${
      p.status === "missing" ? "not searched" : `${p.records.length} found since ~2010`
    }</span></summary>
    ${p.records
      .map(
        (r) =>
          `<div class="qrow"><div><div>${esc(r.date ?? "")} <span class="pill ${STAGE_TEXT[r.stage]?.cls ?? "grey"}">${STAGE_TEXT[r.stage]?.label ?? r.stage}</span> ${r.topics.map((t) => `<span class="pill grey">${esc(t)}</span>`).join(" ")}</div><div class="small muted">${esc(r.summary)}${r.url ? ` · <a href="${esc(r.url)}" target="_blank" rel="noopener">publication</a>` : ""}</div></div></div>`,
      )
      .join("")}
    <p class="small muted" style="margin:6px 0 0">Gemeenteblad publications only start around 2010.</p>
  </details>`;
}

function obstacleText(ctx: PlotContext): string {
  const o = ctx.obstacles;
  if (!o) return "Unknown (no height scan)";
  const n = (f: (x: (typeof o.obstacles)[number]) => boolean) => o.obstacles.filter(f).length;
  const trees = n((x) => (x.kind === "tall" || x.kind === "boundary") && x.material !== "solid");
  const tallSolid = n(
    (x) => (x.kind === "tall" || x.kind === "boundary") && x.material === "solid",
  );
  const shrubs = n((x) => x.kind === "medium" && x.material !== "solid");
  const solid = n((x) => x.kind === "medium" && x.material === "solid");
  const over = n((x) => x.kind === "overhang");
  const structures = ctx.structures.filter((s) => s.onPlotShare > 0.3);
  const parts = [
    trees ? `${trees} tree${trees > 1 ? "s" : ""}` : "",
    tallSolid ? `${tallSolid} tall solid object${tallSolid > 1 ? "s" : ""}` : "",
    shrubs ? `${shrubs} shrub/hedge` : "",
    solid ? `${solid} solid object${solid > 1 ? "s" : ""}` : "",
    over ? `${over} overhanging` : "",
    ...structures.map((s) => STRUCTURE_TEXT[s.type] ?? s.type),
  ].filter(Boolean);
  return parts.length ? esc(parts.join(" · ")) : "Nothing above 1 m";
}

/** Overlay names for the map's menu (kept here so the map code loads only when shown). */
const OVERLAY_LIST: [OverlayId, string][] = [
  ["plot", "Plot, house and homes on the same parcel"],
  ["buildings", "Neighbouring buildings"],
  ["parcels", "Parcel lines (cadastral map)"],
  ["public", "Streets, paths and green"],
  ["trees", "Trees and hedges"],
  ["obstacles", "Obstacles in the garden (height scan)"],
  ["access", "Car access"],
  ["edges", "Edge types"],
  ["labels", "House numbers and street names"],
];

const message3d = (title: string, body: string, reload: boolean) =>
  `<div class="card error-box" style="margin:24px"><h3 style="margin-top:0">${esc(title)}</h3><p class="muted small">${esc(body)}</p>${reload ? `<button class="btn" onclick="location.reload()">Reload the page</button>` : ""}</div>`;

function sessionStorageGet(key: string): string | null {
  try {
    return sessionStorage.getItem(key);
  } catch {
    return null;
  }
}
function sessionStorageSet(key: string, value: string): void {
  try {
    sessionStorage.setItem(key, value);
  } catch {
    // storage unavailable (private mode): we simply do not auto-reload
  }
}

const checkHref = (q: RunResult["query"]) =>
  `#/check/${encodeURIComponent(q.postcode)}/${encodeURIComponent(q.number)}${q.addition ? `/${encodeURIComponent(q.addition)}` : ""}`;

let lastRunDone = false;

/** While the registers are read: the plot as soon as it is found, and each source as it comes in. */
function progressHtml(who: string, p: RunProgress): string {
  const done = p.steps.filter((s) => s.endMs !== undefined);
  const running = p.steps.filter((s) => s.endMs === undefined);
  let sketch = "";
  if (p.early) {
    const pts = [...p.early.plot, ...p.early.buildings.flatMap((b) => b.outline)];
    const xs = pts.map((q) => q[0]);
    const ys = pts.map((q) => q[1]);
    const pad = Math.max(4, (Math.max(...xs) - Math.min(...xs)) * 0.15);
    const x0 = Math.min(...xs) - pad;
    const y1 = Math.max(...ys) + pad;
    const w = Math.max(...xs) + pad - x0;
    const h = y1 - (Math.min(...ys) - pad);
    const d = (ring: readonly (readonly [number, number])[]) =>
      `M${ring.map((q) => `${(q[0] - x0).toFixed(2)},${(y1 - q[1]).toFixed(2)}`).join("L")}Z`;
    sketch = `<svg viewBox="0 0 ${w.toFixed(1)} ${h.toFixed(1)}" style="width:100%;max-width:360px;max-height:300px;display:block;margin:0 auto 12px" role="img" aria-label="Plot outline found">
      <path d="${d(p.early.plot)}" fill="#f7f5ef" stroke="#1d1f24" stroke-width="${(w / 180).toFixed(2)}"/>
      ${p.early.buildings.map((b) => `<path d="${d(b.outline)}" fill="${b.house ? "#7f77dd" : "#c9c4f0"}" stroke="#534ab7" stroke-width="${(w / 300).toFixed(2)}"/>`).join("")}
      <circle cx="${(p.early.point[0] - x0).toFixed(2)}" cy="${(y1 - p.early.point[1]).toFixed(2)}" r="${(w / 70).toFixed(2)}" fill="#e2503f"/>
    </svg>`;
  }
  const sec = (ms: number) => `${(ms / 1000).toFixed(1).replace(".", ",")} s`;
  return `<div class="card progress-card" style="max-width:640px">
    <h2 style="margin-top:0">Reading the public registers for ${who}</h2>
    <p class="small muted">${sec(p.elapsedMs)} · ${done.length} of ${p.steps.length} sources in${p.early ? " · plot found" : ""}</p>
    ${sketch}
    <ul class="progress-steps">
      ${[...running, ...[...done].reverse()]
        .slice(0, 9)
        .map(
          (s) =>
            `<li class="${s.endMs === undefined ? "run" : s.status}"><span>${s.endMs === undefined ? '<span class="spinner small"></span>' : s.status === "failed" ? "✕" : "✓"}</span>${esc(s.label)}${s.endMs !== undefined ? ` <span class="muted">${sec(s.ms)}</span>` : ""}</li>`,
        )
        .join("")}
    </ul>
  </div>`;
}

export async function renderCheck(
  root: HTMLElement,
  query: RunResult["query"],
  mode: RunResult["mode"],
  developer: boolean,
  initialView: View = "map",
  rec?: string,
): Promise<void> {
  disposeScene();
  lastRunDone = false;
  const myVisit = visit;
  const here = () => visit === myVisit;
  let result = lastRun();
  if (
    !result ||
    result.mode !== mode ||
    result.rec !== rec ||
    !sameQuery(result.query, query) ||
    !result.context
  ) {
    const who = `${esc(query.postcode)} ${esc(query.number)}${query.addition ? esc(query.addition) : ""}`;
    root.innerHTML = `<div class="loading"><div class="spinner"></div>Reading the public registers for ${who}…</div>`;
    let queued = false;
    let latest: RunProgress | null = null;
    result = await runCheck(query, mode, rec, (p) => {
      latest = p;
      if (queued) return;
      queued = true;
      requestAnimationFrame(() => {
        queued = false;
        if (latest && !lastRunDone && here()) root.innerHTML = progressHtml(who, latest);
      });
    });
    lastRunDone = true;
    // Left for another page while the registers were read: the result waits in lastRun().
    if (!here()) return;
  }

  if (!result.context) {
    root.innerHTML = `
      <div class="card error-box" style="max-width:640px">
        <h2>We couldn't check this address</h2>
        <p>${esc(result.error?.message ?? "Unknown error.")}</p>
        <p class="small muted">Error code ${esc(result.error?.code ?? "")}. The <a href="#/system">System view</a> shows which step stopped.</p>
        <a class="btn" href="#/">Try another address</a>
      </div>`;
    return;
  }

  const ctx = result.context;
  const layers: Pick<Layers, "aerial"> = { aerial: "Actueel_orthoHR" };
  const overlays: Record<OverlayId, boolean> = {
    plot: true,
    buildings: true,
    parcels: true,
    public: true,
    trees: true,
    obstacles: true,
    access: true,
    edges: true,
    labels: true,
  };
  const ms = ctx.measurements;
  const L = ctx.layout;
  const house = ctx.house[0];
  let selected: string | undefined = "plot:main";
  let view: View = initialView;
  let dims = true;
  const plotEdges = new Set(ctx.edges.map((e) => e.kind));
  const frontNote =
    ctx.frame.method === "road-register"
      ? `Front faces ${esc(ctx.frame.streetName ?? "the street")} (road register).`
      : ctx.frame.method === "street-label"
        ? `Front faces ${esc(ctx.frame.streetName ?? "the street")} (from the street-name label).`
        : ctx.frame.method === "agreed"
          ? `Front: the side that ${esc((ctx.frame.evidence ?? []).join(" and "))}.`
          : ctx.frame.method === "longest-public"
            ? `Front is estimated${ctx.frame.evidence?.length ? ` (the side that ${esc(ctx.frame.evidence.join(" and "))})` : " (street name not found next to the plot)"}.`
            : "No public side found.";

  root.innerHTML = `
    <div class="check-head">
      <div>
        <div class="muted small">${
          rec
            ? `<span class="pill warn">Recorded ${esc(rec.slice(8, 10))}-${esc(rec.slice(5, 7))}-${esc(rec.slice(0, 4))}, batch ${esc(rec.split("/")[0]?.split("-s")[1] ?? "")}</span> <a href="#/examples">all examples</a> · <a href="${checkHref(query)}">check live now</a> · `
            : mode === "demo"
              ? '<span class="pill warn">Recorded example</span> '
              : '<span class="pill ok">Live data</span> '
        }${result.totalMs} ms · <a href="#/system">see every step</a></div>
        <h1>${esc(ctx.address.label)}</h1>
      </div>
      <a class="btn" href="#/">Check another address</a>
    </div>
    <div class="layout">
      <div>
        <div class="card plan-wrap">
          <div class="tabs">
            <button data-view="map">Map and aerial photo</button>
            <button data-view="2d">2D plan</button>
            <button data-view="3d">3D view</button>
            <button data-view="street">Street View and 3D photos</button>
            <button data-view="carport2d">Carport 2D</button>
            <button data-view="carport3d">Carport 3D</button>
          </div>
          <div id="view"></div>
          <div class="plan-tools" id="tools-map">
            <label>Aerial photo <select id="l-aerial">${AERIAL_YEARS.map(([k, l]) => `<option value="${k}"${k === layers.aerial ? " selected" : ""}>${esc(l)}</option>`).join("")}</select></label>
            <label><input type="checkbox" id="l-all" checked /> Overlays</label>
            <details class="overlay-menu"><summary>Choose overlays</summary><div>${OVERLAY_LIST.map(([id, label]) => `<label><input type="checkbox" data-overlay="${id}" ${overlays[id] ? "checked" : ""}/> ${esc(label)}</label>`).join("")}</div></details>
            <span style="margin-left:auto">Drag to move · scroll or pinch to zoom · click to inspect</span>
          </div>
          <div class="plan-tools" id="tools-2d">
            <label><input type="checkbox" id="l-dims" checked /> Dimensions</label>
            <span class="small">${frontNote}</span>
            <span style="margin-left:auto">Click any object to inspect it</span>
          </div>
          <div class="plan-tools" id="tools-carport"><span class="small">Every spot: the rules and a real car route.</span></div>
          <div class="plan-tools" id="tools-street"><span>Free outside viewers, opened at this house in a new tab.</span></div>
          <div class="plan-tools" id="tools-3d"><span>Drag to rotate · scroll to zoom · right-drag to move. Shapes from 3D BAG (CC BY 4.0).</span></div>
          <div class="plan-tools"><label><input type="checkbox" id="l-dev" ${developer ? "checked" : ""} /> Developer details in the Inspector</label></div>
          <div class="legend" id="legend">${legend(initialView === "map" ? "map" : "plan")}</div>
        </div>

      </div>
      <aside class="side">
        <div class="card" id="inspector"></div>
        <div class="card">
          <h2>This plot</h2>
          <dl class="facts">
            <dt>Plot</dt><dd>${esc(ctx.plot.id)}, ${m2(ctx.plot.areaM2)}${L.plotWidthM ? `<div class="small muted">${L.plotWidthM} m wide × ${L.plotDepthM} m deep</div>` : ""}</dd>
            <dt>House</dt><dd>${esc(HOUSE_TYPE_TEXT[ctx.houseType] ?? ctx.houseType)}${house?.bouwjaar ? `, built ${house.bouwjaar}` : ""}<div class="small muted">${ms.houseLengthM ? `${ms.houseLengthM} × ${ms.houseWidthM} m` : "Size unknown"}${ms.houseHeightM !== undefined ? `, ${ms.houseHeightM} m high` : ""}${house?.heights?.storeys ? `, ~${house.heights.storeys} storeys` : ""}</div></dd>
            ${L.setbacks ? `<dt>Yard</dt><dd>${L.setbacks.frontM} m in front, ${L.setbacks.rearM} m garden behind</dd>` : ""}
            <dt>Car access</dt><dd><span class="pill ${ACCESS_TEXT[ctx.access.level]?.cls ?? "grey"}">${esc(ACCESS_TEXT[ctx.access.level]?.label ?? ctx.access.level)}</span><div class="small muted" style="margin-top:4px">${esc(ctx.access.reason)}</div></dd>
            <dt>Other buildings</dt><dd>${ctx.outbuildings.length ? ctx.outbuildings.map((b) => esc(b.label ?? "Outbuilding")).join("; ") : "None registered"}</dd>
            <dt>Shared walls</dt><dd>${plotEdges.has("shared-wall") ? "Yes" : "None found"}</dd>
            <dt>Garden obstacles</dt><dd>${obstacleText(ctx)}</dd>
            <dt>Registered trees</dt><dd>${ctx.trees === null ? "Unknown" : ctx.trees.length ? `${ctx.trees.length} nearby` : "None nearby"}</dd>
          </dl>
        </div>
        ${legalCard(ctx)}
        ${permitCard(ctx)}
        <details class="card">
          <summary><h3>Surroundings</h3><span class="sumnote">${ctx.sides.length} sides</span></summary>
          ${ctx.sides
            .map(
              (s) =>
                `<div class="qrow"><div><div>${esc(SIDE_TEXT[s.side] ?? s.side)} <span class="small muted">(${s.lengthM} m)</span></div>${s.parts
                  .map((p) => `<div class="small muted">${esc(p.label)}: ${p.lengthM} m</div>`)
                  .join("")}${
                  s.roadBeyond
                    ? `<div class="small">Road ${s.roadBeyond.acrossM} m beyond, across ${esc(s.roadBeyond.via.map((v) => VIA_TEXT[v] ?? SURFACE_TEXT[v] ?? v).join(" and "))} (${s.roadBeyond.lengthM} m of boundary)</div>`
                    : ""
                }</div></div>`,
            )
            .join("")}
        </details>
        <details class="card"${ctx.flags.length ? " open" : ""}>
          <summary><h3>Worth knowing</h3><span class="sumnote">${ctx.flags.length || "nothing unusual"}</span></summary>
          ${
            ctx.flags.length
              ? ctx.flags
                  .map(
                    (f) =>
                      `<div class="flag"><span class="dot"></span><span>${esc(FLAG_TEXT[f.code] ?? f.detail)}</span></div>`,
                  )
                  .join("")
              : ""
          }
        </details>
        <details class="card"><summary><h3>Data quality</h3></summary>${qualityCard(ctx.quality)}</details>
      </aside>
    </div>`;

  const viewEl = root.querySelector<HTMLElement>("#view");
  const inspEl = root.querySelector<HTMLElement>("#inspector");
  const devBox = root.querySelector<HTMLInputElement>("#l-dev");
  const tools: Record<View, HTMLElement | null> = {
    map: root.querySelector("#tools-map"),
    "2d": root.querySelector("#tools-2d"),
    "3d": root.querySelector("#tools-3d"),
    street: root.querySelector("#tools-street"),
    carport2d: root.querySelector("#tools-carport"),
    carport3d: null,
  };
  let carportView: { dispose(): void } | undefined;
  let carportKind: View | undefined;
  let mountingCarport = false;
  const legendEl = root.querySelector<HTMLElement>("#legend");

  let mounting3d = false;
  let mountingMap = false;
  const drawInspector = () => {
    if (inspEl) inspEl.innerHTML = renderInspector(ctx, selected, devBox?.checked ?? false);
  };
  const draw = async () => {
    if (!viewEl) return;
    (Object.keys(tools) as View[]).forEach((v) => {
      const t = tools[v];
      if (t)
        t.style.display = v === view || (v === "carport2d" && view === "carport3d") ? "" : "none";
    });
    root
      .querySelectorAll<HTMLButtonElement>(".tabs button")
      .forEach((b) => b.classList.toggle("on", b.dataset.view === view));
    if (legendEl && (view === "map" || view === "2d")) {
      const kind = view === "map" ? "map" : "plan";
      if (legendEl.dataset.kind !== kind) {
        legendEl.innerHTML = legend(kind);
        legendEl.dataset.kind = kind;
      }
    }
    if (legendEl)
      legendEl.style.display =
        view === "3d" || view === "street" || view === "carport2d" || view === "carport3d"
          ? "none"
          : "";
    if (view !== carportKind) {
      carportView?.dispose();
      carportView = undefined;
      carportKind = undefined;
    }
    if (view !== "3d") {
      scene?.dispose();
      scene = undefined;
    }
    if (view !== "map") disposeMap();
    if (view === "map") {
      if (mapView) mapView.setSelected(selected);
      else if (!mountingMap) {
        viewEl.className = "";
        viewEl.innerHTML = `<div class="loading" style="padding:30px"><div class="spinner"></div>Loading the map…</div>`;
        mountingMap = true;
        try {
          const { mountMap } = await import("../map.ts");
          if (view === "map") {
            mapView = mountMap(viewEl, ctx, {
              aerial: layers.aerial,
              overlays,
              ...(selected ? { selected } : {}),
              onSelect: (key) => {
                selected = key;
                drawInspector();
              },
            });
          }
        } catch (err) {
          console.error(err);
          viewEl.innerHTML = message3d(
            "The map could not be loaded",
            "The site was probably updated while this page was open.",
            true,
          );
        } finally {
          mountingMap = false;
        }
      }
    } else if (view === "carport2d" || view === "carport3d") {
      if (!carportView && !mountingCarport) {
        viewEl.className = "";
        viewEl.innerHTML = `<div class="loading" style="padding:30px"><div class="spinner"></div>Planning the car's routes and finding good carport spots…</div>`;
        mountingCarport = true;
        const kind = view;
        try {
          const mod =
            kind === "carport2d"
              ? await import("../carport2d.ts")
              : await import("../carport3d.ts");
          const mount = "mountCarport2D" in mod ? mod.mountCarport2D : mod.mountCarport3D;
          if (view === kind) {
            carportView = await mount(viewEl, ctx);
            carportHandle = carportView;
            carportKind = kind;
          }
        } catch (err) {
          console.error(err);
          viewEl.innerHTML = message3d(
            "The carport check could not be loaded",
            "The site was probably updated while this page was open.",
            true,
          );
        } finally {
          mountingCarport = false;
        }
      }
    } else if (view === "street") {
      viewEl.className = "";
      viewEl.innerHTML = lookAround(ctx);
    } else if (view === "2d") {
      viewEl.className = "";
      viewEl.innerHTML = drawWorkspacePlan(ctx, selected, dims);
    } else if (!scene && !mounting3d) {
      viewEl.className = "view3d";
      viewEl.innerHTML = `<div class="loading" style="padding:30px"><div class="spinner"></div>Building the 3D model…</div>`;
      mounting3d = true;
      try {
        scene = await open3d(viewEl, ctx, () => view === "3d");
      } finally {
        mounting3d = false;
      }
    }
    drawInspector();
  };

  root.querySelectorAll<HTMLButtonElement>(".tabs button").forEach((b) =>
    b.addEventListener("click", () => {
      view = (b.dataset.view as View) ?? "map";
      rememberView(view);
      void draw();
    }),
  );
  viewEl?.addEventListener("click", (e) => {
    if (view !== "2d") return; // the map handles its own clicks; 3D has none
    selected = (e.target as Element).closest("[data-sel]")?.getAttribute("data-sel") ?? undefined;
    void draw();
  });
  if (inspEl) bindAnswers(inspEl, () => void draw());
  root.querySelector<HTMLSelectElement>("#l-aerial")?.addEventListener("change", (e) => {
    layers.aerial = (e.target as HTMLSelectElement).value;
    mapView?.setAerial(layers.aerial);
  });
  const overlayBoxes = [...root.querySelectorAll<HTMLInputElement>("input[data-overlay]")];
  const allBox = root.querySelector<HTMLInputElement>("#l-all");
  const syncAll = () => {
    if (!allBox) return;
    const on = overlayBoxes.filter((b) => b.checked).length;
    allBox.checked = on > 0;
    allBox.indeterminate = on > 0 && on < overlayBoxes.length;
  };
  overlayBoxes.forEach((box) =>
    box.addEventListener("change", () => {
      const id = box.dataset.overlay as OverlayId;
      overlays[id] = box.checked;
      mapView?.setOverlay(id, box.checked);
      syncAll();
    }),
  );
  allBox?.addEventListener("change", () => {
    for (const box of overlayBoxes) {
      box.checked = allBox.checked;
      const id = box.dataset.overlay as OverlayId;
      overlays[id] = box.checked;
      mapView?.setOverlay(id, box.checked);
    }
    allBox.indeterminate = false;
  });
  root.querySelector<HTMLInputElement>("#l-dims")?.addEventListener("change", (e) => {
    dims = (e.target as HTMLInputElement).checked;
    void draw();
  });
  devBox?.addEventListener("change", drawInspector);
  await draw();
}
