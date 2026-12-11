/**
 * Checks zenodoSiteUrl: the configured site is kept, and anything missing or
 * invalid gives "" (no link) rather than production Zenodo.
 * Run with: pnpm test:zenodo-site
 */
import assert from "node:assert/strict";
import { zenodoSiteName, zenodoSiteUrl } from "../app/utils/zenodoSite";

assert.equal(
  zenodoSiteUrl("https://sandbox.zenodo.org"),
  "https://sandbox.zenodo.org",
);
assert.equal(
  zenodoSiteUrl(" https://sandbox.zenodo.org/ "),
  "https://sandbox.zenodo.org",
);
assert.equal(zenodoSiteUrl("https://zenodo.org/api"), "https://zenodo.org");

// Unknown: still loading, an older server, or nothing configured.
assert.equal(zenodoSiteUrl(undefined), "");
assert.equal(zenodoSiteUrl(null), "");
assert.equal(zenodoSiteUrl(""), "");
assert.equal(zenodoSiteUrl("not a url"), "");
assert.equal(zenodoSiteUrl("javascript:alert(1)"), "");

assert.equal(
  zenodoSiteName("https://sandbox.zenodo.org"),
  "sandbox.zenodo.org",
);
assert.equal(zenodoSiteName(""), "");

console.log("zenodo site tests passed");
