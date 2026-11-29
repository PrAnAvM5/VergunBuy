/**
 * How it works: one picture of where the data flows. Public registers feed the browser, a small
 * server handles what a browser cannot, prepared files come from scheduled jobs, and the rules
 * engine turns it all into a verdict. Dots run along the arrows; every part is clickable and
 * shows what it did for the last address checked; "Play a lookup" lights one stage at a time.
 */
import { rectangle, type Polygon } from "@vergunbuy/engine";
import type { TraceStep } from "@vergunbuy/engine";
import { clearAll, getSession, type Session } from "../carportSession.ts";
import { esc } from "../format.ts";
import { lastRun, type RunResult } from "../run.ts";

type Kind = "pub" | "srv" | "pre" | "app" | "eng";
interface Node {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  title: string;
  sub: string;
  kind: Kind;
  group: string;
  what: string;
  /** Trace steps whose summaries say what this part found. */
  steps: string[];
}

const W = 1216;
const H = 830;
const CH = 56;
const COL = { a: 40, b: 300, d: 560, e: 780, o: 1020 };
const CW = { a: 190, b: 190, d: 150, e: 170, o: 180 };
const ROW = [0, 130, 210, 290, 370, 450, 530, 610, 690, 770];
const ENGINE_Y = { model: 290, search: 450, checks: 610 };

const KIND_LABEL: Record<Kind, string> = {
  pub: "Public register",
  srv: "Our server",
  pre: "Prepared files",
  app: "Your browser",
  eng: "Rules engine",
};

const src = (
  row: number,
  id: string,
  title: string,
  sub: string,
  group: string,
  what: string,
  steps: string[],
): Node => ({
  id,
  x: COL.a,
  y: ROW[row]! - CH / 2,
  w: CW.a,
  h: CH,
  title,
  sub,
  kind: id === "gh" ? "pre" : "pub",
  group,
  what,
  steps,
});
const mid = (
  row: number,
  id: string,
  title: string,
  sub: string,
  kind: Kind,
  group: string,
  what: string,
  steps: string[],
): Node => ({
  id,
  x: COL.b,
  y: ROW[row]! - CH / 2,
  w: CW.b,
  h: CH,
  title,
  sub,
  kind,
  group,
  what,
  steps,
});
const eng = (
  id: keyof typeof ENGINE_Y,
  title: string,
  sub: string,
  what: string,
  steps: string[],
): Node => ({
  id,
  x: COL.e,
  y: ENGINE_Y[id] - CH / 2,
  w: CW.e,
  h: CH,
  title,
  sub,
  kind: "eng",
  group: id,
  what,
  steps,
});

