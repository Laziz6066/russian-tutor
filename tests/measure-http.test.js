import { describe, expect, test } from "vitest";
import { pickHeaders, withHeaders } from "../scripts/measure/http.js";

describe("withHeaders", () => {
  test("adds headers to a copy of the init, and the given init stays as it was", () => {
    const init = Object.freeze({ method: "POST", headers: Object.freeze({ "content-type": "application/json" }), body: "{}" });
    const next = withHeaders(init, { origin: "https://measure.invalid" });
    expect(next).toEqual({ method: "POST", body: "{}", headers: { "content-type": "application/json", origin: "https://measure.invalid" } });
    expect(init.headers).toEqual({ "content-type": "application/json" });
  });

  test("reads a Headers object or none, and a header given again wins in lower case", () => {
    expect(withHeaders({ headers: new Headers({ Origin: "https://a.example" }) }, { origin: "https://b.example" }).headers).toEqual({
      origin: "https://b.example",
    });
    expect(withHeaders(undefined, { origin: "https://b.example" })).toEqual({ headers: { origin: "https://b.example" } });
  });
});

describe("pickHeaders", () => {
  const headers = new Headers({
    "request-id": "req_test_1",
    "content-type": "text/event-stream",
    "anthropic-ratelimit-requests-remaining": "49",
    "anthropic-ratelimit-tokens-reset": "2026-12-25T09:00:00Z",
    "set-cookie": "made-up=1",
    "x-other": "1",
  });

  test("keeps the named headers (null when absent) and every header with an allowed prefix", () => {
    expect(pickHeaders(headers, ["request-id", "retry-after"], ["anthropic-ratelimit-"])).toEqual({
      "request-id": "req_test_1",
      "retry-after": null,
      "anthropic-ratelimit-requests-remaining": "49",
      "anthropic-ratelimit-tokens-reset": "2026-12-25T09:00:00Z",
    });
  });

  test("nothing else gets through, and missing headers give nulls", () => {
    expect(pickHeaders(headers, ["cf-ray"])).toEqual({ "cf-ray": null });
    expect(pickHeaders(undefined, ["cf-ray", "content-type"])).toEqual({ "cf-ray": null, "content-type": null });
  });
});
