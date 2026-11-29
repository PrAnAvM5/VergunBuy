# Architecture decision records

Each significant design decision is recorded as one short document: the context, the decision
and its consequences. New records use [`template.md`](template.md) and are numbered in order.

ADR 001–014 (stack, hosting, data sources, API shape) and 015–025 (how the system behaves) were
recorded in the design document _VergunBuy Backend – System Design v1_, sections 4 and 4b. Their
decisions are summarised here.

| ADR | Decision                                                                                       |
| --- | ---------------------------------------------------------------------------------------------- |
| 015 | The back yard and front yard are derived from the legal definition of the achtererfgebied.     |
| 016 | Every plot edge is classified: public, water, rear path, shared wall or neighbour.             |
| 017 | Narrow rear paths count as non-public (flagged); water is flagged, never guessed.              |
| 018 | Checks are tri-state (pass, fail, unknown); green only on known data.                          |
| 019 | Every fact carries a certainty label.                                                          |
| 020 | Question budget: ask only what data cannot answer, always with "don't know".                   |
| 021 | The carport rules follow the official Vergunningcheck question tree.                           |
| 022 | Civil law is an advisory layer and never decides the verdict.                                  |
| 023 | Inspector: every object can be clicked to show its facts, certainty, source and trace.         |
| 024 | System view: the live pipeline, with failing steps highlighted.                                |
| 025 | API protection: keys on the server, CORS, validation, rate limits, a fixed list of operations. |

Decisions taken since are reflected in the code and its history, among them: the whole lookup
runs in the browser with a server only for keyed and heavy requests; old zoning plans are read
from a prebuilt tiles file; every plot-only request starts as soon as the plot is known; and the
laser kerb measurement was dropped in favour of a user confirmation.
