//   Copyright 2024 The Tari Project
//   SPDX-License-Identifier: BSD-3-Clause

import type { TransactionSignature, UnsignedTransactionV1 } from "@tari-project/ootle-ts-bindings";
import type { Signer, SignerStealthCrypto } from "./signer";
import { collectAuthorizers } from "./transaction";
import { assertByteLength } from "./helpers/bytes";
import { DefaultSignerNotSetError, InvalidArgumentError, KeyProviderNotFoundError, SignerError } from "./errors";

const KEY_BYTE_LENGTH = 32;

function assertValidSignerAddress(address: string, context: string): void {
  if (typeof address !== "string" || address.trim().length === 0 || address !== address.trim()) {
    throw new InvalidArgumentError(`${context}: address must be a non-empty string without leading/trailing spaces`);
  }
}

function assertSignerShape(provider: Signer): void {
  if (
    typeof provider !== "object" ||
    provider === null ||
    typeof provider.getAddress !== "function" ||
    typeof provider.getPublicKey !== "function" ||
    typeof provider.signTransaction !== "function"
  ) {
    throw new InvalidArgumentError("OotleWallet.registerKeyProvider: provider must implement Signer");
  }
}

function assertAuthorizerKeys(authorizers: Uint8Array[], context: string): void {
  if (!Array.isArray(authorizers)) {
    throw new InvalidArgumentError(`${context}: authorizers must be an array of 32-byte keys`);
  }
  for (const [i, key] of authorizers.entries()) {
    assertByteLength(key, KEY_BYTE_LENGTH, `${context} authorizers[${i}]`);
  }
}

/**
 * The result of authorizing a transaction: a set of signatures from one signer.
 * Mirrors `TransactionAuthorization` from the Rust ootle-rs crate.
 */
export interface TransactionAuthorization {
  signerAddress: string;
  signatures: TransactionSignature[];
}

/**
 * A wallet that manages multiple key providers (one per component address) and
 * can sign transactions on behalf of any registered signer.
 *
 * Mirrors `OotleWallet` from the Rust ootle-rs crate.
 *
 * @example
 * ```ts
 * const wallet = new OotleWallet();
 * wallet.registerKeyProvider(myAddress, mySecretKeyWallet);
 * wallet.setDefaultSigner(myAddress);
 *
 * const signed = await wallet.authorizeTransaction(unsignedTx);
 * ```
 */
export class OotleWallet implements Signer {
  private keyProviders: Map<string, Signer>;
  private defaultSignerAddress: string | null = null;

  constructor() {
    this.keyProviders = new Map();
  }

  /**
   * Registers a key provider (a `Signer`) for the given component address.
   *
   * Stealth capabilities (`getViewSecret`/`addStealthSignature`) are optional methods on
   * `Signer` (see {@link Signer}); the stealth spend authorizer uses them when present.
   *
   * @throws {InvalidArgumentError} when `address` is empty/whitespace-padded or `provider` is invalid.
   */
  public registerKeyProvider(address: string, provider: Signer): this {
    assertValidSignerAddress(address, "OotleWallet.registerKeyProvider");
    assertSignerShape(provider);
    this.keyProviders.set(address, provider);
    return this;
  }

  /**
   * Sets the address used when `signTransaction` is called without specifying a signer.
   *
   * @throws {KeyProviderNotFoundError} when no key provider has been registered for
   *   `address`.
   */
  public setDefaultSigner(address: string): this {
    this.requireKeyProvider(address, "explicit");
    this.defaultSignerAddress = address;
    return this;
  }

  /**
   * Returns the default signer address, or throws if none is set.
   *
   * @throws {DefaultSignerNotSetError} when no default signer is configured.
   */
  public async getAddress(): Promise<string> {
    if (this.defaultSignerAddress === null) {
      throw new DefaultSignerNotSetError("No default signer address set. Call setDefaultSigner() first.");
    }
    return Promise.resolve(this.defaultSignerAddress);
  }

