// The page shell is plain files: these checks catch a script that looks up an element the page no longer has.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const read = (name) => readFileSync(new URL(`../ui/${name}`, import.meta.url), "utf8");
const html = read("index.html");

test("every element id the screen scripts look up exists in the page, once", () => {
  const ids = [...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]);
  assert.equal(new Set(ids).size, ids.length, "duplicate ids in index.html");
  for (const name of ["app.js", "shell.js", "flow.js", "wallet.js", "spender.js", "search.js", "views.js"]) {
    for (const [, id] of read(name).matchAll(/\$\("([^"]+)"\)/g)) assert.ok(ids.includes(id), `${name} looks up #${id}`);
  }
});

test("the page needs no inline script or style, so the default-src 'self' policy holds", () => {
  assert.ok(!/<script(?![^>]*\ssrc=)/i.test(html), "inline script");
  assert.ok(!/<style|\sstyle=|\son[a-z]+=/i.test(html), "inline style or event handler");
});

test("automatic checks are offered with the results and in the FAQ, and their controls stay in one dialog", () => {
  const results = html.match(/<section class="panel results-panel"[\s\S]*?<\/section>/)?.[0] ?? "";
  assert.ok(results.includes('id="results-auto"'), "the offer is beside the results");
  const faq = html.match(/<dialog id="faq"[\s\S]*?<\/dialog>/)?.[0] ?? "";
  const dialog = html.match(/<dialog id="auto-dialog"[\s\S]*?<\/dialog>/)?.[0] ?? "";
  assert.equal(html.split('id="open-auto"').length - 1, 1, "one button");
  assert.ok(faq.includes('id="open-auto"'), "the button is in the FAQ");
  for (const id of ["spender-create", "spender-fund", "auto", "auto-every", "spender-backup"]) {
    assert.ok(dialog.includes(`id="${id}"`), `#${id} is inside the dialog`);
    assert.equal(html.split(`id="${id}"`).length - 1, 1, `#${id} appears once`);
  }
});
