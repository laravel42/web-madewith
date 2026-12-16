import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { syncFactTables } from "./footer-facts.ts";

const table = `Intro text.

| Project | Category | GitHub stars | Primary use |
|---|---|---|---|
| [freeCodeCamp](/react/project/freecodecamp/) | Docs | 459,906 | Free coding curriculum |
| [next.js](/react/project/next-js/) | DevTools | 143,965 | Full-stack React framework |
| Something unlinked | Apps | 12 | Kept as written |
| [gone](/react/project/gone/) | Apps | 10 | Unknown project, kept |

Star counts are a snapshot.`;

const catalog: Record<string, { category: string; stars: number }> = {
  "/react/project/freecodecamp/": { category: "Apps", stars: 460001 },
  "/react/project/next-js/": { category: "Libraries", stars: 143965 },
};

describe("syncFactTables", () => {
  it("takes Category and stars from the catalog for linked project rows", () => {
    const { md, changed } = syncFactTables(table, (p) => catalog[p]);
    assert.equal(changed, 2);
    assert.match(md, /\| \[freeCodeCamp\]\(\/react\/project\/freecodecamp\/\) \| Apps \| 460,001 \| Free coding curriculum \|/);
    assert.match(md, /\| \[next\.js\]\(\/react\/project\/next-js\/\) \| Libraries \| 143,965 \| Full-stack React framework \|/);
  });

  it("leaves unlinked and unknown rows, and the text around the table, alone", () => {
    const { md } = syncFactTables(table, (p) => catalog[p]);
    assert.match(md, /\| Something unlinked \| Apps \| 12 \| Kept as written \|/);
    assert.match(md, /\| \[gone\]\(\/react\/project\/gone\/\) \| Apps \| 10 \|/);
    assert.ok(md.startsWith("Intro text.") && md.endsWith("Star counts are a snapshot."));
  });

  it("ignores tables without a Category or stars column", () => {
    const md = "| Name | Use |\n|---|---|\n| [x](/react/project/x/) | y |";
    assert.deepEqual(syncFactTables(md, () => ({ category: "Apps", stars: 1 })), { md, changed: 0 });
  });

  it("is idempotent", () => {
    const once = syncFactTables(table, (p) => catalog[p]).md;
    assert.equal(syncFactTables(once, (p) => catalog[p]).changed, 0);
  });
});
