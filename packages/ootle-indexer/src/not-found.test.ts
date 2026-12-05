//   Copyright 2024 The Tari Project
//   SPDX-License-Identifier: BSD-3-Clause

import { HttpError } from "@tari-project/indexer-client";
import { IndexerClientError, SubstateNotFoundError } from "@tari-project/ootle";
import { describe, expect, it } from "vitest";
import { isNotFoundError } from "./not-found";

describe("isNotFoundError", () => {
  it("recognises SubstateNotFoundError even when its message does not contain 'not found'", () => {
    const err = new SubstateNotFoundError("Missing state entry", { substateId: "component_abc" });
    expect(isNotFoundError(err)).toBe(true);
  });

  it("classifies HTTP status codes carried on cause chains before falling back to message matching", () => {
    const wrapped500 = new IndexerClientError("Failed to fetch substate: upstream shard not found", {
      cause: new HttpError(500, "Internal Server Error", "upstream shard not found"),
    });
    expect(isNotFoundError(wrapped500)).toBe(false);

    const wrapped404 = new Error("Request failed", {
      cause: new HttpError(404, "Gone", ""),
    });
    expect(isNotFoundError(wrapped404)).toBe(true);
  });

  it("handles cyclic cause chains without infinite recursion", () => {
    const a = new Error("outer failure");
    const b = new Error("inner failure", { cause: a });
    Object.defineProperty(a, "cause", { value: b });
    expect(isNotFoundError(a)).toBe(false);
  });

  it("ignores NaN status values and inspects response.status when present", () => {
    expect(isNotFoundError({ status: Number.NaN, message: "Substate not found" })).toBe(true);
    expect(isNotFoundError({ response: { status: 404 }, message: "Lookup failed" })).toBe(true);
    expect(isNotFoundError({ response: { status: 502 }, message: "Upstream substate not found" })).toBe(false);
  });

  it("rejects JSON-RPC method-not-found and network/DNS/route errors containing 'not found'", () => {
    // FetchTransport throws `new Error(`${json.error.code}: ${json.error.message}`)`
    expect(isNotFoundError(new Error("-32601: Method not found"))).toBe(false);
    expect(isNotFoundError({ code: -32601, message: "Substate not found" })).toBe(false);
    expect(isNotFoundError(new Error("Route not found"))).toBe(false);
    expect(isNotFoundError(new Error("Endpoint not found"))).toBe(false);
    expect(isNotFoundError(new Error("DNS host not found"))).toBe(false);
    expect(isNotFoundError(new Error("Server not found"))).toBe(false);
  });

  it("supports plain error objects with string messages and never throws on null-prototype objects", () => {
    expect(isNotFoundError({ code: 404, message: "Substate not found" })).toBe(true);
    const nullProto = Object.create(null) as Record<string, unknown>;
    nullProto.detail = "opaque";
    expect(() => isNotFoundError(nullProto)).not.toThrow();
    expect(isNotFoundError(nullProto)).toBe(false);
  });
});