const NODES: Node[] = [
  src(
    1,
    "pdok",
    "PDOK registers",
    "BAG · BRK · BGT · NWB",
    "first",
    "The national registers for addresses and buildings (BAG), plot outlines (BRK), streets, green and water (BGT) and roads (NWB). Read straight from your browser.",
    ["find-address", "brk-plot", "bag-buildings", "bgt-public"],
  ),
  src(
    2,
    "bag3d",
    "3D BAG",
    "building heights",
    "direct",
    "Building heights and roof shapes, measured from the national laser scan.",
    ["3dbag-heights"],
  ),
  src(
    3,
    "ahn",
    "AHN height grid",
    "laser heights",
    "direct",
    "A grid of laser-measured heights over the garden: what stands above the ground, and how tall. This is how garden trees, shrubs and unregistered sheds are found.",
    ["ahn-obstacles"],
  ),
  src(
    4,
    "cloud",
    "AHN point cloud",
    "raw laser echoes",
    "server",
    "The raw laser points. Too heavy for a browser, so our server reads only the points near the plot.",
    ["plot-line"],
  ),
  src(
    5,
    "ir",
    "Infrared photo",
    "aerial photo",
    "direct",
    "An aerial photo with an infrared band, where living plants stand out from paving and walls.",
    ["plot-line"],
  ),
  src(
    6,
    "rce",
    "RCE heritage",
    "monuments, views",
    "direct",
    "National monuments and protected town and village views.",
    ["heritage"],
  ),
  src(
    7,
    "pubs",
    "Publications",
    "municipal gazette",
    "server",
    "The municipality’s official announcements, where permits are published.",
    ["permit-history"],
  ),
  src(
    8,
    "dso",
    "DSO rule register",
    "rules in force",
    "server",
    "The national register of which rule documents are in force, and which drafts are coming. A daily job keeps a snapshot.",
    [],
  ),
  src(
    9,
    "gh",
    "GitHub Actions",
    "scheduled builds",
    "prep",
    "Scheduled jobs that prepare data ahead of any lookup (the zoning tiles, the rule snapshot) and run the tests before each release.",
    [],
  ),
  mid(
    4,
    "srvLaser",
    "Laser point reader",
    "our server",
    "srv",
    "server",
    "Reads only the laser points near the plot from the national files and sorts each echo into plant or solid object.",
    ["plot-line"],
  ),
  mid(
    7,
    "srvPermit",
    "Permit search",
    "our server",
    "srv",
    "server",
    "Searches the municipal publications for this address.",
    ["permit-history"],
  ),
  mid(
    8,
    "srvRules",
    "Rule check",
    "our server · key",
    "srv",
    "server",
    "Asks the DSO register which rules are in force. It needs an API key, which never leaves the server.",
    [],
  ),
  mid(
    9,
    "prep",
    "Zoning tiles, snapshot",
    "prepared files",
    "pre",
    "prep",
    "All zoning plans of Woensdrecht cut into 500 m tiles, plus the daily rule snapshot, shipped with the site so a lookup reads a few small files.",
    ["zoning-plans"],
  ),
  {
    id: "data",
    x: COL.d,
    y: 100,
    w: CW.d,
    h: 700,
    title: "Data layer",
    sub: "starts every request the moment the plot is known",
    kind: "app",
    group: "data",
    what: "Finds the address and plot first, then starts every other request at once. Answers are stored as they arrive; a public service that hangs is asked again after 2.5 s.",
    steps: [],
  },
  eng(
    "model",
    "Site model",
    "edges, back yard, objects",
    "Turns raw data into facts: which plot edge faces the street, where the back yard is, what stands in the garden, which zones lie on the plot.",
    ["classify-edges"],
  ),
  eng(
    "search",
    "Spot search",
    "positions · car routes",
    "Tries carport positions and angles across the plot and plans a real car route to each.",
    [],
  ),
  eng(
    "checks",
    "Rule checks",
    "dated ruleset",
    "Runs every check from the dated ruleset. A spot is green only when every check passes on complete data.",
    [],
  ),
];

/** Arrows: [x1, y1, x2, y2, group]; horizontal or vertical. */
function arrows(): [number, number, number, number, string][] {
  const out: [number, number, number, number, string][] = [];
  for (const n of NODES.filter((n) => n.x === COL.a)) {
    const cy = n.y + CH / 2;
    const m = NODES.find((x) => x.x === COL.b && x.y === n.y);
    if (m) {
      out.push([COL.a + CW.a, cy, COL.b - 2, cy, n.group]);
      out.push([COL.b + CW.b, cy, COL.d - 2, cy, n.group]);
    } else out.push([COL.a + CW.a, cy, COL.d - 2, cy, n.group]);
  }
  const cx = COL.e + CW.e / 2;
  out.push([COL.d + CW.d, ENGINE_Y.model, COL.e - 2, ENGINE_Y.model, "model"]);
  out.push([cx, ENGINE_Y.model + CH / 2, cx, ENGINE_Y.search - CH / 2 - 2, "search"]);
  out.push([cx, ENGINE_Y.search + CH / 2, cx, ENGINE_Y.checks - CH / 2 - 2, "checks"]);
  out.push([COL.e + CW.e, ENGINE_Y.checks, COL.o - 2, ENGINE_Y.checks, "out"]);
  return out;
}

const STAGES: { name: string; text: string; groups: string[]; nodes: string[] }[] = [
  { name: "All at once", text: "every part working together", groups: [], nodes: [] },
  {
    name: "1 · Address and plot",
    text: "the browser asks PDOK for the address, the building and the plot",
    groups: ["first"],
    nodes: ["pdok", "data"],
  },
  {
    name: "2 · Fetch everything",
    text: "with the plot known, all requests start at once",
    groups: ["first", "direct", "prep"],
    nodes: ["pdok", "bag3d", "ahn", "ir", "rce", "gh", "prep", "data"],
  },
  {
    name: "3 · Heavy reads",
    text: "our server handles laser points, permits and the rule register",
    groups: ["server"],
    nodes: ["cloud", "pubs", "dso", "srvLaser", "srvPermit", "srvRules", "data"],
  },
  {
    name: "4 · Site model",
    text: "raw data becomes facts about the plot",
    groups: ["model"],
    nodes: ["data", "model"],
  },
  {
    name: "5 · Spots and checks",
    text: "positions, car routes, every rule",
    groups: ["search", "checks"],
    nodes: ["model", "search", "checks"],
  },
  {
    name: "6 · Verdict",
    text: "the answer, with every reason",
    groups: ["out"],
    nodes: ["checks", "result"],
  },
];

