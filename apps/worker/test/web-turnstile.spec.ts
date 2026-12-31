import { afterEach, expect, it, vi } from "vitest";
import { api } from "../web/src/api";
import { registerTurnstileInteractiveRequester } from "../web/src/lib/turnstile";

afterEach(() => {
  vi.unstubAllGlobals();
  registerTurnstileInteractiveRequester(null);
});

it("concurrent protected reads share verification but each gets its own authorized response", async () => {
  let accepted = false;
  let verify!: (token: string) => void;
  let requested = 0;
  const challenge = vi.fn(
    () =>
      new Promise<string>((resolve) => {
        verify = resolve;
      }),
  );
  const submittedTokens: string[] = [];
  registerTurnstileInteractiveRequester(challenge);
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit) => {
      const token = new Headers(init.headers).get("x-turnstile-token");
      if (!accepted && !token) {
        requested++;
        return Response.json({ error: { code: "turnstile_required", message: "verification" } }, { status: 403 });
      }
      if (token) {
        submittedTokens.push(token);
        accepted = true;
      }
      return Response.json({ kind: url.split("/").at(-1), versionId: "test-version", entries: [] });
    }),
  );
  const worldbook = api.projectPreview("fixture", "worldbook");
  const regex = api.projectPreview("fixture", "regex");
  await vi.waitFor(() => {
    expect(requested).toBe(2);
    expect(challenge).toHaveBeenCalledTimes(1);
  });
  verify("synthetic-token");
  await expect(worldbook).resolves.toMatchObject({ kind: "worldbook" });
  await expect(regex).resolves.toMatchObject({ kind: "regex" });
  expect(submittedTokens).toEqual(["synthetic-token"]);
});

it("a verification service outage does not request another challenge", async () => {
  const challenge = vi.fn(async () => "synthetic-token");
  registerTurnstileInteractiveRequester(challenge);
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string, init: RequestInit) => {
      const sent = new Headers(init.headers).has("x-turnstile-token");
      return Response.json(
        {
          error: { code: sent ? "turnstile_unavailable" : "turnstile_required", message: "verification" },
        },
        { status: sent ? 503 : 403 },
      );
    }),
  );
  await expect(api.projectPreview("fixture", "worldbook")).rejects.toMatchObject({ status: 503 });
  expect(challenge).toHaveBeenCalledTimes(1);
});
