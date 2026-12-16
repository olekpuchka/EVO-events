// Keeps the agent docs honest: every source file names its doc on line 1 (`// Decisions: docs/x.md`,
// or `AGENTS.md` for a cross-feature file), every doc is linked from AGENTS.md, every name a doc's
// Rules cite still exists in the code, and .claude/skills still resolves to .agents/skills.
const { readFileSync, readdirSync, existsSync, realpathSync } = require("node:fs");
const { join } = require("node:path");

const walk = dir => readdirSync(dir, { withFileTypes: true }).flatMap(e =>
  e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name).replaceAll("\\", "/")]);
const files = ["src", "scripts"].flatMap(walk).filter(f => f.endsWith(".ts")).concat("bot.ts");
const problems = [];

for (const file of files) {
  const docs = readFileSync(file, "utf8").split("\n", 1)[0].match(/docs\/[\w-]+\.md|AGENTS\.md/g);
  if (!docs) problems.push(`${file}: no "// Decisions: docs/…" (or AGENTS.md) first line`);
  for (const doc of docs ?? []) if (!existsSync(doc)) problems.push(`${file}: points to ${doc}, which doesn't exist`);
}

// Everything a Rules line can name: the code, the Dockerfile and the CI scripts, this one aside.
const code = [...files, "Dockerfile", ...walk(".github").filter(f => !f.endsWith("agent-docs.cjs"))]
  .map(f => readFileSync(f, "utf8")).join("\n");
const agents = readFileSync("AGENTS.md", "utf8");

for (const name of readdirSync("docs")) {
  const doc = `docs/${name}`;
  if (!agents.includes(doc)) problems.push(`${doc}: not linked from AGENTS.md`);
  const rules = readFileSync(doc, "utf8").split(/^## /m).find(s => /^Rules\r?\n/.test(s));
  if (!rules) { problems.push(`${doc}: no "## Rules" section`); continue; }
  for (const [, cited] of rules.matchAll(/`([^`]+)`/g)) {
    if (/^[\w-]+\/[\w./-]*$/.test(cited)) {
      // A path: relative to the repo or to src/.
      if (!existsSync(cited) && !existsSync(join("src", cited))) problems.push(`${doc}: Rules cite ${cited}, which doesn't exist`);
    } else if (/^[A-Za-z_]\w{2,}$/.test(cited) && !new RegExp(`\\b${cited}\\b`).test(code)) {
      problems.push(`${doc}: Rules cite \`${cited}\`, which no longer appears in the code`);
    }
  }
}

const skills = ".claude/skills";
if (!existsSync(skills) || realpathSync(skills) !== realpathSync(".agents/skills")) {
  problems.push(`${skills}: must be a symlink to ../.agents/skills`);
}

if (problems.length) {
  console.error(problems.join("\n"));
  process.exit(1);
}
console.log(`agent docs ok (${files.length} source files)`);
