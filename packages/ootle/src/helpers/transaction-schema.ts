//   Copyright 2026 The Tari Project
//   SPDX-License-Identifier: BSD-3-Clause

// Mirrors the helpers of the same name in `@tari-project/ootle-ts-bindings`. They are defined here, not
// re-exported, because the bindings package is not loadable as a Node ES module (no `"type": "module"`,
// extensionless re-exports), so a runtime import of it breaks every Node consumer of this package.

import { InvalidArgumentError } from "../errors";

/** A transaction enum value: one key naming its schema (`V1`, `V2`, ...), all sharing one body type. */
type SchemaVersioned<B> = { V1: B } | { V2: B };

function inspectSchemaVersion<B>(transaction: SchemaVersioned<B>): { version: 1 | 2; body: B } {
  if (typeof transaction !== "object" || transaction === null) {
    throw new InvalidArgumentError("Expected a schema-versioned transaction object");
  }
  const record = transaction as Record<string, unknown>;
  const hasV1 = Object.hasOwn(record, "V1") && record.V1 !== undefined;
  const hasV2 = Object.hasOwn(record, "V2") && record.V2 !== undefined;
  if (hasV1 && hasV2) {
    throw new InvalidArgumentError("Ambiguous transaction schema: object carries both V1 and V2");
  }
  if (hasV2) {
    return { version: 2, body: record.V2 as B };
  }
  if (hasV1) {
    return { version: 1, body: record.V1 as B };
  }
  throw new InvalidArgumentError(
    `Unsupported or missing transaction schema variant (keys: ${Object.keys(record).join(", ") || "none"})`,
  );
}

/**
 * The body of a schema-versioned transaction value (`Transaction`, `UnsignedTransaction`,
 * `UnsealedTransaction` or `PrunedTransaction`), whatever its schema.
 *
 * @throws {InvalidArgumentError} if a non-nullish object carries neither `V1` nor `V2`, or carries both.
 */
export function transactionBody<B>(transaction: SchemaVersioned<B>): B;
export function transactionBody<B>(transaction: SchemaVersioned<B> | null | undefined): B | undefined;
export function transactionBody<B>(transaction: SchemaVersioned<B> | null | undefined): B | undefined {
  if (transaction === null || transaction === undefined) {
    return undefined;
  }
  return inspectSchemaVersion(transaction).body;
}

/**
 * The schema version of a schema-versioned transaction value.
 *
 * @throws {InvalidArgumentError} if `transaction` is not a valid `V1` or `V2` envelope.
 */
export function transactionSchemaVersion(transaction: SchemaVersioned<unknown>): number {
  return inspectSchemaVersion(transaction).version;
}
