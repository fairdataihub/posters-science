/**
 * Checks the Figshare API v3 payload pieces: typed authors (people and
 * organizations, wherever the organization's name is stored) and the
 * category ids read back from an item. Run with: pnpm test:figshare-v3
 */
import assert from "node:assert/strict";
import {
  buildFigshareArticle,
  buildFigshareAuthors,
  linkFigshareOwner,
} from "../server/utils/figshareArticle";
import {
  FIGSHARE_AUTHORS_MAX,
  FIGSHARE_LIST_FIELDS,
  figshareExtras,
  figshareOverLimits,
  trimFigshareLists,
} from "../shared/utils/figshareLimits";
import { buildBulkReviewSheetRows } from "../server/utils/bulkReviewWorkbookFill";
import {
  MORE_AFFILIATIONS_KEY,
  moreAffiliationsCell,
  namedAffiliations,
  parseMoreAffiliations,
} from "../shared/bulkReviewWorkbookManifest";
import { figshareApiBase } from "../server/utils/figshareApiBase";
import {
  FigshareApiError,
  figshareInstitutionError,
  figshareItemCategoryIds,
} from "../server/utils/figshareClient";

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

// Figshare's author limit: reported past 100, and no author is cut to fit.
const authorLimitCheck = (count: number) => {
  const { payload, missing, overLimit } = buildFigshareArticle(
    { title: "A poster title", description: "A description" },
    {
      creators: Array.from({ length: count }, (_, i) => ({
        givenName: "Ann",
        familyName: `Lee ${i + 1}`,
      })),
      subjects: ["posters"],
    } as unknown as Parameters<typeof buildFigshareArticle>[1],
    { categoryIds: [1], licenseId: 1 },
  );

  assert.equal(payload.fields.authors.length, count);

  assert.deepEqual(missing, []);

  return overLimit.map(({ text }) => text);
};

assert.deepEqual(authorLimitCheck(FIGSHARE_AUTHORS_MAX), []);
assert.deepEqual(authorLimitCheck(FIGSHARE_AUTHORS_MAX + 1), [
  "101 authors (Figshare's limit is 100)",
]);

// The owner is linked to one author; a namesake is never dropped or linked.
const owner = { userId: 7, name: "wei zhang", orcids: ["0000-0002-1825-0097"] };
const wei = { type: 1 as const, first_name: "Wei", last_name: "Zhang" };
const otherWei = { ...wei, orcid_id: "0000-0001-5109-3700" };

assert.deepEqual(linkFigshareOwner([wei, wei], owner), [{ user_id: 7 }, wei]);
assert.deepEqual(linkFigshareOwner([otherWei, wei], owner), [
  otherWei,
  { user_id: 7 },
]);
assert.deepEqual(linkFigshareOwner([otherWei], owner), [otherWei]);
assert.deepEqual(
  linkFigshareOwner([wei, { ...wei, orcid_id: owner.orcids[0] }], owner),
  [wei, { user_id: 7 }],
);

// Keyword and funding limits.
const { overLimit: listLimits } = buildFigshareArticle(
  { title: "A poster title", description: "A description" },
  {
    creators: [{ name: "Plato" }],
    subjects: Array.from({ length: 101 }, (_, i) => `keyword ${i}`),
    fundingReferences: Array.from({ length: 102 }, (_, i) => ({
      funderName: `Funder ${i}`,
    })),
  } as unknown as Parameters<typeof buildFigshareArticle>[1],
  { categoryIds: [1], licenseId: 1 },
);

assert.deepEqual(listLimits, [
  {
    field: "keywords",
    detail: "101 keywords",
    text: "101 keywords (Figshare's limit is 100)",
  },
  {
    field: "funding",
    detail: "102 funding entries",
    text: "102 funding entries (Figshare's limit is 100)",
  },
]);

// Affiliations go with a person, with the ROR id only when it is valid.
const ror = { affiliationIdentifierScheme: "ROR" };

assert.deepEqual(
  buildFigshareAuthors([
    creator({
      name: "Plato",
      affiliation: [
        {
          name: "Imperial College London",
          affiliationIdentifier: "https://ror.org/041kmwe10",
        },
        { name: "Bad id", affiliationIdentifier: "041kmwe11", ...ror },
        "Free text",
        { name: " " },
      ],
    }),
    creator({
      name: "A lab",
      nameType: "Organizational",
      affiliation: ["Left out"],
    }),
  ]),
  [
    {
      type: 1,
      last_name: "Plato",
      affiliations: [
        { name: "Imperial College London", ror_id: "041kmwe10" },
        { name: "Bad id" },
        { name: "Free text" },
      ],
    },
    { type: 2, name: "A lab" },
  ],
);
assert.deepEqual(
  linkFigshareOwner([{ ...wei, affiliations: [{ name: "Lab" }] }], owner),
  [{ user_id: 7, affiliations: [{ name: "Lab" }] }],
);

