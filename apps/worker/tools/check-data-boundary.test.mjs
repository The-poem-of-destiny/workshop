import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { checkDataBoundary } from "./check-data-boundary.mjs";

function createWorkerFixture(t) {
  const root = mkdtempSync(path.join(os.tmpdir(), "workshop-data-boundary-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  function put(file, contents) {
    const target = path.join(root, file);
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, contents);
  }
  put(
    "tsconfig.json",
    JSON.stringify({
      compilerOptions: {
        target: "ES2022",
        module: "ESNext",
        moduleResolution: "Bundler",
        strict: true,
        noEmit: true,
      },
      include: ["worker-configuration.d.ts", "src/**/*.ts"],
    }),
  );
  put(
    "worker-configuration.d.ts",
    `
    interface D1Database { prepare(sql: string): unknown; }
    interface R2Bucket { get(key: string): unknown; }
    `,
  );
  put(
    "src/env.ts",
    `export interface Env { version: string; }
    export interface DataEnv extends Env { DB: D1Database; R2: R2Bucket; PUBLIC_COVERS?: R2Bucket; }`,
  );
  put("src/data/contracts.ts", "export interface SafeContract { id: string; }\n");
  return { root, put };
}

test("catches mutually recursive types that indirectly reach D1/R2 without memoization false negatives", (t) => {
  const { root, put } = createWorkerFixture(t);
  // Classic cycle trap: NodeA -> NodeB -> NodeA, and NodeA -> D1Database (visited AFTER NodeB).
  // Checking NodeA first must NOT cache NodeB as false before NodeA discovers D1Database,
  // so a subsequent check on NodeB MUST still report storage-bearing type!
  const outerSource = `
    interface NodeB {
      back: NodeA;
      label: string;
    }
    interface NodeA {
      peer: NodeB;
      leak: D1Database;
    }
    interface CrossC {
      toB: NodeB;
    }
    type WrappedR2<T> = { nested: () => Promise<{ items: T[] }> };
    interface SafeCycleA {
      b: SafeCycleB;
      name: string;
    }
    interface SafeCycleB {
      a: SafeCycleA;
      count: number;
    }

    export function takeA(x: NodeA) { return x; }
    export function takeB(x: NodeB) { return x; }
    export function takeC(x: CrossC) { return x; }
    export function takeR2(x: WrappedR2<R2Bucket>) { return x; }
    export function takeSafe(x: SafeCycleA, y: SafeCycleB) { return [x, y]; }
    `;
  put("src/outer.ts", outerSource);

  const diagnostics = checkDataBoundary(root);
  const byLine = diagnostics.map((line) => line.split("\n")[0]);
  const sourceLines = outerSource.split("\n");
  const lineNumberOf = (snippet) => sourceLines.findIndex((line) => line.includes(snippet)) + 1;
  assert.ok(
    byLine.some((line) => line.includes(`src/outer.ts:${lineNumberOf("takeA")}:`)),
    `expected diagnostic on takeA(x: NodeA), got:\n${byLine.join("\n")}`,
  );
  assert.ok(
    byLine.some((line) => line.includes(`src/outer.ts:${lineNumberOf("takeB")}:`)),
    `expected diagnostic on takeB(x: NodeB) (cycle-safe memoization), got:\n${byLine.join("\n")}`,
  );
  assert.ok(
    byLine.some((line) => line.includes(`src/outer.ts:${lineNumberOf("takeC")}:`)),
    `expected diagnostic on takeC(x: CrossC) (cross-edge into forbidden SCC), got:\n${byLine.join("\n")}`,
  );
  assert.ok(
    byLine.some((line) => line.includes(`src/outer.ts:${lineNumberOf("takeR2")}:`)),
    `expected diagnostic on takeR2(x: WrappedR2<R2Bucket>), got:\n${byLine.join("\n")}`,
  );
  assert.equal(
    byLine.some((line) => line.includes(`src/outer.ts:${lineNumberOf("takeSafe")}:`)),
    false,
    `did not expect diagnostic on safe cycle takeSafe, got:\n${byLine.join("\n")}`,
  );
});

test("catches storage-bearing types inside unions and intersections", (t) => {
  const { root, put } = createWorkerFixture(t);
  put(
    "src/outer.ts",
    `
    type Intersected = Promise<string> & { inner: D1Database };
    type BrandedDb = string & { DB: number };
    type RpcLike = Promise<null> | (Promise<{ bucket: R2Bucket }> & { tag: string });

    export function f1(x: Intersected) { return x; }
    export function f2(x: BrandedDb) { return x; }
    export function f3(x: RpcLike) { return x; }
    `,
  );

  const byLine = checkDataBoundary(root).map((line) => line.split("\n")[0]);
  assert.ok(
    byLine.some((line) => line.includes("src/outer.ts:6:")),
    `expected f1 diagnostic:\n${byLine.join("\n")}`,
  );
  assert.ok(
    byLine.some((line) => line.includes("src/outer.ts:7:")),
    `expected f2 diagnostic:\n${byLine.join("\n")}`,
  );
  assert.ok(
    byLine.some((line) => line.includes("src/outer.ts:8:")),
    `expected f3 diagnostic:\n${byLine.join("\n")}`,
  );
});