  /**
   * @throws {DefaultSignerNotSetError} when no default signer is configured.
   * @throws {KeyProviderNotFoundError} when the default address has no registered provider.
   * @throws {InvalidArgumentError} when the underlying signer returns a non-32-byte key.
   */
  public async getPublicKey(): Promise<Uint8Array> {
    const publicKey = await this.getSignerOrThrow().getPublicKey();
    return new Uint8Array(assertByteLength(publicKey, KEY_BYTE_LENGTH, "OotleWallet.getPublicKey"));
  }

  /**
   * Signs using the default signer.
   *
   * @throws {DefaultSignerNotSetError} when no default signer is configured.
   * @throws {KeyProviderNotFoundError} when the default address has no registered provider.
   * @throws {InvalidArgumentError} when `sealPublicKey` or any entry in `authorizers` is not 32 bytes.
   */
  public async signTransaction(
    unsignedTx: UnsignedTransactionV1,
    sealPublicKey: Uint8Array,
    authorizers: Uint8Array[],
  ): Promise<TransactionSignature[]> {
    const signer = this.getSignerOrThrow();
    assertByteLength(sealPublicKey, KEY_BYTE_LENGTH, "OotleWallet.signTransaction sealPublicKey");
    assertAuthorizerKeys(authorizers, "OotleWallet.signTransaction");
    return signer.signTransaction(unsignedTx, sealPublicKey, authorizers);
  }

  /**
   * The default signer's authorizer keys.
   *
   * @throws {DefaultSignerNotSetError} when no default signer is configured.
   * @throws {KeyProviderNotFoundError} when the default address has no registered provider.
   */
  public async getAuthorizerPublicKeys(): Promise<Uint8Array[]> {
    return collectAuthorizers([this.getSignerOrThrow()]);
  }

  /**
   * Returns the default signer's view-only secret for stealth scanning/spending.
   *
   * @throws {DefaultSignerNotSetError} when no default signer is configured.
   * @throws {KeyProviderNotFoundError} when the default address has no registered provider.
   * @throws {SignerError} when the default signer does not implement `getViewSecret`.
   * @throws {InvalidArgumentError} when the returned view secret is not 32 bytes.
   */
  public async getViewSecret(): Promise<Uint8Array> {
    const signer = this.getSignerOrThrow();
    if (typeof signer.getViewSecret !== "function") {
      throw new SignerError(`Default signer (${this.defaultSignerAddress}) does not expose a view secret.`);
    }
    const viewSecret = await signer.getViewSecret();
    return new Uint8Array(assertByteLength(viewSecret, KEY_BYTE_LENGTH, "OotleWallet.getViewSecret"));
  }

  /**
   * Produces a one-time spend-key signature for a stealth input using the default signer.
   *
   * @throws {DefaultSignerNotSetError} when no default signer is configured.
   * @throws {KeyProviderNotFoundError} when the default address has no registered provider.
   * @throws {SignerError} when the default signer does not implement `addStealthSignature`.
   * @throws {InvalidArgumentError} when `publicNonce`, `sealPublicKey`, `ctx.viewSecret`, or an authorizer key is not 32 bytes.
   */
  public async addStealthSignature(
    unsignedJson: string,
    publicNonce: Uint8Array,
    sealPublicKey: Uint8Array,
    ctx: { crypto: SignerStealthCrypto; viewSecret: Uint8Array; authorizers: Uint8Array[] },
  ): Promise<TransactionSignature> {
    const signer = this.getSignerOrThrow();
    if (typeof signer.addStealthSignature !== "function") {
      throw new SignerError(
        `Default signer (${this.defaultSignerAddress}) cannot produce one-time stealth signatures.`,
      );
    }
    assertByteLength(publicNonce, KEY_BYTE_LENGTH, "OotleWallet.addStealthSignature publicNonce");
    assertByteLength(sealPublicKey, KEY_BYTE_LENGTH, "OotleWallet.addStealthSignature sealPublicKey");
    assertByteLength(ctx.viewSecret, KEY_BYTE_LENGTH, "OotleWallet.addStealthSignature viewSecret");
    assertAuthorizerKeys(ctx.authorizers, "OotleWallet.addStealthSignature");
    return signer.addStealthSignature(unsignedJson, publicNonce, sealPublicKey, ctx);
  }

