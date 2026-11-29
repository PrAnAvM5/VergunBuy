# Rulesets

The law lives here as data, not in code. Each file is one municipality, one activity and one
version date:

```
rulesets/<municipality>/<activity>/<version>.json
rulesets/woensdrecht/carport/2026-11-24.json
```

## Structure

| Key                                                       | Contents                                                                                                                                                              |
| --------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `municipality`, `municipalityCode`, `activity`, `version` | What the file covers.                                                                                                                                                 |
| `documents`                                               | The rule documents it was verified against (omgevingsplan, Bbl, Bal, drafts), each with its official identifier, the exact version checked and the date of the check. |
| `definitions`                                             | Legal definitions used by the rules (for example the back yard and the front of the house).                                                                           |
| `rules`                                                   | One entry per check: id, title, a plain-English summary, its effect, the document and article, the official Dutch wording, and how it is evaluated.                   |
| `drafts`                                                  | Changes announced in draft documents that may affect the rules.                                                                                                       |
| `openPoints`                                              | Questions the ruleset does not settle yet.                                                                                                                            |

## Keeping rules current

`.github/workflows/dso-daily.yml` records each day which rule documents and drafts are in force
(`scripts/dso-snapshot.ts`) and compares them with the versions this file was verified against
(`scripts/rule-recheck.ts`). When they differ, the affected checks become _unknown_ in the app
until the ruleset is re-verified and a new dated file is added. Old files stay, so every past
verdict can be traced to the rules it used.

`packages/engine/test/rulesets.test.ts` checks every file against the schema in
`packages/engine/src/ruleset.ts`.
