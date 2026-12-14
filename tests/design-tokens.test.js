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

test("outline ghost artwork and launch icons reach the web, offline shell and native bundle", () => {
  const window = {};
  require("node:vm").runInNewContext(read("dayfly-ghost.js"), { window });
  for (const role of ["outline", "assistant"]) {
    const source = read("dayfly-ghost-" + role + ".svg").trim();
    const inline = window.DayflyGhost[role];
    assert.equal(inline.slice(inline.indexOf("xmlns=")), source.slice(source.indexOf("xmlns=")), role);
    assert.match(inline, /aria-hidden="true"/);
  }
  const sw = read("sw.js");
  const manifest = JSON.parse(read("manifest.json"));
  assert.equal(manifest.background_color, "#faf9f6");
  assert.equal(manifest.theme_color, manifest.background_color);
  const icons = ["favicon.svg", "favicon-32x32.png", "favicon-64x64.png", "apple-touch-icon.png"];
  for (const name of [...icons, "dayfly-ghost.js", "dayfly-ghost-outline.svg", "dayfly-ghost-assistant.svg",
    ...manifest.icons.map(icon => icon.src)]) {
    assert(assets.includes(name) && fs.existsSync(path.join(root, name)), name);
    assert(sw.includes(`'/${name}'`), name);
  }
  for (const page of assets.filter(name => name.endsWith(".html"))) {
    const html = read(page);
    const theme = [...html.matchAll(/<meta name="theme-color" content="([^"]+)"/g)];
    assert.deepEqual(theme.map(match => match[1]), [manifest.theme_color], page);
    for (const icon of icons) assert(html.includes(`href="${icon}"`), page + " " + icon);
    const mount = html.search(/src="(?:bento-rail|welcome|agent-ui)\.js"/);
    if (mount !== -1) {
      const artwork = html.indexOf('src="dayfly-ghost.js"');
      assert(artwork !== -1 && artwork < mount, page);
    }
    assert(!html.includes("welcome-sticker.png"), page);
  }
});
