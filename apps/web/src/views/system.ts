import { esc, qualityCard } from "../format.ts";
import { lastRun } from "../run.ts";

const STATUS_TEXT: Record<string, string> = {
  ok: "OK",
  degraded: "Finished with gaps",
  failed: "Failed",
  skipped: "Skipped",
};

export function renderSystem(root: HTMLElement): void {
  const run = lastRun();
  if (!run) {
    root.innerHTML = `
      <h1>System view</h1>
      <p class="muted" style="max-width:640px">This page shows exactly what the platform did for the last address you checked: every step, every call to a public data service, how long it took, and where anything failed or was incomplete.</p>
      <a class="btn btn-primary" href="#/">Check an address first</a>`;
    return;
  }
  const failed = run.trace.filter((s) => s.status === "failed").length;
  const degraded = run.trace.filter((s) => s.status === "degraded").length;
  const calls = run.trace.reduce((n, s) => n + s.calls.length, 0);
  const verdict = failed
    ? `<span class="pill bad">${failed} step${failed > 1 ? "s" : ""} failed</span>`
    : degraded
      ? `<span class="pill warn">${degraded} step${degraded > 1 ? "s" : ""} with gaps</span>`
      : `<span class="pill ok">All steps OK</span>`;

  root.innerHTML = `
    <div class="check-head">
      <div>
        <div class="muted small">${run.mode === "demo" ? "Recorded example" : "Live data"} · ${esc(new Date(run.startedAt).toLocaleString())}</div>
        <h1>System view</h1>
        <p class="muted" style="margin:6px 0 0">${esc(run.context?.address.label ?? `${run.query.postcode} ${run.query.number}`)}</p>
      </div>
      <div>${verdict}</div>
    </div>
    <div class="grid2">
      <div class="card">
        <h2>Pipeline</h2>
        <p class="small muted">${run.trace.length} steps, ${calls} calls to public data services, ${run.totalMs} ms in total.</p>
        <div class="status-key">
          <span><span class="pill ok">OK</span> the step worked</span>
          <span><span class="pill warn">Finished with gaps</span> some data was missing: later checks treat that part as unknown</span>
          <span><span class="pill bad">Failed</span> only its own part is lost; a missing address or plot stops the run</span>
        </div>
        ${run.mode === "demo" ? `<p class="small" style="background:var(--warn-soft);color:var(--warn);padding:8px 12px;border-radius:8px">Recorded example: these calls were replayed from real responses recorded on 24-11-2026, through the same code. No live requests were made.</p>` : ""}
        ${timeline(run)}
        <div class="pipeline">
          ${run.trace
            .map(
              (s, i) => `
            <div class="pstep ${esc(s.status)}">
              <div class="pdot ${esc(s.status)}" title="${esc(STATUS_TEXT[s.status])}"></div>
              <div>
                <h3>${i + 1}. ${esc(s.label)}</h3>
                <div class="small ${s.status === "failed" ? "" : "muted"}">${esc(s.error ?? s.summary ?? "")}</div>
                ${
                  s.calls.length
                    ? `<div class="calls">${s.calls
                        .map(
                          (c) =>
                            `${c.httpStatus === null ? "no answer" : c.httpStatus} · ${esc(c.host)}${esc(c.path)} · ${c.ms} ms`,
                        )
                        .join("<br/>")}</div>`
                    : ""
                }
              </div>
              <div class="small muted" style="text-align:right">${s.ms} ms<br/><span class="pill ${s.status === "ok" ? "ok" : s.status === "degraded" ? "warn" : s.status === "failed" ? "bad" : "grey"}">${esc(STATUS_TEXT[s.status])}</span></div>
            </div>`,
            )
            .join("")}
        </div>
        ${run.error ? `<p class="small" style="color:var(--bad)">Stopped: ${esc(run.error.message)} (${esc(run.error.code)})</p>` : ""}
      </div>
      <div class="side">
        ${run.context ? `<div class="card">${qualityCard(run.context.quality)}</div>` : ""}
        <div class="card">
          <h2>Data sources used</h2>
          ${sourcesTable(run)}
        </div>
        <div class="card">
          <h2>Flags raised</h2>
          ${
            run.context?.flags.length
              ? run.context.flags
                  .map(
                    (f) =>
                      `<div class="flag"><span class="dot"></span><span><strong title="${esc(f.code)}">${esc(flagName(f.code))}</strong><br/><span class="muted">${esc(f.detail)}</span></span></div>`,
                  )
                  .join("")
              : `<p class="small muted" style="margin:0">None.</p>`
          }
        </div>
</div>
      </div>
    </div>`;
}

