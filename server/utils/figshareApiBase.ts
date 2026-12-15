/**
 * The Figshare API address publish runs use. Figshare moved figshare.com to
 * API v3 in December 2026 and the client only speaks v3, so an address still
 * set to v2 (an old NUXT_FIGSHARE_API_ENDPOINT, say) is moved to v3 here.
 * Trailing slashes are dropped. An empty value gives the figshare.com default.
 */
export function figshareApiBase(raw: string | undefined | null): string {
  const base = (raw || "https://api.figshare.com/v3")
    .trim()
    .replace(/\/+$/, "");

  return base.replace(/\/v2$/i, "/v3");
}
