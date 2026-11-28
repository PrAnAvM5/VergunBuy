/**
 * Starting the lookups early. Most steps of the check only need the plot outline, yet they run one
 * after the other. A prefetcher lets the pipeline start their requests all at once, as soon as the
 * plot is known ("warm" jobs), while the steps themselves stay exactly as they are: when a step
 * asks for something already on its way, it gets that answer instead of asking again.
 *
 * Each answer is shared, never re-used for a second request by the steps: a step that repeats a
 * request (a retry after a failure) goes to the source again.
 */
import type { StepContext } from "@vergunbuy/engine";
import type { FetchFn } from "./http.ts";

const keyOf = (input: Parameters<FetchFn>[0], init?: RequestInit) =>
  `${init?.method ?? "GET"} ${input instanceof Request ? input.url : String(input)} ${
    typeof init?.body === "string" ? init.body : ""
  }`;

/** A step context that records nothing (for warm jobs; the real step records its own calls). */
export const silentCtx: StepContext = {
  summarize() {},
  degrade() {},
  recordCall() {},
};

export interface Prefetcher {
  /** The fetch the steps use. */
  fetch: FetchFn;
  /** Starts a job early; its requests' answers wait for the step that asks for them. */
  warm(job: (fetchFn: FetchFn) => Promise<unknown>): void;
}

export function prefetcher(base: FetchFn): Prefetcher {
  /** Started by a warm job, not yet asked for by a step. */
  const waiting = new Map<string, Promise<Response>>();
  /** Already asked for by a step (a warm job that gets there later shares it). */
  const taken = new Map<string, Promise<Response>>();
  const live = (input: Parameters<FetchFn>[0], init?: RequestInit) => {
    const p = base(input, init);
    p.catch(() => {});
    return p;
  };
  const copy = (p: Promise<Response>) => p.then((r) => r.clone());

  const warmFetch: FetchFn = (input, init) => {
    const k = keyOf(input, init);
    const known = taken.get(k) ?? waiting.get(k);
    if (known) return copy(known);
    const p = live(input, init);
    waiting.set(k, p);
    return copy(p);
  };
  const stepFetch: FetchFn = (input, init) => {
    const k = keyOf(input, init);
    const early = waiting.get(k);
    if (early) {
      waiting.delete(k);
      taken.set(k, early);
      return copy(early);
    }
    const p = live(input, init);
    taken.set(k, p);
    return copy(p);
  };
  return {
    fetch: stepFetch,
    warm(job) {
      job(warmFetch).catch(() => {});
    },
  };
}
