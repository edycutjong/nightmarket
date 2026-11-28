// Upload-readiness gate for the Devvit app (CI Stage 6). It never uploads: it proves that `npm run upload` would ship a
// complete, valid app from this commit's build.
//   1. devvit.json validates against the JSON Schema it names in "$schema" (fetched live; --schema <file> to use a copy)
//   2. every path devvit.json references exists in the build output (post dir + entry files, server dir + entry, icon)
//   3. every endpoint devvit.json routes to (triggers, scheduler tasks, menu items) is a POST route in src/server/index.ts
//   4. the devvit CLI and @devvit/web runtime are the same version
// Usage: npm run build && node scripts/devvit-ready.mjs
import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import Ajv2020 from "ajv/dist/2020.js";
import addFormats from "ajv-formats";

const root = join(import.meta.dirname, "..");
const cfg = JSON.parse(readFileSync(join(root, "devvit.json"), "utf8"));
const results = [];
const check = (name, ok, detail = "") => results.push({ name, ok, detail });

// 1 · schema
const schemaArg = process.argv.indexOf("--schema");
let schema;
if (schemaArg > 0) schema = JSON.parse(readFileSync(process.argv[schemaArg + 1], "utf8"));
else schema = await (await fetch(cfg.$schema)).json();
const fetchJson = async (url) => {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`could not fetch ${url}: HTTP ${res.status}`);
  return res.json();
};
// the schema $refs sibling schemas (e.g. products.json): load them on demand
const ajv = new Ajv2020({ allErrors: true, strict: false, loadSchema: fetchJson });
addFormats(ajv);
ajv.addFormat("https-url", /^https:\/\/\S+$/); // Devvit's custom format
const validate = await ajv.compileAsync(schema);
const valid = validate(cfg);
check(`devvit.json validates against ${cfg.$schema}`, valid, valid ? "" : ajv.errorsText(validate.errors, { separator: "\n    " }));

// 2 · referenced paths
const file = (p) => existsSync(join(root, p)) && statSync(join(root, p)).isFile() && statSync(join(root, p)).size > 0;
const dir = (p) => existsSync(join(root, p)) && statSync(join(root, p)).isDirectory();
check(`post.dir ${cfg.post.dir}/ exists`, dir(cfg.post.dir));
for (const [name, ep] of Object.entries(cfg.post.entrypoints ?? {})) {
  const p = join(cfg.post.dir, ep.entry);
  check(`post entrypoint "${name}" → ${p}`, file(p));
}
check(`server entry ${cfg.server.dir}/${cfg.server.entry}`, file(join(cfg.server.dir, cfg.server.entry)));
if (cfg.marketingAssets?.icon) check(`marketing icon ${cfg.marketingAssets.icon}`, file(cfg.marketingAssets.icon));

// 3 · routed endpoints
const server = readFileSync(join(root, "src/server/index.ts"), "utf8");
const routes = new Set([...server.matchAll(/app\.post\(\s*"([^"]+)"/g)].map((m) => m[1]));
const endpoints = [
  ...Object.values(cfg.triggers ?? {}),
  ...Object.values(cfg.scheduler?.tasks ?? {}).map((t) => (typeof t === "string" ? t : t.endpoint)),
  ...(cfg.menu?.items ?? []).map((i) => i.endpoint),
];
const missing = [...new Set(endpoints)].filter((e) => !routes.has(e));
check(`${new Set(endpoints).size} devvit.json endpoints are POST routes in src/server/index.ts`, missing.length === 0, missing.join(", "));

// 4 · versions
const ver = (pkg) => JSON.parse(readFileSync(join(root, "node_modules", pkg, "package.json"), "utf8")).version;
const cli = ver("devvit"), web = ver("@devvit/web");
check(`devvit CLI ${cli} matches @devvit/web ${web}`, cli === web);

for (const r of results) console.log(`${r.ok ? "PASS" : "FAIL"}  ${r.name}${r.ok || !r.detail ? "" : `\n    ${r.detail}`}`);
const failed = results.filter((r) => !r.ok).length;
if (failed) {
  console.log(`\n${failed} check(s) failed: not ready for upload.`);
  process.exit(1);
}
console.log(`\nAll ${results.length} checks passed: ready for \`npm run upload\` (devvit upload; never publish).`);
