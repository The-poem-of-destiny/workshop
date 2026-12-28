import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript-api";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const policy = {
  "apps/worker": ["packages/contracts", "packages/domain", "packages/content"],
  "apps/tavern-client": ["packages/contracts", "packages/domain"],
  "packages/contracts": ["packages/domain"],
  "packages/domain": [],
  "packages/content": [],
};
const sections = ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"];
const inside = (file, dir) => file === dir || file.startsWith(`${dir}/`);
const ownerOf = (file) => Object.keys(policy).find((dir) => inside(file, dir));
const webRoot = "apps/worker/web/src";
const webModule = (file) => file.slice(webRoot.length + 1).replace(/\.[cm]?[jt]sx?$/, "");

function webImportRemediation(from, to, typeOnly) {
  const feature = inside(from, "features");
  const shared = inside(from, "components") || inside(from, "hooks") || inside(from, "lib") || from === "api";
  const startup = to === "App" || to === "main" || inside(to, "preview");
  if (startup && (feature || shared || inside(from, "shell")))
    return "Keep startup and preview wiring in App or main. Pass required inputs down as props or parameters.";
  if ((feature || shared) && inside(to, "shell"))
    return "Move feature state and its types into the owning feature. Pass shell actions down as callbacks.";
  if (shared && inside(to, "features"))
    return "Keep business logic in the feature. Pass data and callbacks to shared modules.";
  if (inside(from, "lib") && (inside(to, "components") || inside(to, "hooks") || to === "api"))
    return "Keep lib below components, hooks and api.ts. Pass values in or extract shared helpers into lib.";

  const bridge = to === "lib/install-bridge" || to === "lib/worldbook-bridge";
  if (from === "lib/host-transport" && bridge)
    return "Keep protocol details in the bridge. Supply validators and error builders through HostTransportOptions.";
  if (
    !typeOnly &&
    inside(from, "components/ui") &&
    (to === "api" || to === "lib/api-client" || to === "lib/host-transport" || bridge)
  )
    return "Run HTTP and host operations in the caller. Pass callbacks to UI or use 'import type' for types alone.";
}