const COLOUR: Record<string, string> = { green: "#2f7d4f", amber: "#c98a1b", red: "#b23a3a" };

export function renderAbout(root: HTMLElement): void {
  const run = lastRun();
  const address = run?.context?.address.label;
  root.innerHTML = `
    <div class="flow-page">
      <div class="muted small">How it works</div>
      <h1>Where the data flows</h1>
      <p class="muted flow-lead">Public registers feed your browser, a small server handles what a browser cannot, and the rules engine turns it all into a verdict. Click any part, or play one lookup${address ? ` for <b>${esc(address)}</b>` : ""}.</p>
      <div class="flow-bar">
        <button class="btn btn-primary" data-act="play">Play a lookup</button>
        <span class="flow-stage"><b data-stage-name>All at once</b> <span class="muted" data-stage-text>every part working together</span></span>
        <span class="flow-gap"></span>
        <label class="flow-tog"><input type="checkbox" data-act="anim" checked> Animate</label>
        <label class="flow-tog"><input type="checkbox" data-act="out" checked> Show result</label>
      </div>
      <div class="flow-wrap"><div class="flow-host" style="width:${W}px;height:${H}px">${diagram()}</div></div>
      <div class="card flow-info">
        <div><div class="flow-kind" data-info-kind></div><h2 data-info-title></h2><p data-info-what></p></div>
        <div class="flow-found"><div class="flow-kind">${address ? `For ${esc(address)}` : "For your address"}</div><p data-info-found></p></div>
      </div>
    </div>`;

  const host = root.querySelector<HTMLElement>(".flow-host")!;
  const wrap = root.querySelector<HTMLElement>(".flow-wrap")!;
  const fit = () => {
    const s = Math.min(1, wrap.clientWidth / W);
    host.style.transform = `scale(${s})`;
    wrap.style.height = `${Math.ceil(H * s)}px`;
  };
  fit();
  const ro = new ResizeObserver(fit);
  ro.observe(wrap);

  let session: Session | null = null;
  let stage = 0;
  let playing = false;
  let sel = "data";

  const show = () => {
    const st = STAGES[stage]!;
    root.querySelector("[data-stage-name]")!.textContent = st.name;
    root.querySelector("[data-stage-text]")!.textContent = st.text;
    host.querySelectorAll<SVGGElement>("[data-g]").forEach((g) => {
      const on = stage === 0 || st.groups.includes(g.dataset.g!);
      g.classList.toggle("dim", !on);
    });
    host.querySelectorAll<HTMLElement>("[data-node]").forEach((b) => {
      b.classList.toggle("sel", b.dataset.node === sel);
      b.classList.toggle("lit", stage > 0 && st.nodes.includes(b.dataset.node!));
    });
    root.querySelector<HTMLButtonElement>('[data-act="play"]')!.textContent = playing
      ? "Pause"
      : stage > 0
        ? "Resume"
        : "Play a lookup";
    info();
  };

  const info = () => {
    const n = NODES.find((x) => x.id === sel);
    const kind = n ? KIND_LABEL[n.kind] : "Result";
    const title = n ? n.title : "Verdict";
    const what = n
      ? n.what
      : "The best spots, each with its colour, its reasons and the rule behind every check.";
    root.querySelector("[data-info-kind]")!.textContent = kind;
    root.querySelector("[data-info-title]")!.textContent = title;
    root.querySelector("[data-info-what]")!.textContent = what;
    root.querySelector("[data-info-found]")!.textContent = found(sel, run, session);
  };

  const timer = setInterval(() => {
    if (!root.isConnected) {
      clearInterval(timer);
      ro.disconnect();
      return;
    }
    if (!playing) return;
    stage += 1;
    if (stage >= STAGES.length) {
      stage = 0;
      playing = false;
    }
    show();
  }, 2600);

  root.addEventListener("click", (e) => {
    const t = e.target as HTMLElement;
    const node = t.closest<HTMLElement>("[data-node]");
    if (node) {
      sel = node.dataset.node!;
      show();
      return;
    }
    if (t.closest('[data-act="play"]')) {
      if (!playing && stage === 0) stage = 1;
      playing = !playing;
      show();
    }
  });
  root.addEventListener("change", (e) => {
    const t = e.target as HTMLInputElement;
    if (t.dataset.act === "anim") {
      const svg = host.querySelector<SVGSVGElement>("svg.flow-svg")!;
      if (t.checked) svg.unpauseAnimations();
      else svg.pauseAnimations();
      host.classList.toggle("still", !t.checked);
    } else if (t.dataset.act === "out") {
      host.classList.toggle("no-result", !t.checked);
    } else if (t.dataset.act === "clear" && session) {
      clearAll(session, t.checked);
    }
  });

  show();
  // The result panel: the real plot, house and spots of the last address checked.
  const ctx = run?.context;
  const panel = host.querySelector<HTMLElement>("[data-result]")!;
  if (!ctx) {
    panel.innerHTML = `<p class="small muted">Check an address to see its own plot and spots here.</p><a class="btn" href="#/">Check an address</a>`;
    return;
  }
  panel.innerHTML = `<p class="small muted">Finding carport spots…</p>`;
  void getSession(ctx).then((s) => {
    if ("gate" in s) {
      panel.innerHTML = `<p class="small">${esc(s.gate)}</p>`;
      return;
    }
    session = s;
    const paint = () => {
      if (!root.isConnected) {
        s.listeners.delete(paint);
        return;
      }
      panel.innerHTML = resultPanel(s, run!);
      info();
    };
    s.listeners.add(paint);
    paint();
  });
}

