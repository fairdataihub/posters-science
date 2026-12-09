/**
 * The SPDX ids of the licenses every figshare.com account offers, from
 * https://api.figshare.com/v2/licenses (checked 2026-12-09): CC BY 4.0, CC0,
 * MIT, Apache 2.0, GPL 2.0+ and GPL 3.0+. Figshare's plain "GPL" names no
 * version, so no SPDX id matches it. Institutional accounts may offer more.
 */
export const FIGSHARE_DEFAULT_LICENSE_IDS: ReadonlySet<string> = new Set([
  "CC-BY-4.0",
  "CC0-1.0",
  "MIT",
  "Apache-2.0",
  "GPL-2.0-or-later",
  "GPL-3.0-or-later",
]);
