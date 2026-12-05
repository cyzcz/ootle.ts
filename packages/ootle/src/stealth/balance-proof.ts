//   Copyright 2024 The Tari Project
//   SPDX-License-Identifier: BSD-3-Clause

// Balance-proof helpers (no WASM import — depends only on the crypto seam).
//
// These pull the canonical wire JSON out of the two statement carriers and route it
// through `StealthCryptoProvider.generateBalanceProofSignature`. The statement JSONs are
// already canonical (WASM-produced) — they are carried **byte-exact**, never
// re-stringified or re-keyed, or the signed bytes won't match the wire bytes.

import type { StealthCryptoProvider } from "./crypto-provider";
import type { Mask } from "./primitives";
import { CryptoBridgeError, InvalidArgumentError } from "../errors";
import type { BalanceProofSignature, StealthInputsStatement, StealthOutputsStatement } from "./statements";

function assertJsonObjectFragment(fragment: string, label: string): string {
  if (typeof fragment !== "string") {
    throw new InvalidArgumentError(`statementJsonFor: ${label} must be a JSON object string`);
  }
  const trimmed = fragment.trim();
  if (!trimmed.startsWith("{") || !trimmed.endsWith("}")) {
    throw new InvalidArgumentError(
      `statementJsonFor: ${label} fragment is not a JSON object (got: ${fragment.slice(0, 60)})`,
    );
  }
  return fragment;
}

/**
 * The canonical wire JSON the WASM signer hashes for a statement.
 *
 * - **inputs**: prefers the WASM-produced `statementJson` from `buildInputsStatement`
 *   (the canonical signed bytes, carried byte-exact); falls back to `JSON.stringify`
 *   of the structural view only for the revealed-only / test case where no WASM string
 *   was attached. **Throws** if a non-empty inputs statement has no WASM `statementJson`
 *   — those bytes must come from WASM, never be re-derived (silent signature mismatch).
 * - **outputs**: the WASM-produced `statement_json`, carried verbatim.
 *
 * @throws {CryptoBridgeError} when a confidential-inputs statement is missing its WASM `statementJson`.
 * @throws {InvalidArgumentError} when `statement` or its carried `statementJson` is not a JSON object.
 */
export function statementJsonFor(statement: StealthInputsStatement | StealthOutputsStatement): string {
  if (typeof statement !== "object" || statement === null) {
    throw new InvalidArgumentError(
      "statementJsonFor: statement must be a StealthInputsStatement or StealthOutputsStatement",
    );
  }
  if (isOutputsStatement(statement)) {
    // Already the WASM-produced canonical string; carry verbatim after verifying object shape.
    return assertJsonObjectFragment(statement.statementJson, "outputs_statement");
  }
  if (!Array.isArray(statement.inputs)) {
    throw new InvalidArgumentError("statementJsonFor: inputs statement must carry an inputs array");
  }
  // A non-empty inputs statement MUST carry non-blank WASM bytes — refuse to re-derive them.
  if (statement.inputs.length > 0 && (statement.statementJson === undefined || statement.statementJson.trim() === "")) {
    throw new CryptoBridgeError(
      "inputs statement has confidential inputs but no WASM statementJson — call buildInputsStatement first",
      { context: "statementJsonFor" },
    );
  }
  if (statement.statementJson !== undefined) {
    return assertJsonObjectFragment(statement.statementJson, "inputs_statement");
  }
  return JSON.stringify(statement.toJSON());
}

/** Discriminate the two statement carriers (outputs has only a `statementJson` string). */
function isOutputsStatement(
  statement: StealthInputsStatement | StealthOutputsStatement,
): statement is StealthOutputsStatement {
  return !("inputs" in statement);
}

/**
 * Sign the balance proof over an inputs + outputs statement pair.
 *
 * A transfer with **no stealth inputs** uses `inputMask = Mask.zero()`; a
 * **fully-revealed** transfer omits the balance proof entirely (not called here).
 *
 * @returns The `(public_nonce, signature)` balance-proof signature.
 */
export async function signBalanceProof(
  crypto: StealthCryptoProvider,
  inputMask: Mask,
  outputMask: Mask,
  inputsStatement: StealthInputsStatement,
  outputsStatement: StealthOutputsStatement,
): Promise<BalanceProofSignature> {
  const inputsJson = statementJsonFor(inputsStatement);
  const outputsJson = statementJsonFor(outputsStatement);
  return crypto.generateBalanceProofSignature(inputMask, outputMask, inputsJson, outputsJson);
}
