#!/usr/bin/env node
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, posix, resolve } from "node:path";

const failures = [];
const read = (path) => readFileSync(path, "utf8");

const tsconfigFiles = [
  "apps/worker/tsconfig.json",
  "apps/worker/web/tsconfig.json",
  "apps/tavern-client/tsconfig.json",
  "packages/contracts/tsconfig.json",
  "packages/domain/tsconfig.json",
];

const required = [
  "AGENTS.md",
  "pnpm-workspace.yaml",
  "apps/worker/package.json",
  "apps/worker/migrations/0001_initial.sql",
  "packages/contracts/package.json",
  ...tsconfigFiles,
  ".nvmrc",
  "biome.json",
  "docs/AGENTS.md",
  ".agents/AGENTS.md",
  ".agents/notes/README.md",
  ".agents/notes/AGENTS.md",
  ".agents/skills/AGENTS.md",
];

for (const path of required) {
  try {
    read(path);
  } catch {
    failures.push(`missing ${path}`);
  }
}

const requiredCompilerOptions = [
  "strict",
  "noUncheckedIndexedAccess",
  "noImplicitOverride",
  "noFallthroughCasesInSwitch",
];
for (const tsconfigPath of tsconfigFiles) {
  if (!existsSync(tsconfigPath)) continue;
  const parsed = JSON.parse(read(tsconfigPath));
  for (const option of requiredCompilerOptions) {
    if (parsed.compilerOptions?.[option] !== true) {
      failures.push(`${tsconfigPath} must set compilerOptions.${option}: true`);
    }
  }
}

const rootPackage = JSON.parse(read("package.json"));
for (const script of ["check", "check:workspace", "check:schema", "worker:test", "lint", "format", "format:check"]) {
  if (!rootPackage.scripts?.[script]) failures.push(`package.json missing script ${script}`);
}
if (rootPackage.engines?.node !== ">=26.0.0") {
  failures.push("package.json must set engines.node >=26.0.0");
}

// Every discovered package must be classified here. `true` requires a real
// script; a reason exempts that script only while it remains absent. Keep the
// policy and its exemptions together so new packages cannot silently skip CI.
const workspaceChecks = {
  "apps/worker": { typecheck: true, test: true },
  "apps/tavern-client": { typecheck: true, test: true },
  "packages/contracts": {
    typecheck: true,
    test: "Schemas are exercised by domain/worker consumers; this package has no standalone tests.",
  },
  "packages/content": {
    typecheck: "JavaScript package with declaration files; behavior is checked by its Node tests.",
    test: true,
  },
  "packages/domain": { typecheck: true, test: true },
};

