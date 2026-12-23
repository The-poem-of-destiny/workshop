import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript-api";

const defaultWorker = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const inside = (file, directory) => file === directory || file.startsWith(`${directory}${path.sep}`);
const normalize = (file) => path.normalize(path.resolve(file));
const sdkName = (name) => /^(?:D1|R2)[A-Z]/.test(name);
const STORAGE_BINDINGS = new Set(["DB", "R2", "PUBLIC_COVERS"]);

function typeOnlyImport(node) {
  return Boolean(node.importClause?.isTypeOnly);
}

function typeOnlyExport(node) {
  return Boolean(node.isTypeOnly);
}

function staticName(node) {
  return ts.isIdentifier(node) || ts.isStringLiteralLike(node) || ts.isNumericLiteral(node) ? node.text : undefined;
}

export function checkDataBoundary(worker = defaultWorker) {
  const workerRoot = normalize(worker);
  const src = path.join(workerRoot, "src");
  const data = path.join(src, "data");
  const storage = path.join(src, "storage");
  const index = path.join(src, "index.ts");
  const client = path.join(src, "data-client.ts");
  const contentService = path.join(src, "content-service.ts");
  const contracts = path.join(data, "contracts.ts");
  const EXPORTS_ALLOWED = new Set([client, index, contentService]);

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
  const typeMemo = new Map();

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
      : `\n  REMEDIATION: Keep D1/R2/PUBLIC_COVERS bindings and storage/data internals inside apps/worker/src/data/ & storage/; call DataService via dataClient() from outer Worker code.`;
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
      !ts.isExportDeclaration(node) ||
      !node.exportClause ||
      !ts.isNamedExports(node.exportClause) ||
      node.isTypeOnly
    )
      return false;
    const allowed =
      target === path.join(data, "service.ts")
        ? "DataService"
        : target === path.join(data, "cached-reads.ts")
          ? "CachedReads"
          : undefined;
    return (
      !!allowed &&
      node.exportClause.elements.length === 1 &&
      node.exportClause.elements[0].name.text === allowed &&
      (!node.exportClause.elements[0].propertyName || node.exportClause.elements[0].propertyName.text === allowed)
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
          (ts.isImportDeclaration(node)
            ? typeOnlyImport(node)
            : ts.isExportDeclaration(node)
              ? typeOnlyExport(node)
              : false);
        if (!typeOnly) report(node, "data contracts may only be imported or re-exported as types");
      } else if (!entrypointExport(node, source, target)) {
        report(node, `data implementation is not accessible here: '${specifier}'`);
      }
    }
  }

  function forbiddenType(root) {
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

      const idx = nextIndex++;
      indexOf.set(type, idx);
      stack.push(type);
      onStack.add(type);
      let low = idx;

      const markTrue = () => {
        typeMemo.set(type, true);
        return { found: true, low: -1 };
      };

      const symbol = type.getSymbol();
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
    const outer = inside(filename, src) && !inside(filename, data) && !inside(filename, storage);
    const projectDependency =
      !inside(filename, src) && !filename.includes(`${path.sep}node_modules${path.sep}`) && !source.isDeclarationFile;
    if (!outer && !isContracts && !projectDependency) return;

    function visit(node) {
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
        if (!EXPORTS_ALLOWED.has(filename)) {
          if (ts.isPropertyAccessExpression(node) && node.name.text === "exports") {
            report(node, "loopback 'exports' access is restricted to data-client, index, and content-service");
          }
          if (
            ts.isElementAccessExpression(node) &&
            node.argumentExpression &&
            staticName(node.argumentExpression) === "exports"
          ) {
            report(node, "loopback 'exports' access is restricted to data-client, index, and content-service");
          }
          if (ts.isBindingElement(node) && staticName(node.propertyName || node.name) === "exports") {
            report(node, "loopback 'exports' destructuring is restricted to data-client, index, and content-service");
          }
        }
        if (ts.isPropertyAccessExpression(node) && STORAGE_BINDINGS.has(node.name.text)) {
          report(node, `binding access '${node.name.text}' is restricted to the data region`);
        }
        if (
          ts.isElementAccessExpression(node) &&
          node.argumentExpression &&
          STORAGE_BINDINGS.has(staticName(node.argumentExpression))
        ) {
          report(node, "binding access is restricted to the data region");
        }
        if (ts.isBindingElement(node) && STORAGE_BINDINGS.has(staticName(node.propertyName || node.name))) {
          report(node, "binding destructuring is restricted to the data region");
        }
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
      if ((outer || isContracts) && ts.isIdentifier(node) && (sdkName(node.text) || node.text === "DataEnv")) {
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
        if (forbiddenType(checker.getTypeAtLocation(node)))
          report(node, "data contracts must not contain storage binding types");
      }
      ts.forEachChild(node, visit);
    }
    visit(source);

    if (filename === client) {
      const module = checker.getSymbolAtLocation(source);
      if (module) {
        for (const exported of checker.getExportsOfModule(module)) {
          const symbol = exported.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(exported) : exported;
          const declaration = symbol.valueDeclaration || symbol.declarations?.[0];
          const type = declaration && checker.getTypeOfSymbolAtLocation(symbol, declaration);
          const isServiceClient =
            exported.getName() === "dataClient" && declaration && ts.isFunctionDeclaration(declaration);
          const signatures = type && checker.getSignaturesOfType(type, ts.SignatureKind.Call);
          const service =
            isServiceClient && signatures?.length === 1 && checker.getReturnTypeOfSignature(signatures[0]);
          // A loopback stub's generic argument is the server class, not a value exposed by RPC.
          // Inspect the projected public RPC members instead of its internal brand/type arguments.
          const exposesStorage = service
            ? checker.getPropertiesOfType(service).some((property) => {
                const member = property.valueDeclaration || property.declarations?.[0];
                if (!member || property.getName().startsWith("__@")) return false;
                return forbiddenType(checker.getTypeOfSymbolAtLocation(property, member));
              })
            : type && forbiddenType(type);
          if (declaration && exposesStorage) {
            report(declaration, `data-client export '${exported.getName()}' exposes a storage-bearing type`);
          }
        }
      }
    }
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
