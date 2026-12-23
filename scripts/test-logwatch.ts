/**
 * Checks logwatchFailure: a successful reply is fine, an error reply is
 * reported with its status. Run with: pnpm test:logwatch
 */
import assert from "node:assert/strict";
import { logwatchFailure } from "../server/utils/logwatch";

assert.equal(logwatchFailure({ ok: true, status: 200 }), null);
assert.equal(logwatchFailure({ ok: true, status: 204 }), null);
assert.equal(
  logwatchFailure({ ok: false, status: 500 }),
  "Logwatch send failed: HTTP 500",
);
assert.equal(
  logwatchFailure({ ok: false, status: 401 }),
  "Logwatch send failed: HTTP 401",
);
console.log("logwatch: all checks passed");
