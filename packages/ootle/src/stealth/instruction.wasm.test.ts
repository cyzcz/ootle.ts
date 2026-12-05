//   Copyright 2024 The Tari Project
//   SPDX-License-Identifier: BSD-3-Clause

// Real-WASM test pinning the load-bearing statement-encoding decision in `instruction.ts`.
//
// The native `StealthTransfer` instruction's `statement` field must deserialise as a
// STRUCTURED OBJECT (not a string) for the engine to accept the transaction. `statementAsWire`
// carries the byte-exact compact JSON as a raw fragment that `serializeUnsignedTx` splices in
// verbatim, so the serialized tx contains the statement as an object. This test builds a real
// WASM-backed `StealthTransferStatement`, encodes the instruction via `statementAsWire`,
// embeds it in a minimal `UnsignedTransactionV1`, and proves the engine's
// `hashUnsignedTransaction` deserialiser accepts the `serializeUnsignedTx` output. A
// string-typed statement is rejected (asserted here too) — that is why the splice produces an
// object, never a JSON string.

import { describe, expect, it } from "vitest";
import {
  generateKeypair,
  generateOotleAddress,
  generateOotleSecretKey,
  hashUnsignedTransaction,
  ootlePublicKeyFromSecretKey,
} from "@tari-project/ootle-wasm";
import type { Instruction, UnsignedTransactionV1 } from "@tari-project/ootle-ts-bindings";
import { CryptoBridgeError, InvalidArgumentError } from "../errors";
import { Network } from "../network";
import { WasmStealthCrypto } from "./wasm-crypto";
import { createOutput, Mask } from "./primitives";
import { StealthInput, StealthInputsStatement, StealthOutputsStatement, StealthTransferStatement } from "./statements";
import { signBalanceProof, statementJsonFor } from "./balance-proof";
import {
  isStealthTransferInstruction,
  statementAsWire,
  stealthTransferInstruction,
  type StealthTransferInstructionInit,
} from "./instruction";
import { serializeUnsignedTx } from "../transaction";

const RESOURCE = "resource_" + "a".repeat(64);

function realDestination(): string {
  const sk = generateOotleSecretKey();
  const pk = ootlePublicKeyFromSecretKey(sk.owner_key, sk.view_key);
  return generateOotleAddress(pk.owner_key, pk.view_key, Network.LocalNet);
}

/** A real public key to receive the revealed output. */
function revealedReceiver(): Uint8Array {
  const sk = generateOotleSecretKey();
  return ootlePublicKeyFromSecretKey(sk.owner_key, sk.view_key).owner_key;
}

async function realStatement(): Promise<StealthTransferStatement> {
  const crypto = new WasmStealthCrypto(Network.LocalNet);
  const { statement: outputsStatement, outputMask } = await crypto.generateOutputsStatement(
    [createOutput({ destination: realDestination(), amount: 1000n, resourceAddress: RESOURCE })],
    { amount: 400n, receiver: revealedReceiver() },
  );
  const inputsStatement = await crypto.buildInputsStatement([], 1400n);
  const balanceProof = await signBalanceProof(crypto, Mask.zero(), outputMask, inputsStatement, outputsStatement);
  return new StealthTransferStatement(inputsStatement, outputsStatement, balanceProof);
}

/** Minimal tx carrying only the stealth instruction (no un-parseable resource Literals). */
function txWithStatement(statement: unknown): UnsignedTransactionV1 {
  return {
    network: Network.LocalNet,
    fee_instructions: [],
    instructions: [
      {
        StealthTransfer: {
          resource_address_ref: { Address: RESOURCE },
          // `unknown` cast: this test deliberately exercises both the object and string forms.
          statement: statement as never,
          revealed_input_bucket: { id: 0, offset: null },
        },
      },
    ],
    inputs: [],
    min_epoch: null,
    max_epoch: 100,
    dry_run: false,
    main_signer: "None",
    blobs: [],
    nonce: 0,
  };
}

describe("stealth instruction statement encoding (real WASM)", () => {
  it("serializeUnsignedTx splices the statement as an object the engine deserialises", async () => {
    const statement = await realStatement();
    const wire = statementAsWire(statement);
    const tx = txWithStatement(wire);
    const serialized = serializeUnsignedTx(tx);

    // The spliced statement is the byte-exact compact JSON object (no JSON.parse round-trip).
    expect(serialized).toContain(`"statement":${statement.toCompactJson()}`);

    // The engine's tx deserialiser accepts the serialized form.
    const kp = generateKeypair();
    const hash = hashUnsignedTransaction(serialized, kp.public_key, kp.public_key);
    expect(hash).toHaveLength(64);
  });

  it("a string-typed statement is rejected by the engine (why we splice an object)", async () => {
    const statement = await realStatement();
    const kp = generateKeypair();
    // Embed the compact JSON STRING directly (the legacy stub's shape) — must throw.
    const tx = txWithStatement(statement.toCompactJson());
    expect(() => hashUnsignedTransaction(serializeUnsignedTx(tx), kp.public_key, kp.public_key)).toThrow();
  });

  it("stealthTransferInstruction handles omitted bucket, normalises resource addresses, and rejects invalid inputs", async () => {
    const statement = await realStatement();
    const omittedBucket = stealthTransferInstruction(
      {
        resourceAddress: "A".repeat(64),
        statement,
      } as unknown as StealthTransferInstructionInit,
      () => {
        throw new Error("resolveBucket must not run when revealedInputBucket is omitted");
      },
    );
    expect(isStealthTransferInstruction(omittedBucket)).toBe(true);
    if (!isStealthTransferInstruction(omittedBucket)) throw new Error("expected StealthTransfer");
    expect(omittedBucket.StealthTransfer.revealed_input_bucket).toBeNull();
    expect(omittedBucket.StealthTransfer.resource_address_ref).toEqual({
      Address: `resource_${"a".repeat(64)}`,
    });

    expect(() =>
      stealthTransferInstruction({ resourceAddress: "resource_bad", revealedInputBucket: null, statement }, () => ({
        id: 0,
        offset: null,
      })),
    ).toThrow(InvalidArgumentError);
    expect(() =>
      stealthTransferInstruction({ resourceAddress: RESOURCE, revealedInputBucket: "   ", statement }, () => ({
        id: 0,
        offset: null,
      })),
    ).toThrow(InvalidArgumentError);

    expect(isStealthTransferInstruction({ StealthTransfer: null } as unknown as Instruction)).toBe(false);
    expect(isStealthTransferInstruction({ StealthTransfer: "bad" } as unknown as Instruction)).toBe(false);
  });

  it("statementJsonFor rejects empty or non-object JSON fragments and blank confidential statementJson", () => {
    const input = new StealthInput(new Uint8Array(32).fill(0x11));
    const blankConfidential = new StealthInputsStatement([input], 0n, "");
    expect(() => statementJsonFor(blankConfidential)).toThrow(CryptoBridgeError);

    expect(() => statementJsonFor(new StealthOutputsStatement(""))).toThrow(InvalidArgumentError);
    expect(() => statementJsonFor(new StealthOutputsStatement("[]"))).toThrow(InvalidArgumentError);
    expect(() => statementJsonFor(new StealthInputsStatement([], 0n, "not-json"))).toThrow(InvalidArgumentError);
    expect(() => statementJsonFor(null as unknown as StealthOutputsStatement)).toThrow(InvalidArgumentError);
  });
});