test("rejects binding access, internal imports, loopbacks outside review, unsafe casts and contract leaks", (t) => {
  const { root, put } = createWorkerFixture(t);
  put(
    "src/data/contracts.ts",
    `
    import type { DataEnv } from "../env";
    export interface BadContract { nested: DataEnv; }
    `,
  );
  put(
    "src/http/route.ts",
    `
    import type { DataEnv } from "../env";
    import "../storage/projects";
    import "../data/auth-guard";
    export { reserveCoverReplica } from "../data/public-images";
    export function useEnv(e: DataEnv) {
      const { PUBLIC_COVERS: covers } = e;
      const key = "R2";
      return [e.DB, e[key], covers];
    }
    export function castAny(x: unknown) { return x as any; }
    export function readExports(ctx: { exports?: unknown }) { return ctx.exports; }
    `,
  );

  put("src/storage/projects.ts", "export {};");
  put("src/data/auth-guard.ts", "export {};");
  put("src/data/public-images.ts", "export function reserveCoverReplica() {}");
  put("src/data/loop.ts", 'import { exports as workerExports } from "cloudflare:workers";');
  put(
    "src/http/bucket.ts",
    `
    import type { DataEnv } from "../env";
    export function bucket(env: DataEnv, key: "R2" | "PUBLIC_COVERS") { return env[key]; }
    export function database(c: { env: DataEnv }) { let db; ({ env: { DB: db } } = c); return db; }
  `,
  );
  put("src/content-service.ts", "declare const state: DurableObjectState; state.exports.Other;");
  put("src/index.ts", "declare const ctx: ExecutionContext; ctx.exports.ReviewData;");
  const joined = checkDataBoundary(root).join("\n");
  assert.match(joined, /data contracts must not contain storage binding types/);
  assert.match(joined, /storage implementation is not accessible/);
  assert.match(joined, /data implementation is not accessible .*auth-guard/);
  assert.match(joined, /data implementation is not accessible .*public-images/);
  assert.match(joined, /src\/http\/bucket\.ts:.*binding access '(R2|PUBLIC_COVERS)'/);
  assert.match(joined, /src\/http\/bucket\.ts:.*binding access 'DB'/);
  for (const binding of ["DB", "R2", "PUBLIC_COVERS"]) assert.match(joined, new RegExp(`binding access '${binding}'`));
  assert.match(joined, /casts to any or storage-bearing types are not permitted outside the data region/);
  for (const file of ["http/route", "content-service", "index", "data/loop"]) {
    assert.match(joined, new RegExp(`src/${file}\\.ts:.*loopback 'exports' access is restricted`));
  }
});

test("allows passing DataEnv into operations, type-only contracts and the review loopback", (t) => {
  const { root, put } = createWorkerFixture(t);
  put("src/data/service.ts", "export class ReviewData {}");
  put("src/index.ts", 'export { ReviewData } from "./data/service";');
  put("src/content-service.ts", "declare const state: DurableObjectState; state.exports.ReviewData;");
  put(
    "src/data/project-operations.ts",
    'import type { DataEnv } from "../env"; export const load = (env: DataEnv) => env.DB.prepare("SELECT 1");',
  );
  put(
    "src/http/route.ts",
    `
    import type { SafeContract } from "../data/contracts";
    import type { DataEnv } from "../env";
    import { load } from "../data/project-operations";
    interface Context { env: DataEnv; }
    export function query(c: Context) { return load(c.env); }
    export const labels = { env: { DB: "database" } };
    interface Tree {
      label: string;
      children: Tree[];
    }
    export function render(contract: SafeContract, tree: Tree): string {
      return contract.id + tree.label + String(tree.children.length);
    }
    `,
  );

  assert.deepEqual(checkDataBoundary(root), []);
});

test("resolves compilerOptions.types relative to workerRoot regardless of cwd and fails closed when missing", (t) => {
  const { root, put } = createWorkerFixture(t);
  put(
    "node_modules/@types/custom-worker-lib/index.d.ts",
    `
    interface D1CustomDatabase { query(): void; }
    `,
  );
  put(
    "worker-configuration.d.ts",
    `
    interface CustomBindings { MAIN_DB: D1CustomDatabase; }
    `,
  );
  put(
    "tsconfig.json",
    JSON.stringify({
      compilerOptions: {
        target: "ES2022",
        module: "ESNext",
        moduleResolution: "Bundler",
        strict: true,
        noEmit: true,
        types: ["custom-worker-lib"],
      },
      include: ["worker-configuration.d.ts", "src/**/*.ts"],
    }),
  );
  put(
    "src/outer.ts",
    `
    type Wrapper = { handle: CustomBindings["MAIN_DB"] };
    export function leak(w: Wrapper) { return w; }
    `,
  );

  // Run from an unrelated cwd — must still resolve workerRoot/node_modules/@types/custom-worker-lib.
  const diagnostics = checkDataBoundary(root);
  assert.match(diagnostics.join("\n"), /storage-bearing types are restricted to the data region/);

  // Fail closed when a declared type library cannot be resolved.
  put(
    "tsconfig.json",
    JSON.stringify({
      compilerOptions: {
        target: "ES2022",
        module: "ESNext",
        moduleResolution: "Bundler",
        strict: true,
        noEmit: true,
        types: ["nonexistent-type-lib-xyz"],
      },
      include: ["worker-configuration.d.ts", "src/**/*.ts"],
    }),
  );
  const missingDiagnostics = checkDataBoundary(root);
  assert.match(missingDiagnostics.join("\n"), /nonexistent-type-lib-xyz/);
});
