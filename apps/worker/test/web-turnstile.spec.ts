import { afterEach, expect, it, vi } from "vitest";
import { api } from "../web/src/api";
import { registerTurnstileInteractiveRequester, TurnstileCancelledError } from "../web/src/lib/turnstile";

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

it.each(["cancelled", "unavailable"] as const)(
  "a late sibling request does not reopen a %s challenge but a new operation can retry",
  async (failure) => {
    let recover = false;
    let resolveDelayed!: (response: Response) => void;
    const delayed = new Promise<Response>((resolve) => {
      resolveDelayed = resolve;
    });
    const challenge = vi.fn(async () => {
      if (!recover && failure === "cancelled") throw new TurnstileCancelledError();
      return "synthetic-token";
    });
    registerTurnstileInteractiveRequester(challenge);
    const denied = () =>
      Response.json({ error: { code: "turnstile_required", message: "verification" } }, { status: 403 });
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init: RequestInit) => {
        if (!recover && url.endsWith("/regex")) return delayed;
        if (!new Headers(init.headers).has("x-turnstile-token")) return denied();
        return recover
          ? Response.json({ kind: "worldbook", versionId: "test-version", entries: [] })
          : Response.json({ error: { code: "turnstile_unavailable", message: "verification" } }, { status: 503 });
      }),
    );
    const primary = api.projectPreview("fixture", "worldbook");
    const sibling = api.projectPreview("fixture", "regex");
    await expect(primary).rejects.toThrow();
    resolveDelayed(denied());
    await expect(sibling).rejects.toThrow();
    expect(challenge).toHaveBeenCalledTimes(1);
    recover = true;
    await expect(api.projectPreview("fixture", "worldbook")).resolves.toMatchObject({ kind: "worldbook" });
    expect(challenge).toHaveBeenCalledTimes(2);
  },
);
