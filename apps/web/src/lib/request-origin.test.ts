import { describe, expect, it } from "vitest";
import { isSameOriginRequest } from "./request-origin";

function req(headers: Record<string, string>): Pick<Request, "headers"> {
  return { headers: new Headers(headers) };
}

describe("isSameOriginRequest", () => {
  it("allows same-origin browser requests (including behind a proxy)", () => {
    expect(
      isSameOriginRequest(
        req({ origin: "https://judge.example.com", host: "judge.example.com" }),
      ),
    ).toBe(true);
    expect(
      isSameOriginRequest(
        req({ origin: "http://localhost:3000", "x-forwarded-host": "localhost:3000" }),
      ),
    ).toBe(true);
    expect(
      isSameOriginRequest(
        req({
          origin: "https://judge.example.com",
          host: "web:3000",
          "x-forwarded-host": "judge.example.com, web:3000",
        }),
      ),
    ).toBe(true);
  });

  it("rejects cross-origin Origin headers and malformed origins", () => {
    expect(
      isSameOriginRequest(req({ origin: "https://evil.example", host: "judge.example.com" })),
    ).toBe(false);
    expect(
      isSameOriginRequest(req({ origin: "https://judge.example.com.evil.test", host: "judge.example.com" })),
    ).toBe(false);
    expect(isSameOriginRequest(req({ origin: "null", host: "judge.example.com" }))).toBe(false);
    expect(isSameOriginRequest(req({ origin: "file://x", host: "judge.example.com" }))).toBe(false);
  });

  it("allows header-less non-browser clients but rejects explicit cross-site fetches", () => {
    expect(isSameOriginRequest(req({}))).toBe(true);
    expect(isSameOriginRequest(req({ host: "judge.example.com" }))).toBe(true);
    expect(
      isSameOriginRequest(req({ host: "judge.example.com", "sec-fetch-site": "same-origin" })),
    ).toBe(true);
    expect(
      isSameOriginRequest(req({ host: "judge.example.com", "sec-fetch-site": "cross-site" })),
    ).toBe(false);
  });
});
