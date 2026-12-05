//   Copyright 2024 The Tari Project
//   SPDX-License-Identifier: BSD-3-Clause

// Unit coverage for `OotleWallet`. The wallet routes (does not aggregate) — its
// `signTransaction` delegates to the *default* signer only. The
// `authorizeTransactionAll` path is what collects from every registered signer.
// These tests pin both behaviours so the routing contract stays explicit.
//
// Where a test exercises the real WASM signing path (i.e. `signTransaction` or
// `authorizeTransaction`), the signers are constructed from a freshly-generated
// real Ristretto keypair — `ALICE_PUBLIC` from `fixtures.ts` is a synthetic
// `a2`-repeated byte string that the WASM `hashUnsignedTransaction` correctly
// rejects as an invalid compressed Ristretto point.

import { describe, expect, it } from "vitest";
import { generateKeypair } from "@tari-project/ootle-wasm";
import { OotleWallet } from "./wallet";
import { DefaultSignerNotSetError, InvalidArgumentError, KeyProviderNotFoundError, SignerError } from "./errors";
import type { Signer } from "./signer";
import { TEST_ACCOUNT_ADDRESS } from "./test/fixtures";
import { FixedKeySigner, InlineEphemeralSigner } from "./test/fake-signer";
import { trivialUnsignedTx } from "./test/tx-builders";
import { toHexStr } from "./helpers/hex";

const ALICE_ADDRESS = TEST_ACCOUNT_ADDRESS;
const BOB_ADDRESS = "component_" + "cd".repeat(32);

/** Produce a real Ristretto keypair for tests that touch the WASM signing path. */
function realKeypair(): { secret: Uint8Array; public: Uint8Array } {
  const kp = generateKeypair();
  return { secret: kp.secret_key, public: kp.public_key };
}

/** Shared seal pk for tests that don't care about its value (any 32 valid bytes work). */
const SEAL_PK = generateKeypair().public_key;

