import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ideaInScope, ideaKey } from "../admin/api/seo.mjs";

describe("article ideas", () => {
  it("keeps searches about an ambiguous technology, drops the ones about something else", () => {
    assert.equal(ideaInScope("phoenix", "phoenix suns vs lakers"), false);
    assert.equal(ideaInScope("phoenix", "phoenix liveview vs react"), true);
    assert.equal(ideaInScope("rocket", "rocket vs warriors"), false);
    assert.equal(ideaInScope("php", "usd vs php"), false);
    assert.equal(ideaInScope("php", "php vs python programming"), true);
    assert.equal(ideaInScope("wordpress", "wordpress themes"), true); // unambiguous names always pass
  });

  it("gives rewordings of one search the same key", () => {
    const key = ideaKey("wordpress themes");
    for (const k of ["themes for wordpress", "theme for wordpress", "wordpress theme wordpress"]) assert.equal(ideaKey(k), key);
    assert.equal(ideaKey("java versus javascript"), ideaKey("java programming vs javascript"));
    assert.equal(ideaKey("cms on wordpress"), ideaKey("wordpress as a cms"));
    assert.notEqual(ideaKey("docker vs podman"), ideaKey("docker vs kubernetes"));
  });
});
