import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { api, setSessionToken } from "../web/src/api";
import { acquireTurnstileToken } from "../web/src/lib/turnstile";

vi.mock("../web/src/lib/turnstile", () => ({ acquireTurnstileToken: vi.fn() }));

const fetchMock = vi.fn<typeof fetch>();
const client = { version: "2", channel: "stable" as const, buildToken: "verified" };
const acquire = () => api.acquisitions("p/1", "r/1", client);
const success = () => Response.json({ release: { versionId: "r/1" } }, { status: 201 });
const requestHeaders = () => fetchMock.mock.calls.map(([, init]) => new Headers(init?.headers));
const keys = () => requestHeaders().map((headers) => headers.get("Idempotency-Key"));

beforeEach(() => {
  const storage = new Map<string, string>();
  vi.stubGlobal("location", { search: "" });
  vi.stubGlobal("localStorage", { getItem: storage.get.bind(storage), setItem: storage.set.bind(storage) });
  vi.stubGlobal("fetch", fetchMock.mockReset());
  setSessionToken("first");
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

it("replays a lost receipt under the original key and starts a new acquisition on the next click", async () => {
  fetchMock
    .mockRejectedValueOnce(new TypeError("Failed to fetch"))
    .mockResolvedValueOnce(success())
    .mockResolvedValueOnce(success());
  const ready = vi.fn();
  await acquire().then(ready);
  expect(ready).toHaveBeenCalledExactlyOnceWith({ release: { versionId: "r/1" } });
  await acquire();
  const [first, replay, next] = keys();
  expect(first).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  expect(replay).toBe(first);
  expect(next).not.toBe(first);
  expect(fetchMock).toHaveBeenCalledTimes(3);
  expect(fetchMock.mock.calls[1]).toEqual(fetchMock.mock.calls[0]);
  expect(fetchMock.mock.calls[1]?.[0]).toBe("/api/v1/projects/p%2F1/acquisitions?versionId=r%2F1");
  expect(requestHeaders()[1]?.get("x-client-build-token")).toBe("verified");
});

it("retries a truncated successful receipt or a temporary gateway failure", async () => {
  for (const failure of [
    new Response('{"release":', { status: 201 }),
    new Response("", { status: 502 }),
    new Response("", { status: 503 }),
    new Response("", { status: 504 }),
  ]) {
    fetchMock.mockClear().mockResolvedValueOnce(failure).mockResolvedValueOnce(success());
    await expect(acquire()).resolves.toHaveProperty("release.versionId", "r/1");
    expect(keys()).toEqual([keys()[0], keys()[0]]);
  }
});

it("never retries a rejected acquisition, including structured server errors", async () => {
  for (const [status, code] of [
    [400, "bad_request"],
    [401, "unauthorized"],
    [403, "forbidden"],
    [404, "not_found"],
    [409, "conflict"],
    [426, "upgrade_required"],
    [429, "rate_limited"],
    [503, "maintenance"],
  ] as const) {
    fetchMock.mockClear().mockResolvedValueOnce(Response.json({ error: { code } }, { status }));
    await expect(acquire()).rejects.toMatchObject({ status, code });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  }
});

it("never retries after an abort or account switch", async () => {
  const abort = new DOMException("cancelled", "AbortError");
  fetchMock.mockRejectedValueOnce(abort);
  await expect(acquire()).rejects.toBe(abort);
  expect(fetchMock).toHaveBeenCalledTimes(1);
  fetchMock.mockClear().mockImplementationOnce(async () => {
    setSessionToken("second");
    throw new TypeError("Failed to fetch");
  });
  await expect(acquire()).rejects.toThrow();
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

it("shares a single replay allowance across Turnstile challenges", async () => {
  vi.mocked(acquireTurnstileToken).mockResolvedValueOnce("new challenge");
  const last = new TypeError("connection lost");
  fetchMock
    .mockRejectedValueOnce(new TypeError("Failed to fetch"))
    .mockResolvedValueOnce(Response.json({ error: { code: "turnstile_required" } }, { status: 403 }))
    .mockRejectedValueOnce(last);
  await expect(acquire()).rejects.toBe(last);
  expect(fetchMock).toHaveBeenCalledTimes(3);
  expect(new Set(keys()).size).toBe(1);
  expect(requestHeaders()[2]?.get("x-turnstile-token")).toBe("new challenge");
});

it("does not continue an acquisition if the session changes while solving a challenge", async () => {
  vi.mocked(acquireTurnstileToken).mockImplementationOnce(async () => {
    setSessionToken("second");
    return "new challenge";
  });
  fetchMock
    .mockRejectedValueOnce(new TypeError("Failed to fetch"))
    .mockResolvedValueOnce(Response.json({ error: { code: "turnstile_required" } }, { status: 403 }))
    .mockResolvedValueOnce(success());
  await expect(acquire()).rejects.toThrow();
  expect(fetchMock).toHaveBeenCalledTimes(2);
});

it("uses independent keys for concurrent acquisitions and never replays a second network failure", async () => {
  const failure = new TypeError("Failed to fetch");
  fetchMock.mockRejectedValue(failure);
  const results = await Promise.allSettled([acquire(), acquire()]);
  expect(results).toEqual(Array(2).fill({ status: "rejected", reason: failure }));
  const attempts = keys();
  expect(new Set(attempts).size).toBe(2);
  expect(attempts).toHaveLength(4);
  for (const key of attempts) expect(attempts.filter((attempt) => attempt === key)).toHaveLength(2);
});