function diagram(): string {
  const heads: [number, string][] = [
    [COL.a, "Public data"],
    [COL.b, "Our server · prepared"],
    [COL.d, "Your browser"],
    [COL.e, "Rules engine"],
    [COL.o, "Result"],
  ];
  const arr = arrows();
  const lines = arr
    .map(
      ([x1, y1, x2, y2, g], i) =>
        `<g data-g="${g}"${g === "out" ? ' class="res-part"' : ""}><path id="fa${i}" d="M${x1} ${y1}L${x2} ${y2}" class="flow-line" marker-end="url(#flow-head)"/>` +
        [0, 1.2]
          .map(
            (d) =>
              `<circle r="4" class="flow-dot"><animateMotion dur="2.4s" begin="-${d}s" repeatCount="indefinite" path="M${x1} ${y1}L${x2} ${y2}"/></circle>`,
          )
          .join("") +
        `</g>`,
    )
    .join("");
  const svg = `<svg class="flow-svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" aria-hidden="true"><defs><marker id="flow-head" orient="auto" markerWidth="8" markerHeight="8" refX="6" refY="4"><path d="M0 0L8 4L0 8Z" fill="#a9a293"/></marker></defs>${lines}</svg>`;
  const nodes = NODES.map(
    (n) =>
      `<button class="flow-node k-${n.kind}" data-node="${n.id}" style="left:${n.x}px;top:${n.y}px;width:${n.w}px;height:${n.h}px"><span><b>${esc(n.title)}</b><br><small>${esc(n.sub)}</small></span></button>`,
  ).join("");
  const labels = heads
    .map(
      ([x, t]) =>
        `<div class="flow-colh${t === "Result" ? " res-part" : ""}" style="left:${x}px">${t}</div>`,
    )
    .join("");
  const result = `<div class="flow-result res-part" style="left:${COL.o}px;top:200px;width:${CW.o}px"><button class="flow-res-head" data-node="result"><b>Result</b><br><small>click for details</small></button><div data-result></div></div>`;
  return labels + svg + nodes + result;
}

function stepSummary(run: RunResult | null, ids: string[]): string[] {
  if (!run) return [];
  return ids
    .map((id) => run.trace.find((s: TraceStep) => s.id === id))
    .filter((s): s is TraceStep => !!s && !!(s.summary ?? s.error))
    .map((s) => (s.summary ?? s.error)!);
}