// What can't be sent doesn't count: blanks, repeats and organizations' labs.
const names = (count: number, word: string) =>
  Array.from({ length: count }, (_, i) => `${word} ${i}`);

assert.deepEqual(
  figshareOverLimits({
    creators: [
      { name: " " },
      ...names(98, "Author").map((name) => ({ name })),
      { givenName: "Jane", familyName: "Lee", affiliation: names(11, "Lab") },
      { name: "Fine", affiliation: ["", ...names(10, "Lab")] },
    ],
    subjects: [...names(100, "keyword"), "Keyword 1", ""],
    fundingReferences: [...names(100, "Funder"), " "].map((funderName) => ({
      funderName,
    })),
  }),
  ["Authors with over 10 affiliations (Figshare's limit): Jane Lee (11)"],
);
assert.deepEqual(
  figshareOverLimits({
    creators: [
      { name: "A", nameType: "Organizational", affiliation: names(11, "Lab") },
    ],
  }),
  [],
);

// Trimming keeps the first entries, and the preview lists exactly the rest.
const long = {
  creators: [
    { name: "" },
    { name: "Busy", affiliation: names(12, "Lab") },
    ...names(101, "Author").map((name) => ({ name })),
  ],
  subjects: ["Keyword 0", ...names(102, "keyword"), "KEYWORD 101"],
  fundingReferences: names(101, "Funder").map((funderName) => ({
    funderName,
    awardNumber: "A1",
  })),
};

assert.deepEqual(figshareExtras(long), [
  { field: "authors", items: ["Author 99", "Author 100"] },
  { field: "affiliations", author: "Busy", items: ["Lab 10", "Lab 11"] },
  { field: "keywords", items: ["keyword 100", "keyword 101", "KEYWORD 101"] },
  { field: "funding", items: ["Funder 100, A1"] },
]);
assert.deepEqual(figshareOverLimits(trimFigshareLists(long, ["keywords"])), [
  "102 authors (Figshare's limit is 100)",
  "Authors with over 10 affiliations (Figshare's limit): Busy (12)",
  "101 funding entries (Figshare's limit is 100)",
]);

const trimmed = trimFigshareLists(long, FIGSHARE_LIST_FIELDS);

assert.deepEqual(figshareOverLimits(trimmed), []);
assert.equal(trimmed.creators.length, 101);
assert.equal(trimmed.creators.at(-1)?.name, "Author 98");
assert.equal(trimmed.creators[1]?.affiliation?.length, 10);
assert.equal(long.creators.length, 103);

// The bulk grid carries affiliations past its last column in one cell.
const lab = { name: "Lab", affiliationIdentifier: "https://ror.org/041kmwe10" };

assert.deepEqual(
  parseMoreAffiliations(
    moreAffiliationsCell(
      namedAffiliations(["Free text", { ...lab, schemeURI: null }, null, ""]),
    ),
  ),
  [{ name: "Free text" }, lab],
);
assert.deepEqual(parseMoreAffiliations("not json"), []);
assert.equal(moreAffiliationsCell([]), "");

// The bulk grid has a column for each affiliation up to 30, then that cell.
const [creatorRow] =
  buildBulkReviewSheetRows([
    {
      id: 1,
      posterMetadata: {
        creators: [{ name: "Busy", affiliation: names(32, "Lab") }],
      },
    } as never,
  ]).find(({ sheetName }) => sheetName === "Creators")?.rows ?? [];

assert.equal(creatorRow?.contributor_affiliation_12_name, "Lab 11");
assert.equal(creatorRow?.contributor_affiliation_30_name, "Lab 29");
assert.deepEqual(parseMoreAffiliations(creatorRow?.[MORE_AFFILIATIONS_KEY]), [
  { name: "Lab 30" },
  { name: "Lab 31" },
]);

// Only an institution's 403 gets the institution message.
const refused = new FigshareApiError("Create item: 403", "Create item", 403);
const limited = new FigshareApiError(
  "AccountLimitsReached",
  "Create item",
  403,
);

assert.ok(figshareInstitutionError(refused, { institution_id: 5 }));
assert.equal(figshareInstitutionError(refused, {}), null);
assert.equal(figshareInstitutionError(limited, { institution_id: 5 }), null);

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

// Title and description: reported, never trimmed for the author.
const longText = {
  title: "t".repeat(1001),
  description: "d".repeat(20_000),
};
assert.deepEqual(figshareOverLimits(longText), [
  "Title of 1,001 characters (Figshare's limit is 1,000)",
]);
assert.deepEqual(
  figshareOverLimits({ description: `${longText.description}d` }),
  ["Description of 20,001 characters (Figshare's limit is 20,000)"],
);
assert.deepEqual(figshareExtras(longText), []);
assert.deepEqual(
  figshareOverLimits({ title: ` ${"t".repeat(1000)} `, description: "" }),
  [],
);

console.log("All Figshare v3 checks passed.");
