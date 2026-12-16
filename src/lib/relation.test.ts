import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { relationBadge } from "./relation.ts";

describe("relationBadge", () => {
  it("says built with only when the classifier found the tech in the project's own files", () => {
    assert.equal(relationBadge({ category: "Apps", relation: "built" }, "React").value, "built with");
    assert.equal(relationBadge({ category: "Apps", relation: "works" }, "React").value, "works with");
    // ui-ux-pro-max-skill and RuView: React only in their GitHub topics.
    assert.equal(relationBadge({ category: "AI & ML", relation: "listed" }, "React").value, "tagged");
    assert.equal(relationBadge({ category: "Apps", relation: undefined }, "React").value, "tagged");
  });

  it("follows the evidence, not the category", () => {
    assert.equal(relationBadge({ category: "Docs", relation: "built" }, "React").value, "built with");   // Docusaurus
    assert.equal(relationBadge({ category: "Docs", relation: "listed" }, "React").value, "tagged");      // 30-Days-Of-JavaScript
  });
});
