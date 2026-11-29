# Scripts

Command-line tools for recording data, validating the pipeline and keeping the rules current.
Run TypeScript scripts with `pnpm tsx scripts/<name>.ts` from the repository root. Scripts marked
_network_ call the live public services; the others run offline on recorded data.

## Data and builds

| Script                | Network | What it does                                                                                                    |
| --------------------- | ------- | --------------------------------------------------------------------------------------------------------------- |
| `record.ts`           | yes     | Records every data response for one or more addresses into `fixtures/`. Usage: `record.ts 4631CC:1 4641HR:10:a` |
| `rerecord.ts`         | yes     | Re-records the example homes of every validation run, keeping the same homes.                                   |
| `build-zoning.ts`     | yes     | Builds the Woensdrecht zoning tiles file (old zoning plans in 500 m tiles) for the release.                     |
| `validation-index.ts` | no      | Copies the validation runs into the web app so the example homes open on the site. Runs before every web build. |

## Validation and reports

| Script                                  | Network | What it does                                                                                        |
| --------------------------------------- | ------- | --------------------------------------------------------------------------------------------------- |
| `validate.ts`                           | yes     | Validation run on random homes across the five villages. Usage: `validate.ts [perVillage=4] [seed]` |
| `validate_images.py`                    | yes     | Aerial check image per validated home (plot, house, outbuildings, crossings).                       |
| `replay-validation.ts`                  | no      | Replays a validation run from its recordings, to compare pipeline changes on the same homes.        |
| `carport-report.ts`                     | no      | Runs the carport engine on every example home: spots, routes, what keeps #1 from green, timing.     |
| `carport-debug.ts`                      | no      | Draws one recorded home's carport analysis as SVG: plot, house, back yard, car reach, spots.        |
| `check-exits.ts`                        | no      | Checks that every drive-out leaves where the car came in, on all example homes.                     |
| `legal-report.ts`, `legal-reasons.ts`   | no      | Legal facts per fixture home, and why the safety exception is not clear where it is not.            |
| `permit-report.ts`                      | no      | Prints the permit history of every recorded fixture home.                                           |
| `sweep-obstacles.ts`, `sweep_images.py` | yes     | Garden-object sweep over the example homes, with check images per height threshold.                 |

## Rules and contracts

| Script              | Network   | What it does                                                                                                     |
| ------------------- | --------- | ---------------------------------------------------------------------------------------------------------------- |
| `dso-snapshot.ts`   | yes (key) | Records which rule documents and drafts are in force; run daily by `dso-daily.yml`.                              |
| `rule-recheck.ts`   | no        | Compares the snapshot with the versions each ruleset was verified against.                                       |
| `dso-docs.ts`       | yes (key) | Fetches the full texts of the rule documents into `fixtures/dso-docs/`.                                          |
| `contract-check.ts` | yes       | Checks that the public APIs still answer in the shape the adapters expect (`pnpm contract-check`, weekly in CI). |

## Probes

Diagnostic one-offs kept for reference, mostly run from the manual probe workflows:
`ahn-echo-probe.ts`, `coverage-probe.ts`, `heritage-probe.ts`, `permit-probe.ts`,
`permit-probe2.ts`, `rp-probe.ts`, `probe.mjs`, `probe2.mjs`, `probe3.mjs`. Their raw output is in
`fixtures/*-probe/`.
