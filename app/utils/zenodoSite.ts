/**
 * The Zenodo site the server publishes to, as reported by the release status
 * endpoint: "https://sandbox.zenodo.org" on sandbox, "https://zenodo.org" in
 * production. Returns "" when the value is missing or is not an http(s) URL,
 * so callers show plain text instead of guessing a site: a guess of
 * production would send sandbox users to the wrong Zenodo.
 */
export function zenodoSiteUrl(raw: string | null | undefined): string {
  const value = (raw ?? "").trim();
  if (!value) return "";
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" && url.protocol !== "http:") return "";

    return `${url.protocol}//${url.host}`;
  } catch {
    return "";
  }
}

/** "sandbox.zenodo.org" for "https://sandbox.zenodo.org", "" when unknown. */
export function zenodoSiteName(siteUrl: string): string {
  return siteUrl.replace(/^https?:\/\//, "");
}