/** When each step ran (steps overlap since requests start early): one bar per step. */
function timeline(run: RunResult): string {
  const steps = run.trace.filter((s) => s.startMs !== undefined && s.endMs !== undefined);
  if (!steps.length) return "";
  const end = Math.max(run.totalMs, ...steps.map((s) => s.endMs!));
  const pct = (ms: number) => ((ms / end) * 100).toFixed(2);
  return `<h3 style="margin:12px 0 6px">Timing</h3>
    <div class="timeline">${steps
      .map(
        (s) =>
          `<div class="tl-row"><span class="tl-lab">${esc(s.label.replace(/ \(.*\)$/, ""))}</span><span class="tl-track"><span class="tl-bar ${esc(s.status)}" style="left:${pct(s.startMs!)}%;width:${Math.max(0.6, Number(pct(s.endMs! - s.startMs!)))}%" title="${(s.startMs! / 1000).toFixed(2)}–${(s.endMs! / 1000).toFixed(2)} s"></span></span><span class="tl-ms">${(s.endMs! / 1000).toFixed(1)} s</span></div>`,
      )
      .join("")}</div>
    <p class="small muted">Each bar runs from when a step started to when it had its answer. Requests that only need the plot all start as soon as the plot is found, so bars overlap; the time on the right is when the step was done.</p>`;
}

/** "OUTBUILDINGS_ON_PLOT" → "Outbuildings on plot". */
function flagName(code: string): string {
  const w = code.toLowerCase().split("_").join(" ");
  return w.charAt(0).toUpperCase() + w.slice(1);
}

/** Every source this run actually called, recognised from the calls in the trace. */
const SOURCES: { match: RegExp; name: string; use: string; licence: string }[] = [
  { match: /locatieserver/, name: "PDOK Locatieserver", use: "Address search", licence: "CC0" },
  {
    match: /brk-kadastrale-kaart/,
    name: "BRK cadastral map",
    use: "Plot outline",
    licence: "CC BY 4.0",
  },
  { match: /\/bag\//, name: "BAG", use: "Buildings, addresses, use, build year", licence: "CC0" },
  { match: /3dbag/, name: "3D BAG", use: "Building heights and roofs", licence: "CC BY 4.0" },
  {
    match: /\/bgt\//,
    name: "BGT",
    use: "Streets, green, water, fences, structures, street furniture",
    licence: "CC0",
  },
  {
    match: /wegenbestand/,
    name: "NWB road register",
    use: "Street names and the front of the plot",
    licence: "CC0",
  },
  {
    match: /ahn\/wcs/,
    name: "AHN height grid",
    use: "Trees and obstacles in the garden",
    licence: "CC0",
  },
  {
    match: /api\/ahn/,
    name: "AHN point cloud (our server)",
    use: "Laser echoes: plants vs solid objects",
    licence: "CC0",
  },
  {
    match: /luchtfoto/,
    name: "Infrared aerial photo",
    use: "Plant index (living vegetation)",
    licence: "CC BY 4.0",
  },
  {
    match: /zoning|ruimtelijke|\/api\/rp/,
    name: "Ruimtelijke Plannen",
    use: "Zoning plans, safety and archaeology areas",
    licence: "Open data",
  },
  {
    match: /\/rce\/|cultuurhistorie/,
    name: "RCE heritage registers",
    use: "Monuments and protected views",
    licence: "Open data",
  },
  {
    match: /permits|repository\.overheid/,
    name: "Municipal publications (our server)",
    use: "Permit history",
    licence: "Public domain",
  },
];

function sourcesTable(run: RunResult): string {
  const counts = new Map<(typeof SOURCES)[number], number>();
  for (const step of run.trace)
    for (const c of step.calls) {
      const src = SOURCES.find((x) => x.match.test(`${c.host}${c.path}`));
      if (src) counts.set(src, (counts.get(src) ?? 0) + 1);
    }
  if (!counts.size) return `<p class="small muted">No sources were reached.</p>`;
  return `<table class="src"><tr><th>Source</th><th>Used for</th><th>Calls</th><th>Licence</th></tr>${SOURCES.filter(
    (x) => counts.has(x),
  )
    .map(
      (x) =>
        `<tr><td>${esc(x.name)}</td><td class="muted">${esc(x.use)}</td><td>${counts.get(x)}</td><td>${esc(x.licence)}</td></tr>`,
    )
    .join("")}${FILES.map(
    (f) =>
      `<tr><td>${esc(f.name)}</td><td class="muted">${esc(f.use)}</td><td class="muted">file</td><td>${esc(f.licence)}</td></tr>`,
  ).join("")}</table>`;
}

/** Read from files that ship with the site (prepared ahead), so they make no call per lookup. */
const FILES = [
  { name: "Woensdrecht monument list", use: "Municipal monuments", licence: "Open data" },
  {
    name: "DSO rule snapshot (daily)",
    use: "Are the rules still the verified ones",
    licence: "Open data",
  },
];