describe("OotleWallet", () => {
  it("signs a transaction using the registered default signer", async () => {
    const aliceKp = realKeypair();
    const alice = new FixedKeySigner(aliceKp.secret, aliceKp.public);
    const wallet = new OotleWallet().registerKeyProvider(ALICE_ADDRESS, alice).setDefaultSigner(ALICE_ADDRESS);

    const sigs = await wallet.signTransaction(trivialUnsignedTx(), SEAL_PK, await wallet.getAuthorizerPublicKeys());
    expect(sigs.length).toBe(1);
    expect(sigs[0].public_key).toBe(toHexStr(aliceKp.public));
  });

  it("setDefaultSigner throws KeyProviderNotFoundError when the address has no registered provider", () => {
    const wallet = new OotleWallet();
    expect(() => wallet.setDefaultSigner(ALICE_ADDRESS)).toThrow(KeyProviderNotFoundError);
    expect(() => wallet.setDefaultSigner(ALICE_ADDRESS)).toThrow(
      `No key provider registered for address: ${ALICE_ADDRESS}`,
    );
  });

  it("getAddress throws DefaultSignerNotSetError when no default signer has been set", async () => {
    const aliceKp = realKeypair();
    const wallet = new OotleWallet().registerKeyProvider(
      ALICE_ADDRESS,
      new FixedKeySigner(aliceKp.secret, aliceKp.public),
    );
    await expect(wallet.getAddress()).rejects.toThrow(DefaultSignerNotSetError);
    await expect(wallet.getAddress()).rejects.toThrow("No default signer address set. Call setDefaultSigner() first.");
  });

  it("signTransaction throws DefaultSignerNotSetError when no default signer has been set", async () => {
    const aliceKp = realKeypair();
    const wallet = new OotleWallet().registerKeyProvider(
      ALICE_ADDRESS,
      new FixedKeySigner(aliceKp.secret, aliceKp.public),
    );
    await expect(wallet.signTransaction(trivialUnsignedTx(), SEAL_PK, [aliceKp.public])).rejects.toThrow(
      DefaultSignerNotSetError,
    );
    await expect(wallet.signTransaction(trivialUnsignedTx(), SEAL_PK, [aliceKp.public])).rejects.toThrow(
      "No default signer address set. Call setDefaultSigner() first.",
    );
  });

  it("routes signTransaction to the default signer only (does not aggregate across signers)", async () => {
    const aliceKp = realKeypair();
    const bobKp = realKeypair();
    const wallet = new OotleWallet()
      .registerKeyProvider(ALICE_ADDRESS, new FixedKeySigner(aliceKp.secret, aliceKp.public))
      .registerKeyProvider(BOB_ADDRESS, new FixedKeySigner(bobKp.secret, bobKp.public))
      .setDefaultSigner(BOB_ADDRESS);

    const sigs = await wallet.signTransaction(trivialUnsignedTx(), SEAL_PK, [bobKp.public]);

    expect(sigs.length).toBe(1);
    expect(sigs[0].public_key).toBe(toHexStr(bobKp.public));
  });

  it("authorizeTransaction signs as the named signer regardless of default", async () => {
    const aliceKp = realKeypair();
    const bobKp = realKeypair();
    const wallet = new OotleWallet()
      .registerKeyProvider(ALICE_ADDRESS, new FixedKeySigner(aliceKp.secret, aliceKp.public))
      .registerKeyProvider(BOB_ADDRESS, new FixedKeySigner(bobKp.secret, bobKp.public))
      .setDefaultSigner(ALICE_ADDRESS);

    const auth = await wallet.authorizeTransaction(BOB_ADDRESS, trivialUnsignedTx(), SEAL_PK, [bobKp.public]);
    expect(auth.signerAddress).toBe(BOB_ADDRESS);
    expect(auth.signatures[0].public_key).toBe(toHexStr(bobKp.public));
  });

  it("authorizeTransaction throws KeyProviderNotFoundError when the signer address is not registered", async () => {
    const wallet = new OotleWallet();
    await expect(wallet.authorizeTransaction(ALICE_ADDRESS, trivialUnsignedTx(), SEAL_PK, [])).rejects.toThrow(
      KeyProviderNotFoundError,
    );
    await expect(wallet.authorizeTransaction(ALICE_ADDRESS, trivialUnsignedTx(), SEAL_PK, [])).rejects.toThrow(
      `No key provider registered for address: ${ALICE_ADDRESS}`,
    );
  });

  it("authorizeTransactionAll collects one authorization per registered signer", async () => {
    const aliceKp = realKeypair();
    const alice = new FixedKeySigner(aliceKp.secret, aliceKp.public);
    const bob = InlineEphemeralSigner.generate();
    const wallet = new OotleWallet().registerKeyProvider(ALICE_ADDRESS, alice).registerKeyProvider(BOB_ADDRESS, bob);

    const auths = await wallet.authorizeTransactionAll(trivialUnsignedTx(), SEAL_PK);
    expect(auths.length).toBe(2);
    const addresses = auths.map((a) => a.signerAddress).sort();
    expect(addresses).toEqual([ALICE_ADDRESS, BOB_ADDRESS].sort());
  });

  it("getKeyProvider and getSignerAddresses report the registered providers", () => {
    const aliceKp = realKeypair();
    const alice = new FixedKeySigner(aliceKp.secret, aliceKp.public);
    const wallet = new OotleWallet().registerKeyProvider(ALICE_ADDRESS, alice);
    expect(wallet.getKeyProvider(ALICE_ADDRESS)).toBe(alice);
    expect(wallet.getKeyProvider(BOB_ADDRESS)).toBeUndefined();
    expect(wallet.getSignerAddresses()).toEqual([ALICE_ADDRESS]);
  });

  it("delegates getViewSecret and addStealthSignature to the default signer when supported", async () => {
    const aliceKp = realKeypair();
    const expectedViewSecret = new Uint8Array(32).fill(0x55);
    const expectedSig = { public_key: "ab".repeat(32), signature: "cd".repeat(64) };
    const stealthSigner: Signer = {
      getAddress: async () => ALICE_ADDRESS,
      getPublicKey: async () => aliceKp.public,
      signTransaction: async () => [],
      getViewSecret: async () => expectedViewSecret,
      addStealthSignature: async () => expectedSig,
    };
    const wallet = new OotleWallet().registerKeyProvider(ALICE_ADDRESS, stealthSigner).setDefaultSigner(ALICE_ADDRESS);

    expect(await wallet.getViewSecret()).toEqual(expectedViewSecret);
    const sig = await wallet.addStealthSignature("{}", new Uint8Array(32), SEAL_PK, {
      crypto: { stealthDhSecret: async () => new Uint8Array(32) },
      viewSecret: expectedViewSecret,
      authorizers: [],
    });
    expect(sig).toEqual(expectedSig);
  });

  it("throws SignerError when the default signer lacks getViewSecret or addStealthSignature", async () => {
    const aliceKp = realKeypair();
    const alice = new FixedKeySigner(aliceKp.secret, aliceKp.public);
    const wallet = new OotleWallet().registerKeyProvider(ALICE_ADDRESS, alice).setDefaultSigner(ALICE_ADDRESS);

    await expect(wallet.getViewSecret()).rejects.toThrow(SignerError);
    await expect(
      wallet.addStealthSignature("{}", new Uint8Array(32), SEAL_PK, {
        crypto: { stealthDhSecret: async () => new Uint8Array(32) },
        viewSecret: new Uint8Array(32),
        authorizers: [],
      }),
    ).rejects.toThrow(SignerError);
  });

  it("rejects empty, whitespace, padded, or non-Signer inputs in registerKeyProvider", () => {
    const aliceKp = realKeypair();
    const alice = new FixedKeySigner(aliceKp.secret, aliceKp.public);
    const wallet = new OotleWallet();

    expect(() => wallet.registerKeyProvider("", alice)).toThrow(InvalidArgumentError);
    expect(() => wallet.registerKeyProvider("   ", alice)).toThrow(InvalidArgumentError);
    expect(() => wallet.registerKeyProvider(` ${ALICE_ADDRESS} `, alice)).toThrow(InvalidArgumentError);
    expect(() => wallet.registerKeyProvider(ALICE_ADDRESS, null as unknown as Signer)).toThrow(InvalidArgumentError);
  });

  it("validates 32-byte key boundaries and snapshots providers in authorizeTransactionAll", async () => {
    const aliceKp = realKeypair();
    const bobKp = realKeypair();
    let walletRef: OotleWallet | null = null;

    const slowAlice: Signer = {
      getAddress: async () => ALICE_ADDRESS,
      getPublicKey: async () => {
        // Concurrent registration while authorizers are being collected must not
        // sneak an uncollected signer into the same authorizeTransactionAll batch.
        walletRef?.registerKeyProvider(BOB_ADDRESS, new FixedKeySigner(bobKp.secret, bobKp.public));
        return aliceKp.public;
      },
      signTransaction: async (_tx, _sealPk, authorizers) => [
        { public_key: toHexStr(authorizers[0]), signature: "ab".repeat(64) },
      ],
    };

    const wallet = new OotleWallet().registerKeyProvider(ALICE_ADDRESS, slowAlice).setDefaultSigner(ALICE_ADDRESS);
    walletRef = wallet;

    const auths = await wallet.authorizeTransactionAll(trivialUnsignedTx(), SEAL_PK);
    expect(auths).toHaveLength(1);
    expect(auths[0].signerAddress).toBe(ALICE_ADDRESS);

    // Malformed sealPublicKey / authorizer / stealth key lengths fail at the wallet boundary.
    await expect(wallet.signTransaction(trivialUnsignedTx(), new Uint8Array(31), [aliceKp.public])).rejects.toThrow(
      InvalidArgumentError,
    );
    await expect(wallet.signTransaction(trivialUnsignedTx(), SEAL_PK, [new Uint8Array(31)])).rejects.toThrow(
      InvalidArgumentError,
    );
    await expect(new OotleWallet().authorizeTransactionAll(trivialUnsignedTx(), new Uint8Array(31))).rejects.toThrow(
      InvalidArgumentError,
    );

    const badStealthSigner: Signer = {
      getAddress: async () => ALICE_ADDRESS,
      getPublicKey: async () => aliceKp.public,
      signTransaction: async () => [],
      getViewSecret: async () => new Uint8Array(31),
      addStealthSignature: async () => ({ public_key: "ab".repeat(32), signature: "cd".repeat(64) }),
    };
    const stealthWallet = new OotleWallet()
      .registerKeyProvider(ALICE_ADDRESS, badStealthSigner)
      .setDefaultSigner(ALICE_ADDRESS);
    await expect(stealthWallet.getViewSecret()).rejects.toThrow(InvalidArgumentError);
    await expect(
      stealthWallet.addStealthSignature("{}", new Uint8Array(31), SEAL_PK, {
        crypto: { stealthDhSecret: async () => new Uint8Array(32) },
        viewSecret: new Uint8Array(32),
        authorizers: [],
      }),
    ).rejects.toThrow(InvalidArgumentError);
  });

  it("returns defensive copies of publicKey and viewSecret", async () => {
    const secretBuf = new Uint8Array(32).fill(0x77);
    const pubBuf = new Uint8Array(32).fill(0x88);
    const signer: Signer = {
      getAddress: async () => ALICE_ADDRESS,
      getPublicKey: async () => pubBuf,
      signTransaction: async () => [],
      getViewSecret: async () => secretBuf,
    };
    const wallet = new OotleWallet().registerKeyProvider(ALICE_ADDRESS, signer).setDefaultSigner(ALICE_ADDRESS);
    const pk = await wallet.getPublicKey();
    const vs = await wallet.getViewSecret();
    pk[0] = 0;
    vs[0] = 0;
    expect(pubBuf[0]).toBe(0x88);
    expect(secretBuf[0]).toBe(0x77);
  });
});