function discoverWorkspaces() {
  // Deliberately accept only the workspace's simple directory/* YAML entries.
  // Fail closed if that syntax changes instead of silently discovering fewer
  // packages than pnpm. Non-package directories under a glob are not workspaces.
  const entries = [];
  let inPackages = false;
  let sections = 0;
  for (const line of read("pnpm-workspace.yaml").split(/\r?\n/)) {
    if (!line.trim() || line.trimStart().startsWith("#")) continue;
    if (/^[^\s-]/.test(line)) {
      if (!/^[\w-]+:/.test(line)) {
        failures.push(`unsupported workspace configuration: ${line}; update workspace discovery`);
      }
      inPackages = /^packages:/.test(line);
      if (inPackages) {
        sections += 1;
        if (!/^packages:[ \t]*(?:#.*)?$/.test(line)) {
          failures.push("unsupported packages declaration; use a block list");
        }
      }
      continue;
    }
    if (inPackages) entries.push(line);
  }
  if (sections !== 1 || entries.length === 0) {
    failures.push("pnpm-workspace.yaml must declare exactly one nonempty packages block list");
  }
  const discovered = new Set();
  for (const line of entries) {
    const pattern = line.match(/^\s*-\s+(?:"([^"]+)"|'([^']+)'|([^\s#]+))\s*(?:#.*)?$/);
    const value = pattern?.[1] ?? pattern?.[2] ?? pattern?.[3];
    if (!value || !/^[\w-]+(?:\/[\w-]+)*\/\*$/.test(value)) {
      failures.push(`unsupported workspace entry: ${line.trim()}; update workspace discovery`);
      continue;
    }
    const parent = value.slice(0, -2);
    if (!existsSync(parent)) {
      failures.push(`workspace directory missing: ${parent}`);
      continue;
    }
    for (const entry of readdirSync(parent, { withFileTypes: true })) {
      const directory = `${parent}/${entry.name}`;
      if ((entry.isDirectory() || entry.isSymbolicLink()) && existsSync(`${directory}/package.json`)) {
        discovered.add(directory);
      }
    }
  }
  return discovered;
}

function checkWorkspacePackages(discoveredWorkspaces) {
  for (const directory of discoveredWorkspaces) {
    const manifest = JSON.parse(read(`${directory}/package.json`));
    const checks = Object.hasOwn(workspaceChecks, directory) ? workspaceChecks[directory] : undefined;
    if (!checks) {
      failures.push(
        `${directory}: unclassified workspace; declare typecheck/test requirements or justified exemptions`,
      );
      continue;
    }
    for (const script of ["typecheck", "test"]) {
      const requirement = checks[script];
      const command = manifest.scripts?.[script];
      const hasScript = typeof command === "string" && command.trim().length > 0;
      if (requirement === true) {
        if (!hasScript) failures.push(`${directory}/package.json missing script ${script}`);
      } else if (typeof requirement !== "string" || !requirement.trim()) {
        failures.push(`${directory}: ${script} exemption requires a reason`);
      } else if (hasScript) {
        failures.push(`${directory}: stale ${script} exemption; require the existing script instead`);
      } else if (script === "typecheck" && existsSync(`${directory}/tsconfig.json`)) {
        failures.push(`${directory}: stale typecheck exemption; tsconfig.json now exists`);
      }
    }
  }
  for (const directory of Object.keys(workspaceChecks)) {
    if (!discoveredWorkspaces.has(directory)) {
      failures.push(`${directory}: stale workspace policy; package is no longer discovered`);
    }
  }
}

const SKIP_DIRS = new Set(["node_modules", ".wrangler", "dist", "build", "__pycache__", "vendor", "data_backup"]);

function walkFiles(dir, predicate, results = []) {
  if (!existsSync(dir)) return results;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(entry.name)) continue;
    const relPath = posix.join(dir, entry.name);
    if (entry.isDirectory()) walkFiles(relPath, predicate, results);
    else if (entry.isFile() && predicate(relPath, entry.name)) results.push(relPath);
  }
  return results;
}

function checkToolTestsWired(checkScript) {
  const runnerSource = existsSync("tools/run-check.mjs") ? read("tools/run-check.mjs") : "";
  const combined = `${checkScript}\n${runnerSource}`;
  const testPattern = /^(?:test|test-.*)\.(?:py|mjs)$|\.(?:test|spec)\.mjs$/;
  for (const tree of ["tools", "apps/worker/tools", "apps/worker/agent-submission", ".github/scripts"]) {
    for (const testFile of walkFiles(tree, (_rel, name) => testPattern.test(name))) {
      const escaped = testFile.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      if (!new RegExp(`(?:^|[\\s"'])${escaped}(?:$|[\\s"'])`).test(combined)) {
        failures.push(
          `orphaned script/tool test (${tree}/) not wired into package.json scripts.check or tools/run-check.mjs: ${testFile}`,
        );
      }
    }
  }
}

