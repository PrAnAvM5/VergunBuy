# Fixtures

Recorded responses from the public data services, so the full pipeline can run offline and give
exactly the same result every time. The tests in `packages/data/test` run on them.

## Recorded homes

One folder per home, named `<village>-<street>-<number>` (for example `huijbergen-zonnedauw-8`):

| File | Contents |
| --- | --- |
| `meta.json` | The address, the query, the recording date and a one-line summary of every pipeline step. |
| `responses.json` | Every response the pipeline received, keyed by service and path. |

These homes were chosen by hand because each shows something the engine must get right: corner
plots, slanted plot lines, shared plots, side streets, ditches, large rural plots and homes where a
bug was found and fixed (for example `putte-berkenlaan-21` for the back yard and
`huijbergen-zonnedauw-8` for the spot search).

## Other folders

| Folder | Contents |
| --- | --- |
| `dso-docs/` | Full texts of the rule documents (omgevingsplan, Bbl, Bal), compressed, referenced by the ruleset. |
| `dso-probe/`, `rp-probe/`, `permit-probe/`, `edge-probe/`, `probe*/` | Raw output of diagnostic probes, kept for reference. |

## Adding a home

Record it with the **Record address** workflow (`.github/workflows/record.yml`), which runs the live
pipeline and commits the folder, or locally:

```sh
pnpm tsx scripts/record.ts 4635BM:8 4641HR:10:a
```

`fixtureFetch(responses)` from `@vergunbuy/data` replays a recording in place of the network.
