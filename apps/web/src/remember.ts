/**
 * The last recorded example looked at (with its tab), so "Examples" in the menu brings you back
 * to it after visiting another page; the full list stays one click away from there.
 */
export function rememberExample(): void {
  const h = location.hash;
  try {
    if (h.startsWith("#/check/") && h.includes("rec=")) sessionStorage.setItem("lastExample", h);
    // Likewise the last address checked live: "Check an address" leads back to it from other
    // pages; from the check itself it leads to the search, to check another address.
    const live = (h.startsWith("#/check/") || h.startsWith("#/plot/")) && !/[?&](rec|demo)/.test(h);
    if (live) sessionStorage.setItem("lastLive", h);
    const last = sessionStorage.getItem("lastExample");
    const link = document.querySelector<HTMLAnchorElement>('nav a[data-nav="examples"]');
    if (link) link.href = last && !h.startsWith("#/examples") ? last : "#/examples";
    const lastLive = sessionStorage.getItem("lastLive");
    const home = document.querySelector<HTMLAnchorElement>('nav a[data-nav="home"]');
    if (home) home.href = lastLive && !live && h !== "#/" && h !== "" ? lastLive : "#/";
  } catch {
    /* storage unavailable: the menu keeps pointing at the list */
  }
}

/** The last example's address and link, for the Examples page. */
export function lastExample(): string | null {
  try {
    return sessionStorage.getItem("lastExample");
  } catch {
    return null;
  }
}

/** The last address checked live (its link), for the home page. */
export function lastLive(): string | null {
  try {
    return sessionStorage.getItem("lastLive");
  } catch {
    return null;
  }
}
