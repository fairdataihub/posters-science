/** Query parameters that carry sign-in codes or secrets and must not reach the logs. */
const SECRET_PARAMS = new Set([
  "code",
  "state",
  "token",
  "access_token",
  "refresh_token",
  "id_token",
  "password",
]);

/** The request URL with the values of secret query parameters replaced. */
export function redactUrl(url: string | undefined): string {
  if (!url) return "";
  const q = url.indexOf("?");
  if (q === -1) return url;
  const params = new URLSearchParams(url.slice(q + 1));
  for (const key of [...params.keys()]) {
    if (SECRET_PARAMS.has(key.toLowerCase())) params.set(key, "[redacted]");
  }
  const query = params.toString().replace(/%5Bredacted%5D/g, "[redacted]");

  return url.slice(0, q) + (query ? `?${query}` : "");
}
