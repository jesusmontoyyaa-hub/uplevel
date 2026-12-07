import { describe, expect, it } from "vitest";
import { isSameOriginRequest } from "@/lib/security/same-origin";

const req = (h: Record<string, string>) => new Headers(h);

describe("same-origin check for upload requests", () => {
  it("accepts the browser's own site", () => {
    expect(isSameOriginRequest(req({ origin: "http://127.0.0.1:3000", host: "127.0.0.1:3000" }))).toBe(true);
    expect(isSameOriginRequest(req({ origin: "https://app.example.com", host: "internal:3000", "x-forwarded-host": "app.example.com" }))).toBe(true);
    expect(isSameOriginRequest(req({ "sec-fetch-site": "same-origin", host: "app.example.com" }))).toBe(true);
  });

  it("refuses other sites, other ports and missing or broken headers", () => {
    expect(isSameOriginRequest(req({ origin: "https://evil.example", host: "app.example.com" }))).toBe(false);
    expect(isSameOriginRequest(req({ origin: "http://127.0.0.1:4000", host: "127.0.0.1:3000" }))).toBe(false);
    expect(isSameOriginRequest(req({ origin: "null", host: "app.example.com" }))).toBe(false);
    expect(isSameOriginRequest(req({ origin: "https://app.example.com" }))).toBe(false);
    expect(isSameOriginRequest(req({ host: "app.example.com" }))).toBe(false);
    expect(isSameOriginRequest(req({ "sec-fetch-site": "cross-site", host: "app.example.com" }))).toBe(false);
  });
});
