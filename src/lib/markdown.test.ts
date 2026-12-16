// node --test src/lib/markdown.test.ts
import test from "node:test";
import assert from "node:assert/strict";
import { nofollowExternal, renderArticle } from "./markdown.ts";

test("links out of generated text are nofollow, site links are not", () => {
  const html = renderArticle("See [docs](https://example.com/docs) and [React](/react/) and [home](https://madewithwhat.net/vue/).");
  assert.match(html, /<a href="https:\/\/example\.com\/docs" rel="nofollow ugc">/);
  assert.match(html, /<a href="\/react\/">/);
  assert.doesNotMatch(html, /madewithwhat\.net\/vue\/" rel=/);
});

test("unsafe link targets are neutralised", () => {
  assert.match(renderArticle("[x](javascript:alert(1))"), /href="#"/);
});

test("nofollowExternal leaves non-links alone", () => {
  assert.equal(nofollowExternal("<p>https://example.com</p>"), "<p>https://example.com</p>");
});
