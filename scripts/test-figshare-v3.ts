/**
 * Checks the Figshare API v3 payload pieces: typed authors (people and
 * organizations, wherever the organization's name is stored) and the
 * category ids read back from an item. Run with: pnpm test:figshare-v3
 */
import assert from "node:assert/strict";
import { buildFigshareAuthors } from "../server/utils/figshareArticle";
import { figshareApiBase } from "../server/utils/figshareApiBase";
import { figshareItemCategoryIds } from "../server/utils/figshareClient";

type Creator = Parameters<typeof buildFigshareAuthors>[0][number];

const creator = (c: Record<string, unknown>) => c as Creator;

// People: given and family names, a "Family, Given" name, a single name.
assert.deepEqual(
  buildFigshareAuthors([
    creator({ givenName: "Ann", familyName: "Lee" }),
    creator({ name: "Chan, Bo" }),
    creator({ name: "Plato" }),
  ]),
  [
    { type: 1, first_name: "Ann", last_name: "Lee" },
    { type: 1, first_name: "Bo", last_name: "Chan" },
    { type: 1, last_name: "Plato" },
  ],
);

// Organizations, whether the name is in name, familyName or givenName.
assert.deepEqual(
  buildFigshareAuthors([
    creator({ nameType: "Organizational", name: "HOLISTEP Consortium" }),
    creator({ nameType: "Organizational", familyName: "OpenAIRE" }),
    creator({ nameType: "Organizational", givenName: "FAIR Data Hub" }),
  ]),
  [
    { type: 2, name: "HOLISTEP Consortium" },
    { type: 2, name: "OpenAIRE" },
    { type: 2, name: "FAIR Data Hub" },
  ],
);

// A creator with no name at all is left out.
assert.deepEqual(
  buildFigshareAuthors([creator({ nameType: "Organizational" })]),
  [],
);

// A valid ORCID iD goes with a person.
assert.deepEqual(
  buildFigshareAuthors([
    creator({
      givenName: "Ann",
      familyName: "Lee",
      nameIdentifiers: [
        {
          nameIdentifier: "https://orcid.org/0000-0002-1825-0097",
          nameIdentifierScheme: "ORCID",
        },
      ],
    }),
  ]),
  [
    {
      type: 1,
      first_name: "Ann",
      last_name: "Lee",
      orcid_id: "0000-0002-1825-0097",
    },
  ],
);

// Categories of an existing item: v3 under fields, v2 at the top level.
assert.deepEqual(
  figshareItemCategoryIds({ fields: { categories: [{ id: 3 }, { id: 17 }] } }),
  [3, 17],
);
assert.deepEqual(figshareItemCategoryIds({ categories: [{ id: 5 }] }), [5]);
assert.deepEqual(figshareItemCategoryIds({ fields: {} }), []);
assert.deepEqual(figshareItemCategoryIds(null), []);

// The API address: v2 settings move to v3, the default is figshare.com v3.
assert.equal(
  figshareApiBase("https://api.figshare.com/v2"),
  "https://api.figshare.com/v3",
);
assert.equal(
  figshareApiBase("https://api.figshare.com/v2/"),
  "https://api.figshare.com/v3",
);
assert.equal(
  figshareApiBase("https://api.figsh.com/v2"),
  "https://api.figsh.com/v3",
);
assert.equal(
  figshareApiBase("https://api.figsh.com/v3/"),
  "https://api.figsh.com/v3",
);
assert.equal(figshareApiBase(""), "https://api.figshare.com/v3");
assert.equal(figshareApiBase(undefined), "https://api.figshare.com/v3");

console.log("All Figshare v3 checks passed.");
