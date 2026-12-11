/**
 * Checks for app/utils/bulkGridEdits.ts: unsaved Review Posters edits kept
 * across a grid reload. Run: pnpm test:bulk-grid-edits
 */
import {
  editsSince,
  gridPosterSnapshots,
  keepEdits,
} from "../app/utils/bulkGridEdits";

type R = Record<string, string> & { _key: string };
let n = 0;
const row = (poster: string, cells: Record<string, string>): R => ({
  poster_id: poster,
  ...cells,
  _key: `k${(n += 1)}`,
});
const clone = (tabs: Record<string, R[]>) =>
  Object.fromEntries(
    Object.entries(tabs).map(([k, v]) => [k, v.map((r) => ({ ...r }))]),
  );
const view = (tabs: Record<string, R[]>) =>
  Object.fromEntries(
    Object.entries(tabs).map(([k, v]) => [k, v.map(({ _key, ...r }) => r)]),
  );

let failed = 0;
function expect(label: string, got: unknown, want: unknown) {
  if (JSON.stringify(got) === JSON.stringify(want)) return;
  failed += 1;
  console.error(
    `FAIL ${label}\n  got  ${JSON.stringify(got)}\n  want ${JSON.stringify(want)}`,
  );
}
const rank = (order: string[]) => (_tab: string, id: string) => {
  const i = order.indexOf(id);

  return i < 0 ? Number.MAX_SAFE_INTEGER : i;
};

// Typed while saving: the edit is kept, everything else is the server's.
{
  const base = {
    General: [row("1", { title: "A" }), row("2", { title: "B" })],
  };
  const baseline = gridPosterSnapshots(base);
  const now = clone(base);
  now.General[0]!.title = "A typed";
  const loaded = {
    General: [row("1", { title: "A" }), row("2", { title: "B from server" })],
  };
  keepEdits(loaded, editsSince(now, baseline), rank(["1", "2"]));
  expect("edit kept, other poster from server", view(loaded), {
    General: [
      { poster_id: "1", title: "A typed" },
      { poster_id: "2", title: "B from server" },
    ],
  });
}

// Another tab changed a different cell of the same poster: both stay.
{
  const base = { General: [row("1", { title: "A", abstract: "x" })] };
  const baseline = gridPosterSnapshots(base);
  const now = clone(base);
  now.General[0]!.title = "A mine";
  const loaded = { General: [row("1", { title: "A", abstract: "x theirs" })] };
  keepEdits(loaded, editsSince(now, baseline), rank(["1"]));
  expect("cell merge keeps the other tab's cell", view(loaded), {
    General: [{ poster_id: "1", title: "A mine", abstract: "x theirs" }],
  });
}

// Extraction filled a poster's authors while another poster was edited: both stay.
{
  const base = {
    Creators: [row("1", { name: "Ann" })],
    General: [row("1", { title: "A" }), row("2", { title: "" })],
  };
  const baseline = gridPosterSnapshots(base);
  const now = clone(base);
  now.General[0]!.title = "A typed";
  const loaded = {
    Creators: [row("2", { name: "Bo" }), row("1", { name: "Ann" })],
    General: [row("1", { title: "A" }), row("2", { title: "Extracted" })],
  };
  keepEdits(loaded, editsSince(now, baseline), rank(["2", "1"]));
  expect("extracted rows kept", view(loaded), {
    Creators: [
      { poster_id: "2", name: "Bo" },
      { poster_id: "1", name: "Ann" },
    ],
    General: [
      { poster_id: "1", title: "A typed" },
      { poster_id: "2", title: "Extracted" },
    ],
  });
}

// A row added to a poster that had none on this tab goes at the poster's place.
{
  const base = {
    Creators: [row("1", { name: "Ann" }), row("3", { name: "Cy" })],
  };
  const baseline = gridPosterSnapshots(base);
  const now = clone(base);
  now.Creators.splice(1, 0, row("2", { name: "New" }));
  const loaded = {
    Creators: [row("1", { name: "Ann" }), row("3", { name: "Cy" })],
  };
  keepEdits(loaded, editsSince(now, baseline), rank(["1", "2", "3"]));
  expect(
    "added row placed by rank",
    view(loaded).Creators.map((r) => r.poster_id),
    ["1", "2", "3"],
  );
}

// A removed row stays removed.
{
  const base = {
    Creators: [row("1", { name: "Ann" }), row("1", { name: "Al" })],
  };
  const baseline = gridPosterSnapshots(base);
  const now = { Creators: [base.Creators[0]!] };
  const loaded = {
    Creators: [row("1", { name: "Ann" }), row("1", { name: "Al" })],
  };
  keepEdits(loaded, editsSince(now, baseline), rank(["1"]));
  expect("removed row stays removed", view(loaded), {
    Creators: [{ poster_id: "1", name: "Ann" }],
  });
}

// Nothing edited: nothing kept.
{
  const base = { General: [row("1", { title: "A" })] };
  expect(
    "no edits",
    editsSince(clone(base), gridPosterSnapshots(base)).size,
    0,
  );
}

if (failed) {
  console.error(`${failed} failed`);
  process.exit(1);
}
console.log("All grid edit checks passed.");