  /**
   * Generates `TransactionAuthorization` (signatures) for a specific registered signer.
   * Mirrors `OotleWallet::authorize_transaction` from ootle-rs.
   *
   * `authorizers` is the transaction's full authorizer set, this signer's keys among them.
   *
   * @throws {KeyProviderNotFoundError} when no provider is registered for `signerAddress`.
   * @throws {InvalidArgumentError} when `sealPublicKey` or any entry in `authorizers` is not 32 bytes.
   */
  public async authorizeTransaction(
    signerAddress: string,
    unsignedTx: UnsignedTransactionV1,
    sealPublicKey: Uint8Array,
    authorizers: Uint8Array[],
  ): Promise<TransactionAuthorization> {
    const provider = this.requireKeyProvider(signerAddress, "explicit");
    assertByteLength(sealPublicKey, KEY_BYTE_LENGTH, "OotleWallet.authorizeTransaction sealPublicKey");
    assertAuthorizerKeys(authorizers, "OotleWallet.authorizeTransaction");
    const signatures = await provider.signTransaction(unsignedTx, sealPublicKey, authorizers);
    return { signerAddress, signatures };
  }

  /**
   * Collects authorizations from all registered key providers.
   * Useful when a transaction requires multiple signers.
   *
   * `authorizers` defaults to the keys of every registered provider; pass the full set when the
   * transaction has authorizers outside this wallet.
   *
   * @throws {InvalidArgumentError} when `sealPublicKey` or any entry in `authorizers` is not 32 bytes.
   */
  public async authorizeTransactionAll(
    unsignedTx: UnsignedTransactionV1,
    sealPublicKey: Uint8Array,
    authorizers?: Uint8Array[],
  ): Promise<TransactionAuthorization[]> {
    assertByteLength(sealPublicKey, KEY_BYTE_LENGTH, "OotleWallet.authorizeTransactionAll sealPublicKey");
    if (authorizers !== undefined) {
      assertAuthorizerKeys(authorizers, "OotleWallet.authorizeTransactionAll");
    }
    const entries = [...this.keyProviders.entries()];
    if (entries.length === 0) {
      return [];
    }
    const set = authorizers ?? (await collectAuthorizers(entries.map(([, provider]) => provider)));
    return Promise.all(
      entries.map(async ([signerAddress, provider]) => ({
        signerAddress,
        signatures: await provider.signTransaction(unsignedTx, sealPublicKey, set),
      })),
    );
  }

  /**
   * Returns the key provider for a specific address, if registered.
   */
  public getKeyProvider(address: string): Signer | undefined {
    return this.keyProviders.get(address);
  }

  /**
   * Returns all registered signer addresses.
   */
  public getSignerAddresses(): string[] {
    return [...this.keyProviders.keys()];
  }

  private getSignerOrThrow(): Signer {
    if (this.defaultSignerAddress === null) {
      throw new DefaultSignerNotSetError("No default signer address set. Call setDefaultSigner() first.");
    }
    return this.requireKeyProvider(this.defaultSignerAddress, "default");
  }

  private requireKeyProvider(address: string, hint: "default" | "explicit"): Signer {
    const provider = this.keyProviders.get(address);
    if (provider === undefined) {
      throw new KeyProviderNotFoundError(
        hint === "default"
          ? `No key provider registered for default address: ${address}. ` +
              `Call wallet.registerKeyProvider(address, signer) for that address, ` +
              `or pick a different default with setDefaultSigner(otherAddress).`
          : `No key provider registered for address: ${address}. ` +
              `Call wallet.registerKeyProvider(${JSON.stringify(address)}, signer) before signing.`,
        { address },
      );
    }
    return provider;
  }
}
