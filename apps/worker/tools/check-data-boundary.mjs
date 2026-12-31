import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript-api";

const defaultWorker = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const inside = (file, directory) => file === directory || file.startsWith(`${directory}${path.sep}`);
const normalize = (file) => path.normalize(path.resolve(file));
const sdkName = (name) => /^(?:D1|R2)[A-Z]/.test(name);
const STORAGE_BINDINGS = new Set(["DB", "R2", "PUBLIC_COVERS"]);

const dataOperation =
  /^(?:[\w-]+-operations|cached-reads|distribution-streams|distribution-images|authoring-files|scheduler)\.ts$/;

export function checkDataBoundary(worker = defaultWorker) {
  const workerRoot = normalize(worker);
  const src = path.join(workerRoot, "src");
  const data = path.join(src, "data");
  const storage = path.join(src, "storage");
  const index = path.join(src, "index.ts");
  const env = path.join(src, "env.ts");
  const http = path.join(src, "http");
  const contentService = path.join(src, "content-service.ts");
  const contracts = path.join(data, "contracts.ts");

  const configPath = path.join(workerRoot, "tsconfig.json");
  const configFile = ts.readConfigFile(configPath, ts.sys.readFile);
  if (configFile.error) {
    return [ts.flattenDiagnosticMessageText(configFile.error.messageText, "\n")];
  }
  const config = ts.parseJsonConfigFileContent(configFile.config, ts.sys, workerRoot, undefined, configPath);
  if (config.errors.length) {
    return config.errors.map((error) => ts.flattenDiagnosticMessageText(error.messageText, "\n"));
  }
  const files = ts.sys.readDirectory(src, [".ts", ".tsx", ".mts", ".cts", ".js", ".mjs"], undefined, ["**/*"]);
  const compilerOptions = {
    ...config.options,
    noEmit: true,
  };
  const moduleHost = ts.createCompilerHost(compilerOptions, true);
  // Pin host cwd to workerRoot so compilerOptions.types (e.g. @cloudflare/workers-types)
  // resolve identically regardless of the caller's process.cwd().
  moduleHost.getCurrentDirectory = () => workerRoot;
  const program = ts.createProgram(
    [...files, ...config.fileNames.filter((file) => file.endsWith(".d.ts"))],
    compilerOptions,
    moduleHost,
  );
  const optionsDiagnostics = program.getOptionsDiagnostics();
  if (optionsDiagnostics.length) {
    return optionsDiagnostics.map((error) => ts.flattenDiagnosticMessageText(error.messageText, "\n"));
  }
  const checker = program.getTypeChecker();
  const moduleResolutionCache = ts.createModuleResolutionCache(
    workerRoot,
    (fileName) => (ts.sys.useCaseSensitiveFileNames ? fileName : fileName.toLowerCase()),
    compilerOptions,
  );
  const diagnostics = [];
  const nodeModulesFileCache = new WeakMap();
  const libraryFileCache = new WeakMap();
  // Cycle-safe cross-call memoization of reachability to forbidden storage types.
  // True entries are committed immediately on witness paths; false entries are
  // committed only when a Tarjan SCC closes with no outgoing path to a forbidden type.
  const outerTypes = new Map();
  const contractTypes = new Map();

  function computedName(node) {
    if (ts.isStringLiteralLike(node)) return node.text;
    const type = checker.getTypeAtLocation(node);
    if (type.isStringLiteral()) return type.value;
    if (type.isUnion()) {
      for (const member of type.types) {
        if (member.isStringLiteral() && (member.value === "exports" || STORAGE_BINDINGS.has(member.value))) {
          return member.value;
        }
      }
    }
  }

  function staticName(node) {
    return ts.isComputedPropertyName(node) ? computedName(node.expression) : node.text;
  }

  function accessName(node) {
    if (ts.isPropertyAccessExpression(node)) return node.name.text;
    if (ts.isElementAccessExpression(node)) return computedName(node.argumentExpression);
    if (ts.isBindingElement(node)) return staticName(node.propertyName || node.name);
    if (ts.isPropertyAssignment(node) || ts.isShorthandPropertyAssignment(node)) {
      const assignment = node.parent.parent;
      if (
        ts.isBinaryExpression(assignment) &&
        assignment.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
        assignment.left === node.parent
      ) {
        return staticName(node.name);
      }
    }
  }

  function isDataEnv(node) {
    return (
      ts.isInterfaceDeclaration(node) &&
      node.name.text === "DataEnv" &&
      normalize(node.getSourceFile().fileName) === env
    );
  }

  function isNodeModulesSourceFile(sourceFile) {
    let cached = nodeModulesFileCache.get(sourceFile);
    if (cached === undefined) {
      cached = normalize(sourceFile.fileName).includes(`${path.sep}node_modules${path.sep}`);
      nodeModulesFileCache.set(sourceFile, cached);
    }
    return cached;
  }

  function isLibrarySourceFile(sourceFile) {
    let cached = libraryFileCache.get(sourceFile);
    if (cached === undefined) {
      const name = normalize(sourceFile.fileName);
      cached =
        name.includes(`${path.sep}node_modules${path.sep}`) ||
        name.includes(`${path.sep}typescript${path.sep}lib${path.sep}`);
      libraryFileCache.set(sourceFile, cached);
    }
    return cached;
  }

  function report(node, message, remediation) {
    const source = node.getSourceFile();
    const { line, character } = source.getLineAndCharacterOfPosition(node.getStart(source));
    const suffix = remediation
      ? `\n  REMEDIATION: ${remediation}`
      : `\n  REMEDIATION: Pass DataEnv to a data operation; keep D1/R2/PUBLIC_COVERS access inside apps/worker/src/data/ & storage/.`;
    diagnostics.push(`${path.relative(workerRoot, source.fileName)}:${line + 1}:${character + 1}: ${message}${suffix}`);
  }

  function moduleTarget(specifier, source) {
    const resolved = ts.resolveModuleName(
      specifier,
      source.fileName,
      compilerOptions,
      moduleHost,
      moduleResolutionCache,
    ).resolvedModule;
    if (resolved) return normalize(resolved.resolvedFileName);
    // Wrangler Text rules (e.g., .md / .txt assets) exist on disk outside TS module resolution.
    if (specifier.startsWith(".") && /\.(?:md|txt)$/i.test(specifier)) {
      const literal = normalize(path.resolve(path.dirname(source.fileName), specifier));
      if (existsSync(literal)) return literal;
    }
    return undefined;
  }

  function entrypointExport(node, source, target) {
    if (
      normalize(source.fileName) !== index ||
      target !== path.join(data, "service.ts") ||
      !ts.isExportDeclaration(node) ||
      !node.exportClause ||
      !ts.isNamedExports(node.exportClause) ||
      node.isTypeOnly
    )
      return false;
    const [item] = node.exportClause.elements;
    return (
      node.exportClause.elements.length === 1 &&
      !item.isTypeOnly &&
      !item.propertyName &&
      item.name.text === "ReviewData"
    );
  }

  // Resolve module specifiers through the project's TypeScript configuration, including paths aliases.
  function checkModule(node, source, specifier) {
    const target = moduleTarget(specifier, source);
    if (!target) {
      if (specifier.startsWith(".")) report(node, `cannot resolve module '${specifier}'`);
      return;
    }
    if (inside(target, storage)) {
      report(node, `storage implementation is not accessible here: '${specifier}'`);
    } else if (inside(target, data)) {
      if (target === contracts) {
        const typeOnly =
          ts.isImportTypeNode(node) ||
          (ts.isImportDeclaration(node) && node.importClause?.isTypeOnly) ||
          (ts.isExportDeclaration(node) && node.isTypeOnly);
        if (!typeOnly) report(node, "data contracts may only be imported or re-exported as types");
      } else if (!entrypointExport(node, source, target)) {
        const caller = normalize(source.fileName);
        const gateway = path.dirname(caller) === src || inside(caller, http);
        if (!gateway || path.dirname(target) !== data || !dataOperation.test(path.basename(target))) {
          report(node, `data implementation is not accessible here: '${specifier}'`);
        }
      }
    }
  }

  function forbiddenType(root, typeMemo = outerTypes) {
    if (!root) return false;
    const cachedRoot = typeMemo.get(root);
    if (cachedRoot !== undefined) return cachedRoot;

    let nextIndex = 0;
    const indexOf = new Map();
    const stack = [];
    const onStack = new Set();

    function dfs(type) {
      if (!type) return { found: false, low: Infinity };
      const cached = typeMemo.get(type);
      if (cached !== undefined) {
        return cached ? { found: true, low: -1 } : { found: false, low: Infinity };
      }
      if (onStack.has(type)) {
        return { found: false, low: indexOf.get(type) };
      }

      const symbol = type.getSymbol();
      // The gateway passes DataEnv intact, but data contracts must never carry it.
      if (typeMemo === outerTypes && symbol?.declarations?.some(isDataEnv)) return { found: false, low: Infinity };
      const idx = nextIndex++;
      indexOf.set(type, idx);
      stack.push(type);
      onStack.add(type);
      let low = idx;

      const markTrue = () => {
        typeMemo.set(type, true);
        return { found: true, low: -1 };
      };

      if (
        [symbol, type.aliasSymbol].some((item) => item && (sdkName(item.getName()) || item.getName() === "DataEnv"))
      ) {
        return markTrue();
      }

      // Namespace type arguments name the server-side class, not an exposed binding value.
      const isDurableObjectNs =
        symbol?.getName() === "DurableObjectNamespace" &&
        Boolean(symbol.getDeclarations()?.every((declaration) => isNodeModulesSourceFile(declaration.getSourceFile())));

      if (!isDurableObjectNs) {
        const visitChild = (child) => {
          const result = dfs(child);
          if (result.found) return true;
          if (result.low < low) low = result.low;
          return false;
        };

        if (type.isUnionOrIntersection()) {
          for (const part of type.types) {
            if (visitChild(part)) return markTrue();
          }
        }
        if (type.aliasTypeArguments) {
          for (const part of type.aliasTypeArguments) {
            if (visitChild(part)) return markTrue();
          }
        }
        if (type.objectFlags & ts.ObjectFlags.Reference) {
          for (const part of checker.getTypeArguments(type)) {
            if (visitChild(part)) return markTrue();
          }
        }

        const declarations = symbol?.getDeclarations() || [];
        // Union/intersection members are already traversed via `type.types` above; calling
        // getPropertiesOfType/getSignaturesOfType on them would only synthesize combined
        // library signatures (e.g., Promise & Rpc.Stub intersections) without exposing new bindings.
        // Likewise, do not expand platform/library object graphs; their type names were checked above.
        const isLibraryObject =
          declarations.length > 0 &&
          declarations.every((declaration) => isLibrarySourceFile(declaration.getSourceFile()));

        if (!type.isUnionOrIntersection() && !isLibraryObject) {
          for (const property of checker.getPropertiesOfType(type)) {
            if (STORAGE_BINDINGS.has(property.getName())) return markTrue();
            const declaration = property.valueDeclaration || property.declarations?.[0];
            if (declaration && visitChild(checker.getTypeOfSymbolAtLocation(property, declaration))) {
              return markTrue();
            }
          }
          for (const signature of checker.getSignaturesOfType(type, ts.SignatureKind.Call)) {
            if (visitChild(checker.getReturnTypeOfSignature(signature))) return markTrue();
            for (const parameter of signature.parameters) {
              const declaration = parameter.valueDeclaration || parameter.declarations?.[0];
              if (declaration && visitChild(checker.getTypeOfSymbolAtLocation(parameter, declaration))) {
                return markTrue();
              }
            }
          }
        }
      }

      if (low === idx) {
        while (true) {
          const member = stack.pop();
          onStack.delete(member);
          typeMemo.set(member, false);
          if (member === type) break;
        }
      }
      return { found: false, low };
    }

    return dfs(root).found;
  }

  function scan(source) {
    const filename = normalize(source.fileName);
    const isContracts = filename === contracts;
    const workerSource = inside(filename, src);
    const outer = workerSource && !inside(filename, data) && !inside(filename, storage);
    const projectDependency =
      !workerSource && !filename.includes(`${path.sep}node_modules${path.sep}`) && !source.isDeclarationFile;
    if (!workerSource && !projectDependency) return;

    function visit(node) {
      if (isDataEnv(node)) return;
      if (workerSource) {
        if (
          (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
          node.moduleSpecifier &&
          ts.isStringLiteralLike(node.moduleSpecifier) &&
          node.moduleSpecifier.text === "cloudflare:workers"
        ) {
          const clause = ts.isImportDeclaration(node) ? node.importClause : node;
          const names = ts.isImportDeclaration(node) ? node.importClause?.namedBindings : node.exportClause;
          if (
            !clause?.isTypeOnly &&
            names &&
            (ts.isNamedImports(names) || ts.isNamedExports(names)) &&
            names.elements.some((item) => !item.isTypeOnly && (item.propertyName ?? item.name).text === "exports")
          ) {
            report(node, "loopback 'exports' access is restricted to content-service");
          }
        }
        const key = accessName(node);
        if (
          key === "exports" &&
          !(
            filename === contentService &&
            ts.isPropertyAccessExpression(node) &&
            ((ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === "state") ||
              (ts.isIdentifier(node.expression) && node.expression.text === "state")) &&
            ts.isPropertyAccessExpression(node.parent) &&
            node.parent.name.text === "ReviewData"
          )
        ) {
          report(
            node,
            "loopback 'exports' access is restricted to content-service",
            "Use local data operations; only content-service may call state.exports.ReviewData.",
          );
        }
        if (outer && STORAGE_BINDINGS.has(key)) {
          report(node, `binding access '${key}' is restricted to the data region`);
        }
      }
      if (outer || isContracts || projectDependency) {
        if (
          (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
          node.moduleSpecifier &&
          ts.isStringLiteralLike(node.moduleSpecifier)
        ) {
          checkModule(node, source, node.moduleSpecifier.text);
        } else if (
          ts.isImportEqualsDeclaration(node) &&
          ts.isExternalModuleReference(node.moduleReference) &&
          node.moduleReference.expression &&
          ts.isStringLiteralLike(node.moduleReference.expression)
        ) {
          checkModule(node, source, node.moduleReference.expression.text);
        } else if (
          ts.isImportTypeNode(node) &&
          ts.isLiteralTypeNode(node.argument) &&
          ts.isStringLiteralLike(node.argument.literal)
        ) {
          checkModule(node, source, node.argument.literal.text);
        } else if (
          ts.isCallExpression(node) &&
          (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
            (ts.isIdentifier(node.expression) && node.expression.text === "require"))
        ) {
          if (node.arguments.length === 1 && ts.isStringLiteralLike(node.arguments[0]))
            checkModule(node, source, node.arguments[0].text);
          else report(node, "dynamic module specifiers are not permitted at the data boundary");
        }
      }
      if (outer) {
        if (
          (ts.isPropertySignature(node) || ts.isPropertyDeclaration(node)) &&
          node.name &&
          STORAGE_BINDINGS.has(staticName(node.name))
        ) {
          report(node, "storage binding declarations are restricted to the data region");
        }
        if (
          ((ts.isTypeReferenceNode(node) &&
            !(ts.isIndexedAccessTypeNode(node.parent) && node.parent.objectType === node)) ||
            ts.isIndexedAccessTypeNode(node)) &&
          forbiddenType(checker.getTypeFromTypeNode(node))
        ) {
          report(node, "storage-bearing types are restricted to the data region");
        }
        if (ts.isAsExpression(node) || ts.isTypeAssertionExpression(node)) {
          if (node.type.kind === ts.SyntaxKind.AnyKeyword || forbiddenType(checker.getTypeFromTypeNode(node.type))) {
            report(node, "casts to any or storage-bearing types are not permitted outside the data region");
          }
        }
      }
      if (
        (outer || isContracts) &&
        ts.isIdentifier(node) &&
        (sdkName(node.text) || (isContracts && node.text === "DataEnv"))
      ) {
        if (
          ts.isTypeReferenceNode(node.parent) ||
          ts.isExpressionWithTypeArguments(node.parent) ||
          ts.isImportSpecifier(node.parent) ||
          ts.isExportSpecifier(node.parent)
        ) {
          report(node, "storage binding types are restricted to the data implementation");
        }
      }
      if (isContracts && (ts.isTypeAliasDeclaration(node) || ts.isInterfaceDeclaration(node))) {
        if (forbiddenType(checker.getTypeAtLocation(node), contractTypes))
          report(node, "data contracts must not contain storage binding types");
      }
      ts.forEachChild(node, visit);
    }
    visit(source);
  }

  for (const source of program.getSourceFiles()) scan(source);
  return diagnostics;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const diagnostics = checkDataBoundary();
  if (diagnostics.length) {
    console.error(diagnostics.join("\n"));
    process.exitCode = 1;
  } else {
    console.log("Data boundary check passed.");
  }
}
