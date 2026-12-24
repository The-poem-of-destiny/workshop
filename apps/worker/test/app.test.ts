import { SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { forwardDataRequest } from "../src/data-client";
import { shouldSampleRequest } from "../src/http/helpers";
import { INTERNAL_REQUEST_ID_HEADER, redactSensitiveText } from "../src/observability";

describe("worker skeleton", () => {
  it("returns a valid health response", async () => {
    const response = await SELF.fetch("https://workshop.test/api/v1/health");
    expect(response.status).toBe(200);
    expect(response.headers.get("x-request-id")).toBeTruthy();
    expect(response.headers.get("access-control-expose-headers")).toBe("x-request-id");
    await expect(response.json()).resolves.toMatchObject({
      ok: true,
      service: "workshop",
      version: "test",
      bindings: { db: true, r2: true, assets: true },
    });
  });

  it("returns JSON 404 with server-generated requestId for unknown API paths", async () => {
    const response = await SELF.fetch("https://workshop.test/api/v1/unknown", {
      headers: { "x-request-id": "client-forged-id" },
    });
    expect(response.status).toBe(404);
    const requestId = response.headers.get("x-request-id");
    expect(requestId).toBeTruthy();
    expect(requestId).not.toBe("client-forged-id");
    expect(response.headers.get("access-control-expose-headers")).toBe("x-request-id");
    await expect(response.json()).resolves.toEqual({
      error: { code: "not_found", message: "Not found", requestId },
    });
  });

  it("always logs status >= 400 regardless of sampling rate", () => {
    expect(shouldSampleRequest(400, 0, 0.99)).toBe(true);
    expect(shouldSampleRequest(404, 0, 0.99)).toBe(true);
    expect(shouldSampleRequest(500, 0, 0.99)).toBe(true);
    expect(shouldSampleRequest(200, 0, 0)).toBe(false);
    expect(shouldSampleRequest(200, 0.1, 0.05)).toBe(true);
    expect(shouldSampleRequest(200, 0.1, 0.5)).toBe(false);
  });

  it("redacts Bearer, Basic, quoted, JSON, and unquoted credentials", () => {
    expect(redactSensitiveText("Authorization: Bearer secret-tok.123")).toBe("Authorization: Bearer [redacted]");
    expect(redactSensitiveText("Authorization: Basic dXNlcjpwYXNz")).toBe("Authorization: Basic [redacted]");
    expect(redactSensitiveText('{"access_token":"tok_abc","ok":true}')).toBe('{"access_token":"[redacted]","ok":true}');
    expect(redactSensitiveText("password=\"s3cr3t\" access_token='tok_xyz' client_secret=raw123&next=1")).toBe(
      "password=\"[redacted]\" access_token='[redacted]' client_secret=[redacted]&next=1",
    );
  });

  it("overwrites client-forged x-internal-request-id when forwarding to DataService", async () => {
    let forwardedId: string | null = null;
    const context = {
      exports: {
        DataService: {
          fetch(req: Request) {
            forwardedId = req.headers.get(INTERNAL_REQUEST_ID_HEADER);
            return Promise.resolve(new Response("ok"));
          },
        },
      } as unknown as Cloudflare.Exports,
    };
    const forged = new Request("https://workshop.test/api/v1/assets/test.png", {
      headers: { [INTERNAL_REQUEST_ID_HEADER]: "forged-client-id" },
    });
    const res = await forwardDataRequest(context, forged, "server-generated-id");
    expect(res.status).toBe(200);
    expect(forwardedId).toBe("server-generated-id");

    // End-to-end Worker entry also ignores forged x-internal-request-id and x-request-id
    const edgeRes = await SELF.fetch("https://workshop.test/api/v1/unknown", {
      headers: {
        "x-request-id": "forged-external",
        [INTERNAL_REQUEST_ID_HEADER]: "forged-internal",
      },
    });
    const edgeId = edgeRes.headers.get("x-request-id");
    expect(edgeId).toBeTruthy();
    expect(edgeId).not.toBe("forged-external");
    expect(edgeId).not.toBe("forged-internal");
  });

  it("sets security headers on API responses", async () => {
    const response = await SELF.fetch("https://workshop.test/api/v1/unknown");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(response.headers.get("referrer-policy")).toBe("same-origin");
    expect(response.headers.get("cache-control")).toBe("private, no-store");

    const unauthorized = await SELF.fetch("https://workshop.test/api/v1/me");
    expect(unauthorized.status).toBe(401);
    expect(unauthorized.headers.get("cache-control")).toBe("private, no-store");
  });

  it("does not swallow API 404 into the text fallback", async () => {
    const response = await SELF.fetch("https://workshop.test/api");
    expect(response.status).toBe(404);
    expect(response.headers.get("content-type")).toContain("application/json");
  });

  it("keeps non-API fallback as text", async () => {
    const response = await SELF.fetch("https://workshop.test/missing");
    expect(response.status).toBe(404);
    expect(response.headers.get("content-type")).toContain("text/plain");
  });

  it("serves static robots.txt with public agent submission and checker allowances", async () => {
    const response = await SELF.fetch("https://workshop.test/robots.txt");
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("text/plain");
    const text = await response.text();
    expect(text).toContain("Allow: /api/v1/agent/submission/");
    expect(text).toContain("Allow: /client/checker/v/");

    const head = await SELF.fetch("https://workshop.test/robots.txt", { method: "HEAD" });
    expect(head.status).toBe(200);
  });
});