function checkMarkdownRelativeLinks() {
  const mdFiles = ["AGENTS.md", "README.md", "docs/AGENTS.md"];
  for (const tree of ["apps", "packages", "tools"]) {
    walkFiles(tree, (_rel, name) => name === "README.md", mdFiles);
  }
  for (const docSection of [
    "docs/reference",
    "docs/guides",
    "docs/operations",
    "docs/plans",
    "docs/audits",
    ".agents",
  ]) {
    walkFiles(docSection, (rel, name) => name.endsWith(".md") && !/(?:^|\/)archive(?:d)?\//.test(rel), mdFiles);
  }
  for (const mdFile of mdFiles) {
    if (!existsSync(mdFile)) continue;
    const stripped = read(mdFile)
      .replace(/^(?:`{3,}|~{3,})[\s\S]*?^(?:`{3,}|~{3,})[ \t]*$/gm, "")
      .replace(/`[^`\n]+`/g, "code");
    for (const match of stripped.matchAll(/!?\[[^\]]*\]\(([^)]+)\)/g)) {
      const raw = match[1].trim().replace(/^<|>$/g, "").split(/\s+/)[0] ?? "";
      if (!raw || raw.startsWith("#") || /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(raw)) continue;
      const targetPath = decodeURIComponent(raw.split("#")[0].split("?")[0]);
      if (!targetPath) continue;
      if (!existsSync(resolve(dirname(mdFile), targetPath))) {
        failures.push(`${mdFile}: broken relative link ${raw}`);
      }
    }
  }
}

function readFrontmatterValue(frontmatter, key) {
  const lines = frontmatter.split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    const match = lines[i].match(new RegExp(`^${key}:\\s*(.*)$`));
    if (!match) continue;
    const inline = match[1].trim();
    if (inline && !/^[|>][+-]?$/.test(inline)) {
      return inline.replace(/^["']|["']$/g, "");
    }
    const block = [];
    for (let j = i + 1; j < lines.length; j += 1) {
      if (/^[ \t]+\S/.test(lines[j])) block.push(lines[j].trim());
      else if (lines[j].trim() === "") continue;
      else break;
    }
    return block.join(" ").trim();
  }
  return "";
}

function checkSkills() {
  const skillsDir = ".agents/skills";
  if (!existsSync(skillsDir)) return;
  for (const entry of readdirSync(skillsDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const skillPath = `${skillsDir}/${entry.name}/SKILL.md`;
    if (!existsSync(skillPath)) {
      failures.push(`${skillsDir}/${entry.name}: missing SKILL.md`);
      continue;
    }
    const content = read(skillPath);
    const frontmatterMatch = content.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
    if (!frontmatterMatch) {
      failures.push(`${skillPath}: missing YAML frontmatter`);
      continue;
    }
    const frontmatter = frontmatterMatch[1];
    const name = readFrontmatterValue(frontmatter, "name");
    const description = readFrontmatterValue(frontmatter, "description");
    if (name !== entry.name) {
      failures.push(`${skillPath}: frontmatter name (${name || "missing"}) must match directory (${entry.name})`);
    }
    if (!description) {
      failures.push(`${skillPath}: frontmatter description must be non-empty`);
    }
  }
}

function checkCaseInsensitiveCollisions() {
  const moduleExt = /\.(?:[cm]?[jt]s|[jt]sx)$/;
  const declExt = /\.d\.[cm]?ts$/;
  const files = [];
  for (const tree of ["apps", "packages", "tools", "docs", ".agents", ".github"]) {
    walkFiles(tree, () => true, files);
  }
  const byLowerPath = new Map();
  const byLowerStem = new Map();
  for (const relPath of files) {
    const lowerPath = relPath.toLowerCase();
    const pathGroup = byLowerPath.get(lowerPath) ?? [];
    pathGroup.push(relPath);
    byLowerPath.set(lowerPath, pathGroup);

    if (moduleExt.test(relPath) && !declExt.test(relPath)) {
      const lowerStem = relPath.replace(moduleExt, "").toLowerCase();
      const stemGroup = byLowerStem.get(lowerStem) ?? [];
      stemGroup.push(relPath);
      byLowerStem.set(lowerStem, stemGroup);
    }
  }
  for (const group of byLowerPath.values()) {
    if (group.length > 1) {
      failures.push(`case-insensitive file path collision (breaks Windows/macOS checkouts): ${group.join(", ")}`);
    }
  }
  for (const group of byLowerStem.values()) {
    if (group.length > 1) {
      failures.push(
        `case-insensitive module stem collision (breaks Windows/macOS extensionless imports): ${group.join(", ")}`,
      );
    }
  }
}

checkWorkspacePackages(discoverWorkspaces());
checkToolTestsWired(rootPackage.scripts?.check ?? "");
checkMarkdownRelativeLinks();
checkSkills();
checkCaseInsensitiveCollisions();

const gitignore = read(".gitignore");
if (!gitignore.includes("data_backup/")) {
  failures.push(".gitignore must exclude data_backup/");
}

if (existsSync("AGENTS.md")) {
  const agents = read("AGENTS.md");
  if (!agents.includes("docs/AGENTS.md")) {
    failures.push("AGENTS.md does not point to docs/AGENTS.md");
  }
}

if (failures.length > 0) {
  console.error(failures.join("\n"));
  process.exit(1);
}

console.log("workspace check ok");
