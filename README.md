# Vergunplan (VergunBuy)

**See what fits on a Dutch plot before you buy or build.**

Vergunplan takes a real address and works out where a carport can stand on that plot, whether it
needs a permit, and why. It reads only open government data, applies the municipality's own rules
from a versioned file, and shows every step, source and rule behind each answer.

[![CI](https://github.com/PrAnAvM5/VergunBuy/actions/workflows/ci.yml/badge.svg)](https://github.com/PrAnAvM5/VergunBuy/actions/workflows/ci.yml)
[![Deploy site](https://github.com/PrAnAvM5/VergunBuy/actions/workflows/pages.yml/badge.svg)](https://github.com/PrAnAvM5/VergunBuy/actions/workflows/pages.yml)

**Live site:** https://pranavm5.github.io/VergunBuy/

> Status: submitted with the DIiA group report on 14 December 2026. The version described in the
> report is tagged `report-submitted-2026-12-14`; after that, only the daily rule snapshot changes.

> Pilot scope: the municipality of **Woensdrecht** (Hoogerheide, Huijbergen, Ossendrecht, Putte,
> Woensdrecht) and one renovation type, **carports**. Vergunplan gives information, not legal advice.

![Carport planner: numbered spots, car route, legend and rule checks](docs/images/carport-2d.png)

---

## Contents

- [What it does](#what-it-does)
- [Principles](#principles)
- [How it works](#how-it-works)
- [Repository layout](#repository-layout)
- [Data sources](#data-sources)
- [Getting started](#getting-started)
- [Configuration](#configuration)
- [Testing and validation](#testing-and-validation)
- [Deployment and automation](#deployment-and-automation)
- [Known limitations](#known-limitations)
- [Further documentation](#further-documentation)

## What it does

| Feature            | Description                                                                                                                                                                                                                             |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Address lookup     | Postcode + house number (and addition) → the house, its plot and its surroundings, live: median 2.9 s, 90% within 4.8 s (452 random lookups).                                                                                           |
| Plot views         | Aerial map, 2D plan with measured front yard and garden, and a 3D view built from 3D BAG and the national laser scan.                                                                                                                   |
| Carport planner    | Finds up to six spots for a single, double or custom carport, plans a real car route in and out of each (median 2.8 s for four scenarios), and colours them green, amber or red. Drag, resize and turn a carport to test your own spot. |
| Rule checks        | 18 checks per spot in four groups: A feasible (fit, car access), B permit-free (Bbl 2.25, 22.27, 22.28), C allowed despite the old zoning plan (22.36, 22.38, 22.39) and D rules up to date. The worst check decides the colour.        |
| Manual corrections | Remove shrubs, sheds and fences the owner could clear; confirm a lowered kerb from Street View; pick the front door on a corner house. The verdict updates at once.                                                                     |
| Carport 3D         | Seven carport styles and six car types, with an animated drive in and out.                                                                                                                                                              |
| System view        | All 17 pipeline steps with timing and status, completeness of the 10 data domains (complete, estimated or incomplete), every source used and the warnings raised (21 types).                                                            |
| How it works       | An animated data-flow diagram of the whole system, showing what each part found for the last address checked.                                                                                                                           |
| Recorded examples  | 60 real homes stored with every data response, replayed offline with identical results.                                                                                                                                                 |

## Principles

- **Zero false greens.** A spot is green only when every check passes on complete data. Missing
  data makes a check _unknown_, shown as amber with the reason.
- **Deterministic, no AI.** The same input always gives the same answer.
- **Rules are data.** The law lives in a dated JSON ruleset. Each rule cites its document, article
  and version, and a daily job checks that the rules in force have not changed. A rule whose document changed
  since it was verified, or a rule snapshot older than 7 days, makes its checks _unknown_ (?).
- **Everything is inspectable.** Every fact carries its source and certainty; every verdict links to
  its rule and data; every lookup records a full trace.
- **Data first, questions last.** The user is only asked what public data cannot answer.

## How it works

![How it works: the data-flow diagram in the app](docs/images/how-it-works.png)

```mermaid
flowchart LR
  subgraph Public["Public data (open registers)"]
    PDOK["PDOK: BAG · BRK · BGT · NWB"]
    H["3D BAG · AHN height grid · infrared photo · RCE"]
  end
  subgraph Server["Our server (Vercel, Frankfurt)"]
    L["Laser point reader"]
    P["Permit search"]
  end
  subgraph Prepared["Prepared files (GitHub Actions)"]
    Z["Zoning tiles · daily DSO rule snapshot"]
  end
  subgraph Browser["Your browser"]
    D["Data layer<br/>parallel requests, buffered answers"]
    M["Site model<br/>edges · back yard · objects · zones"]
    S["Spot search<br/>positions · car routes"]
    C["Rule checks<br/>dated ruleset"]
    V["Verdict and views"]
  end
  PDOK --> D
  H --> D
  L --> D
  P --> D
  Z --> D
  D --> M --> S --> C --> V
```

A lookup runs in six stages, all in the browser except for the few requests that need a key or
heavy processing:

1. **Address and plot.** The address, its building and the plot outline (Locatieserver, BAG, BRK).
2. **Fetch everything.** As soon as the plot is known, every request that only needs the plot
   starts at once. Answers are buffered on arrival; a public service that hangs is asked a second
   time after 2.5 s.
3. **Heavy reads.** Our server reads only the laser points near the plot and searches the municipal
   publications for permits. Rule versions come from the daily DSO snapshot, not a live call.
4. **Site model.** Each plot edge is classified (street, neighbour, ditch), the front of the house is
   found and the back yard is drawn as the municipality draws it. Garden objects come from the
   laser scan and the infrared photo.
5. **Spots and checks.** Carport positions and angles are tried across the plot (up to 240
   evaluations), each with every rule check and a car route planned on a 0.5 m grid with 8 headings
   (car 1.8 × 4.5 m, turning radius 6 m, at most 3 shunts).
6. **Verdict.** Green, amber or red per spot, with the reason, the article and the data behind
   each check.

## Repository layout

A TypeScript monorepo managed with pnpm workspaces.

| Path                                     | What it holds                                                                                                    |
| ---------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| [`apps/web`](apps/web)                   | The web app (Vite, OpenLayers, Three.js), deployed to GitHub Pages.                                              |
| [`apps/api`](apps/api)                   | A small HTTP API (Hono) on Vercel for what a browser cannot do: keyed APIs, laser point clouds, permit search.   |
| [`packages/engine`](packages/engine)     | The rules engine: pure, browser-safe TypeScript. Facts, legal concepts, carport spot search, rule checks, trace. |
| [`packages/data`](packages/data)         | Data adapters and the lookup pipeline: fetches, validates and assembles the plot context.                        |
| [`rulesets`](rulesets)                   | Versioned rule files per municipality and activity.                                                              |
| [`fixtures`](fixtures)                   | Recorded data responses for hand-checked homes, used by the tests.                                               |
| [`reports`](reports)                     | Validation runs on random homes (results, aerial check images, recordings).                                      |
| [`scripts`](scripts)                     | Recording, validation, zoning build, rule monitoring and diagnostic scripts.                                     |
| [`docs`](docs)                           | Architecture decision records and images.                                                                        |
| [`.github/workflows`](.github/workflows) | CI, deployment, scheduled checks and manual data jobs.                                                           |

## Data sources

| Source                                 | Used for                                                                         | Licence       |
| -------------------------------------- | -------------------------------------------------------------------------------- | ------------- |
| PDOK Locatieserver                     | Address search                                                                   | CC0           |
| BAG                                    | Buildings, addresses, use, build year                                            | CC0           |
| BRK cadastral map                      | Plot outlines (indicative, not legal boundaries)                                 | CC BY 4.0     |
| BGT                                    | Streets, pavements, green, water, fences, structures, street furniture           | CC0           |
| NWB road register                      | Street names and the front of the plot                                           | CC0           |
| 3D BAG                                 | Building heights and roof shapes                                                 | CC BY 4.0     |
| AHN (height grid and point cloud)      | Trees, shrubs and unregistered objects; plants vs solid objects on the plot line | CC0           |
| Infrared aerial photo (Beeldmateriaal) | Plant index: living vegetation vs paving                                         | CC BY 4.0     |
| Ruimtelijke Plannen                    | Old zoning plans: zones, safety and archaeology areas                            | Open data     |
| RCE heritage registers                 | National monuments and protected town and village views                          | Open data     |
| Woensdrecht monument list              | Municipal monuments (versioned file in the repo)                                 | Open data     |
| Municipal publications                 | Permit history on the plot, from 2014                                            | Public domain |
| DSO (Omgevingsloket)                   | Rule versions in force (daily snapshot)                                          | Open data     |

## Getting started

**Requirements:** Node 22 or later and pnpm 10.

```sh
pnpm install

pnpm --filter @vergunbuy/web dev    # web app on http://localhost:5173
pnpm dev:api                        # API on http://localhost:8787/api/health

pnpm check                          # lint, formatting, typecheck and all tests
pnpm contract-check                 # calls the real public APIs (needs internet)
```

Recorded example homes replay offline: open **Examples** in the app, or add
`?rec=<batch>/<home>` to a check URL.

## Configuration

The web app needs no configuration. The API reads its settings from environment variables, set in
the Vercel project (never in code):

| Variable          | Purpose                                                                               |
| ----------------- | ------------------------------------------------------------------------------------- |
| `DSO_API_KEY`     | DSO (Omgevingsloket) API key, for the rule documents in force (also a GitHub secret). |
| `RP_API_KEY`      | Ruimtelijke Plannen API key, the fallback when the prebuilt zoning file has no tile.  |
| `ALLOWED_ORIGINS` | CORS allowlist. Defaults to the live site and local development ports.                |
| `APP_VERSION`     | Version reported by `/api/health`.                                                    |

Keys are only ever read on the server. Responses and logs never contain them.

## Testing and validation

| Layer                               | What it covers                                                                                                                                   |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| Unit and integration tests (Vitest) | 254 tests in 30 files: geometry, back-yard rule, edges, kerb, zoning, address matching, car access, spot search, prefetching. Run on every push. |
| Recorded fixtures                   | Hand-checked homes with every data response stored; the full pipeline runs offline in the tests.                                                 |
| Recorded example homes              | 60 homes from three validation runs, replayed in the app and by `scripts/carport-report.ts`.                                                     |
| Validation runs                     | 60 homes checked by hand against aerial photos and Street View; 452 random lookups (29–30 Nov 2026), 354 assessable for a carport.               |
| Contract check                      | Weekly calls to the live public APIs to catch changes in their responses.                                                                        |

## Deployment and automation

| Workflow                            | Trigger                      | What it does                                                                                                 |
| ----------------------------------- | ---------------------------- | ------------------------------------------------------------------------------------------------------------ |
| CI                                  | Every push                   | Lint, formatting, typecheck, tests.                                                                          |
| Deploy site                         | Push to `main`               | Builds the web app, adds the zoning tiles from the `zoning-woensdrecht` release, publishes to GitHub Pages.  |
| DSO daily snapshot                  | Daily                        | Records the rule versions in force, re-checks quoted articles, redeploys the site, opens an issue on change. |
| Weekly checks                       | Mondays                      | Contract check against the live public APIs.                                                                 |
| Check the live server               | After each Vercel deployment | Smoke test of the deployed API.                                                                              |
| Build the zoning file               | Manual                       | Rebuilds the Woensdrecht zoning tiles and publishes them as a release.                                       |
| Record address / Re-record examples | Manual                       | Records data responses for new or existing example homes.                                                    |
| Validation run                      | Manual                       | Runs the live pipeline on random homes and writes a report.                                                  |
| Probes                              | Manual                       | Diagnostic probes of the data services (DSO, Ruimtelijke Plannen, AHN).                                      |

The API deploys to Vercel (region `fra1`) when `apps/api`, `packages` or the lockfile change.

## Known limitations

- **Laser data is from 2024 (AHN5).** Newer sheds, felled trees or new paving do not show. The API
  switches to AHN6 automatically once it is published.
- **Permit history starts in 2014.** Older extensions can look like part of the original house.
- **Kerb height is not measured.** Whether a kerb is lowered is confirmed by the user.
- **External safety** can show that a plot is near zoning that _could_ hold a risky installation,
  not whether one is there.
- **Old zoning plan rules are not read.** Inside a safety zone or pipeline strip, the old plan decides.
- **Rule changes need a person.** When the Bbl or the omgevingsplan gets a new version, green spots
  turn amber until the rules are re-read and the ruleset updated.
- **One municipality, one renovation type.** The engine and pipeline are generic; each municipality
  needs its zoning file, monument list and any local rules.

## Further documentation

- [Architecture decision records](docs/adr/README.md)
- [Web app](apps/web/README.md) · [API](apps/api/README.md)
- [Rules engine](packages/engine/README.md) · [Data pipeline](packages/data/README.md)
- [Rulesets](rulesets/README.md) · [Fixtures](fixtures/README.md) · [Scripts](scripts/README.md) ·
  [Validation reports](reports/README.md)

---

Vergunplan was built for the Data Intrapreneurship in Action course (JADS, 2026). Plot boundaries are
indicative and results are not legal advice. For certainty, ask the municipality or use the official
Vergunningcheck in the Omgevingsloket.
