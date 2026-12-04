const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const assets = require("../server/public-assets");
const { renderTokens } = require("../scripts/design-tokens");

const root = path.join(__dirname, "..");
const read = name => fs.readFileSync(path.join(root, name), "utf8");

test("runtime design primitives match DESIGN.md", () => {
  const css = read("tokens.css");
  assert.equal(renderTokens(read("DESIGN.md"), css), css, "Regenerate tokens.css with npm run tokens:sync");
});

test("every web entry ships its styles in the native bundle and offline shell", () => {
  const serviceWorker = read("sw.js");
  for (const page of assets.filter(name => name.endsWith(".html"))) {
    const sheets = [...read(page).matchAll(/<link\b[^>]*>/gi)]
      .map(([tag]) => Object.fromEntries([...tag.matchAll(/\s([\w-]+)\s*=\s*(["'])(.*?)\2/g)].map(([, name, , value]) => [name.toLowerCase(), value])))
      .filter(link => link.rel?.toLowerCase().split(/\s+/).includes("stylesheet"))
      .map(link => link.href);
    assert.equal(sheets[0], "tokens.css", page);
    assert(sheets.includes("components.css"), page);
    assert.equal(new Set(sheets).size, sheets.length, page);
    for (const sheet of sheets) {
      assert(assets.includes(sheet) && fs.existsSync(path.join(root, sheet)), `${page} references unpackaged ${sheet}`);
      assert(serviceWorker.includes(`'/${sheet}'`), `Missing offline stylesheet ${sheet}`);
    }
  }
});
