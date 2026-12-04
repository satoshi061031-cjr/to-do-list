// DESIGN.md owns the primitives; tokens.css keeps the semantic roles below the marker.
const fs = require("node:fs");
const path = require("node:path");
const { parse } = require("yaml");

const root = path.join(__dirname, "..");
const marker = "/* Semantic roles */";
const roles = { display: "display", title: "title", task: "task", body: "body-md", meta: "meta", action: "action" };

function renderTokens(markdown, stylesheet) {
  const frontMatter = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(markdown);
  const boundary = stylesheet.indexOf(marker);
  if (!frontMatter || boundary < 0) throw new Error("Missing design front matter or semantic CSS boundary");
  const { colors, rounded, spacing, typography } = parse(frontMatter[1]);
  const entries = [];
  for (const [prefix, values] of [["palette", colors], ["radius", rounded], ["space", spacing]]) {
    for (const [key, value] of Object.entries(values)) entries.push([`--${prefix}-${key}`, value]);
  }
  entries.push(["--font-ui", typography.display.fontFamily], ["--heading-tracking", typography.display.letterSpacing], ["--copy-tracking", typography["body-md"].letterSpacing]);
  for (const [role, key] of Object.entries(roles)) {
    const { fontFamily, fontSize, fontWeight, lineHeight, letterSpacing } = typography[key];
    const tracking = role === "title" || role === "display" ? typography.display.letterSpacing : typography["body-md"].letterSpacing;
    if (fontFamily !== typography.display.fontFamily || letterSpacing !== tracking) {
      throw new Error(`Inconsistent shared typography in DESIGN.md role ${key}`);
    }
    entries.push([`--type-${role}-size`, fontSize], [`--type-${role}-weight`, fontWeight], [`--type-${role}-lh`, lineHeight]);
  }
  const definitions = entries.map(([key, value]) => {
    if (value == null) throw new Error(`Missing value for ${key} in DESIGN.md`);
    return `  ${key}: ${value};`;
  });
  return ["/* Generated from DESIGN.md by npm run tokens:sync. */", ":root {", ...definitions, "}", "", stylesheet.slice(boundary)].join("\n");
}

if (require.main === module) {
  const cssPath = path.join(root, "tokens.css");
  const current = fs.readFileSync(cssPath, "utf8");
  const output = renderTokens(fs.readFileSync(path.join(root, "DESIGN.md"), "utf8"), current);
  if (current !== output) fs.writeFileSync(cssPath, output);
}
module.exports = { renderTokens };