function found(sel: string, run: RunResult | null, s: Session | null): string {
  if (!run) return "Check an address and come back: every part then shows what it found for it.";
  if (sel === "data") {
    const calls = run.trace.reduce((n, st) => n + st.calls.length, 0);
    const failed = run.trace.filter((st) => st.status === "failed").length;
    return `${run.trace.length} steps, ${calls} calls to public data services, ${(run.totalMs / 1000).toFixed(1)} s in total${failed ? `, ${failed} failed` : ", none failed"}.`;
  }
  if (sel === "search" || sel === "checks" || sel === "result") {
    if (!s) return "Open the result: the spot search runs when you check an address.";
    const best = s.opts[0];
    if (sel === "search")
      return `${s.opts.length} spot${s.opts.length === 1 ? "" : "s"} kept for a ${s.size.widthM} × ${s.size.lengthM} m carport.`;
    if (sel === "checks")
      return best
        ? `${best.verdict.checks.length} checks per spot; spot 1 passes ${best.verdict.checks.filter((c) => c.outcome === "pass").length}.`
        : "No spot to check.";
    return best ? `Spot 1: ${best.verdict.headline}` : "No spot found on this plot.";
  }
  if (sel === "dso" || sel === "srvRules")
    return "Rules checked against the daily snapshot before any verdict is given.";
  if (sel === "gh") return "Built the zoning tiles and the rule snapshot this lookup used.";
  const n = NODES.find((x) => x.id === sel);
  const lines = n ? stepSummary(run, n.steps) : [];
  return lines.length ? lines.join(" · ") : "Not used for this address.";
}

/** The real plot, house and spots, drawn small. */
function resultPanel(s: Session, run: RunResult): string {
  const plot = s.site.plot;
  const xs = plot.map((p) => p[0]);
  const ys = plot.map((p) => p[1]);
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const BW = 140;
  const BH = 170;
  const k = Math.min(BW / (x1 - x0), BH / (y1 - y0));
  const ox = (BW - (x1 - x0) * k) / 2;
  const oy = (BH - (y1 - y0) * k) / 2;
  const pt = (p: readonly [number, number]) =>
    `${(ox + (p[0] - x0) * k).toFixed(1)},${(oy + (y1 - p[1]) * k).toFixed(1)}`;
  const poly = (pg: Polygon) => pg.map(pt).join(" ");
  const spots = s.opts
    .map((o, i) => {
      const r = rectangle(o.placement);
      const c = COLOUR[o.verdict.colour] ?? "#5a5e66";
      const mx = r.reduce((a, p) => a + p[0], 0) / r.length;
      const my = r.reduce((a, p) => a + p[1], 0) / r.length;
      const [tx, ty] = pt([mx, my]).split(",");
      return `<polygon points="${poly(r)}" fill="${c}" fill-opacity="0.18" stroke="${c}" stroke-width="1.5"/><text x="${tx}" y="${Number(ty) + 3.5}" font-size="10" font-weight="700" text-anchor="middle" fill="${c}">${i + 1}</text>`;
    })
    .join("");
  const best = s.opts[0];
  const greens = s.opts.filter((o) => o.verdict.colour === "green").length;
  const q = run.query;
  return `<svg width="${BW}" height="${BH}" viewBox="0 0 ${BW} ${BH}" class="flow-mini" role="img" aria-label="Plot with ${s.opts.length} carport spots">
      <polygon points="${poly(plot)}" fill="#f3f7ef" stroke="#4c6b3c" stroke-width="1.5"/>
      ${s.site.house.map((h) => `<polygon points="${poly(h.outline)}" fill="#7b6cd9"/>`).join("")}
      ${spots}
    </svg>
    <p class="flow-verdict">${best ? `<b style="color:${COLOUR[best.verdict.colour]}">Spot 1</b> ${esc(best.verdict.headline)}` : "No spot found."}</p>
    <p class="small muted">${s.opts.length} spots · ${greens} green</p>
    <label class="flow-tog"><input type="checkbox" data-act="clear" ${s.cleared.size ? "checked" : ""}> Remove objects (not trees)</label>
    <a class="small" href="#/check/${esc(q.postcode)}/${esc(q.number)}${q.addition ? `/${esc(q.addition)}` : ""}?view=carport2d">Open in Carport 2D</a>`;
}
