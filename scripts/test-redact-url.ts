/**
 * Checks redactUrl: sign-in codes and tokens never reach the request log, other
 * parameters stay. Run with: pnpm test:redact-url
 */
import assert from "node:assert/strict";
import { redactUrl } from "../server/utils/redactUrl";

assert.equal(redactUrl("/discover"), "/discover");
assert.equal(redactUrl(undefined), "");
assert.equal(
  redactUrl("/api/auth/orcid/callback?code=abc123&state=xyz"),
  "/api/auth/orcid/callback?code=[redacted]&state=[redacted]",
);
assert.equal(
  redactUrl("/api/zenodo/callback?code=s3cret&next=%2Fdashboard"),
  "/api/zenodo/callback?code=[redacted]&next=%2Fdashboard",
);
assert.equal(redactUrl("/search?q=retina&page=2"), "/search?q=retina&page=2");
assert.equal(redactUrl("/x?Access_Token=t"), "/x?Access_Token=[redacted]");
console.log("redact-url: all checks passed");
