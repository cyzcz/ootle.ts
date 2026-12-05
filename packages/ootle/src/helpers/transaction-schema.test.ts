//   Copyright 2026 The Tari Project
//   SPDX-License-Identifier: BSD-3-Clause

import { describe, expect, it } from "vitest";
import { InvalidArgumentError } from "../errors";
import { transactionBody, transactionSchemaVersion } from "./transaction-schema";

describe("transactionBody & transactionSchemaVersion", () => {
  it("extracts V1 and V2 bodies and reports their schema versions", () => {
    const body = { id: "tx_1" };
    expect(transactionBody({ V1: body })).toBe(body);
    expect(transactionSchemaVersion({ V1: body })).toBe(1);
    expect(transactionBody({ V2: body })).toBe(body);
    expect(transactionSchemaVersion({ V2: body })).toBe(2);
  });

  it("returns undefined from transactionBody for null or undefined", () => {
    expect(transactionBody(null)).toBeUndefined();
    expect(transactionBody(undefined)).toBeUndefined();
  });

  it("ignores explicitly-undefined sibling keys on structural objects ({ V1: body, V2: undefined })", () => {
    const body = { id: "tx_v1" };
    const structural = { V1: body, V2: undefined } as unknown as { V1: typeof body };
    expect(transactionBody(structural)).toBe(body);
    expect(transactionSchemaVersion(structural)).toBe(1);
  });

  it("ignores prototype-inherited V1/V2 properties", () => {
    const proto = { V2: { id: "inherited" } };
    const v1 = Object.assign(Object.create(proto) as object, { V1: { id: "own" } }) as { V1: { id: string } };
    expect(transactionBody(v1)).toEqual({ id: "own" });
    expect(transactionSchemaVersion(v1)).toBe(1);
  });

  it("throws InvalidArgumentError on unknown, empty, or ambiguous schema variants", () => {
    const unknownVariant = { V3: { id: "future" } } as unknown as { V1: unknown };
    expect(() => transactionBody(unknownVariant)).toThrow(InvalidArgumentError);
    expect(() => transactionSchemaVersion(unknownVariant)).toThrow(InvalidArgumentError);

    const empty = {} as unknown as { V1: unknown };
    expect(() => transactionBody(empty)).toThrow(InvalidArgumentError);
    expect(() => transactionSchemaVersion(empty)).toThrow(InvalidArgumentError);

    const ambiguous = { V1: { a: 1 }, V2: { a: 2 } } as unknown as { V1: unknown };
    expect(() => transactionBody(ambiguous)).toThrow(InvalidArgumentError);
    expect(() => transactionSchemaVersion(ambiguous)).toThrow(InvalidArgumentError);

    expect(() => transactionSchemaVersion(null as unknown as { V1: unknown })).toThrow(InvalidArgumentError);
  });
});