export function checkArchitecture(base = root) {
  const errors = [];
  const names = new Map();
  for (const dir of Object.keys(policy)) {
    const manifest = JSON.parse(readFileSync(path.join(base, dir, "package.json"), "utf8"));
    if (!manifest.name || names.has(manifest.name)) errors.push(`${dir}: missing or duplicate package name`);
    names.set(manifest.name, dir);
  }
  for (const dir of Object.keys(policy)) {
    const manifest = JSON.parse(readFileSync(path.join(base, dir, "package.json"), "utf8"));
    for (const section of sections) {
      for (const [name, version] of Object.entries(manifest[section] || {})) {
        const target = names.get(name);
        if (target && target !== dir && !policy[dir].includes(target)) {
          errors.push(`${dir}/package.json: forbidden ${section} dependency on ${name}`);
        } else if (!target && (name.startsWith("@workshop/") || version.startsWith("workspace:"))) {
          errors.push(`${dir}/package.json: unknown workspace dependency ${name}`);
        }
      }
    }
  }
  const defaultOptions = {
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    module: ts.ModuleKind.ESNext,
    allowJs: true,
  };
  const configCache = new Map();
  const dirConfigPathCache = new Map();

  function getConfigForFile(file) {
    const fileDir = path.dirname(file);
    let configPath = dirConfigPathCache.get(fileDir);
    if (configPath === undefined) {
      configPath = ts.findConfigFile(fileDir, ts.sys.fileExists) ?? null;
      dirConfigPathCache.set(fileDir, configPath);
    }
    const cacheKey = configPath ?? "__default__";
    let entry = configCache.get(cacheKey);
    if (!entry) {
      const config = configPath && ts.readConfigFile(configPath, ts.sys.readFile);
      const options =
        config && !config.error
          ? ts.parseJsonConfigFileContent(config.config, ts.sys, path.dirname(configPath)).options
          : defaultOptions;
      const resolutionCache = ts.createModuleResolutionCache(
        configPath ? path.dirname(configPath) : base,
        (fileName) => (ts.sys.useCaseSensitiveFileNames ? fileName : fileName.toLowerCase()),
        options,
      );
      entry = { options, resolutionCache };
      configCache.set(cacheKey, entry);
    }
    return entry;
  }

  for (const dir of Object.keys(policy)) {
    const roots = [path.join(base, dir, "src")];
    if (dir === "apps/worker") roots.push(path.join(base, dir, "web/src"));
    for (const sourceRoot of roots.filter(existsSync)) {
      const files = ts.sys.readDirectory(
        sourceRoot,
        [".ts", ".tsx", ".mts", ".cts", ".js", ".mjs", ".cjs"],
        ["**/vendor/**"],
        ["**/*"],
      );
      for (const file of files) scanFile(base, dir, file, names, errors, getConfigForFile(file));
    }
  }
  return errors;
}
function scanFile(base, dir, file, names, errors, { options, resolutionCache }) {
  const source = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);
  const relative = path.relative(base, file).split(path.sep).join("/");
  function report(node, message, remediation) {
    const { line, character } = source.getLineAndCharacterOfPosition(node.getStart(source));
    const suffix = remediation ? `\n  REMEDIATION: ${remediation}` : "";
    errors.push(`${relative}:${line + 1}:${character + 1}: ${message}${suffix}`);
  }
  function inspect(node, specifier) {
    const resolved = ts.resolveModuleName(specifier, file, options, ts.sys, resolutionCache).resolvedModule;
    const absolute =
      resolved?.resolvedFileName || (specifier.startsWith(".") && path.resolve(path.dirname(file), specifier));
    let target = absolute ? path.relative(base, absolute).split(path.sep).join("/") : undefined;
    if (!specifier.startsWith(".")) {
      const name = specifier.startsWith("@") ? specifier.split("/").slice(0, 2).join("/") : specifier.split("/")[0];
      target = target || names.get(name);
      if (!target && name.startsWith("@workshop/")) {
        report(
          node,
          `unknown workspace import '${specifier}'`,
          `Use a declared workspace package in ${dir}/package.json (allowed: ${policy[dir].join(", ") || "none"}).`,
        );
      }
    }
    if (!target) return;
    const owner = ownerOf(target);
    const typeOnly =
      (ts.isImportDeclaration(node) && node.importClause?.isTypeOnly) ||
      (ts.isExportDeclaration(node) && node.isTypeOnly) ||
      ts.isImportTypeNode(node);
    if (owner && owner !== dir && !policy[dir].includes(owner)) {
      report(
        node,
        `forbidden dependency on '${specifier}'`,
        `${dir} may only depend on [${policy[dir].join(", ") || "no other workspace packages"}]. Move shared pure rules to packages/domain or shared schemas to packages/contracts.`,
      );
    } else if (owner && owner !== dir && specifier.startsWith(".")) {
      report(
        node,
        `cross-workspace relative import is forbidden: '${specifier}'`,
        `Import via the workspace package name (e.g. '@workshop/domain' or '@workshop/contracts') instead of a relative path.`,
      );
    }
    if (inside(relative, webRoot) && inside(target, webRoot)) {
      const from = webModule(relative);
      const to = webModule(target);
      const erased = typeOnly || (ts.isImportEqualsDeclaration(node) && node.isTypeOnly);
      const remediation = webImportRemediation(from, to, erased);
      if (remediation) report(node, `forbidden Web dependency on '${specifier}' (${from} -> ${to})`, remediation);
    }
    if (inside(relative, webRoot) && inside(target, "apps/worker") && !inside(target, "apps/worker/web")) {
      report(
        node,
        `Web cannot import Worker implementation '${specifier}'`,
        `Call the Worker over HTTP APIs or import shared types with 'import type' from '@workshop/contracts' / pure rules from '@workshop/domain'.`,
      );
    }
    if (inside(relative, webRoot) && owner === "packages/contracts" && !typeOnly) {
      report(
        node,
        `Web may only import contracts as types: '${specifier}'`,
        `Change this to 'import type { ... } from "${specifier}"' so Zod runtime schemas are not bundled into the web client.`,
      );
    }
    if (
      inside(relative, "apps/worker/src/cache") &&
      inside(target, "apps/worker/src") &&
      !inside(target, "apps/worker/src/cache") &&
      !(target === "apps/worker/src/env.ts" && typeOnly)
    ) {
      report(
        node,
        `cache layer may only import env as types within Worker: '${specifier}'`,
        `Keep cache helpers self-contained; pass needed values as parameters or import only 'import type' from '../env.js'.`,
      );
    }
    if (
      inside(relative, "apps/worker/src/data") &&
      inside(target, "apps/worker/src") &&
      !inside(target, "apps/worker/src/data") &&
      !inside(target, "apps/worker/src/storage") &&
      !inside(target, "apps/worker/src/cache") &&
      target !== "apps/worker/src/content-checker.ts" &&
      target !== "apps/worker/src/observability.ts" &&
      target !== "apps/worker/src/quota-error.ts" &&
      target !== "apps/worker/src/traffic-profile.ts" &&
      target !== "apps/worker/src/write-barrier.ts" &&
      !(target === "apps/worker/src/env.ts" && typeOnly)
    ) {
      report(
        node,
        `data layer cannot import HTTP or gateway module '${specifier}'`,
        `Move shared pure logic to packages/domain or pass request-derived inputs into DataService as plain parameters.`,
      );
    }
    if (
      inside(relative, "apps/worker/src/storage") &&
      inside(target, "apps/worker/src") &&
      !inside(target, "apps/worker/src/storage")
    ) {
      if (inside(target, "apps/worker/src/data")) {
        if (target !== "apps/worker/src/data/contracts.ts" || !typeOnly)
          report(
            node,
            `storage may only import data contracts as types: '${specifier}'`,
            `Use 'import type { ... } from "../data/contracts.js"' and keep runtime orchestration in apps/worker/src/data/.`,
          );
      } else {
        report(
          node,
          `storage cannot import outer Worker module '${specifier}'`,
          `Keep storage modules pure D1/R2 adapters; move shared rules to packages/domain or pass parameters from apps/worker/src/data/.`,
        );
      }
    }
  }
  function visit(node) {
    if (
      (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
      node.moduleSpecifier &&
      ts.isStringLiteralLike(node.moduleSpecifier)
    )
      inspect(node, node.moduleSpecifier.text);
    else if (
      ts.isImportTypeNode(node) &&
      ts.isLiteralTypeNode(node.argument) &&
      ts.isStringLiteralLike(node.argument.literal)
    )
      inspect(node, node.argument.literal.text);
    else if (
      ts.isImportEqualsDeclaration(node) &&
      ts.isExternalModuleReference(node.moduleReference) &&
      node.moduleReference.expression &&
      ts.isStringLiteralLike(node.moduleReference.expression)
    )
      inspect(node, node.moduleReference.expression.text);
    else if (
      ts.isCallExpression(node) &&
      (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
        (ts.isIdentifier(node.expression) && node.expression.text === "require"))
    ) {
      if (node.arguments.length === 1 && ts.isStringLiteralLike(node.arguments[0]))
        inspect(node, node.arguments[0].text);
      else report(node, "dynamic module specifiers cannot be checked against architecture boundaries");
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const errors = checkArchitecture();
  if (errors.length) {
    console.error(errors.join("\n"));
    process.exitCode = 1;
  } else console.log("architecture check ok");
}
