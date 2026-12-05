//   Copyright 2024 The Tari Project
//   SPDX-License-Identifier: BSD-3-Clause

import { SubstateNotFoundError } from "@tari-project/ootle";

const MAX_CAUSE_DEPTH = 16;

/**
 * Error messages mentioning `"not found"` that originate from RPC method dispatch, HTTP routing,
 * or DNS/host resolution rather than a missing on-chain substate.
 */
const NON_SUBSTATE_NOT_FOUND =
  /(?:^|\b)-32601\b|\b(?:method|route|endpoint|host|server|dns|command|binary|module)\s+not\s+found\b/i;

function extractHttpStatus(node: Record<string, unknown>): number | undefined {
  const direct = node.status;
  if (typeof direct === "number" && Number.isInteger(direct) && direct >= 100 && direct <= 599) {
    return direct;
  }
  const response = node.response;
  if (typeof response === "object" && response !== null && "status" in response) {
    const respStatus = (response as { status?: unknown }).status;
    if (typeof respStatus === "number" && Number.isInteger(respStatus) && respStatus >= 100 && respStatus <= 599) {
      return respStatus;
    }
  }
  return undefined;
}

function extractMessage(err: unknown): string {
  if (typeof err === "string") return err;
  if (err instanceof Error) return err.message;
  if (typeof err === "object" && err !== null) {
    if ("message" in err && typeof (err as { message?: unknown }).message === "string") {
      return (err as { message: string }).message;
    }
    try {
      const str = String(err);
      return str === "[object Object]" ? "" : str;
    } catch {
      return "";
    }
  }
  return String(err);
}

/**
 * Whether an indexer error means "the substate does not exist".
 *
 * Structured HTTP status codes (`status` or `response.status`, inspected across the `cause`
 * chain) and JSON-RPC method-not-found (`code === -32601`) are authoritative, so a 500 or
 * misconfigured RPC endpoint whose message mentions `"not found"` is never mistaken for a
 * missing substate. Errors without a structured status fall back to message inspection while
 * excluding RPC/routing/DNS `"not found"` failures.
 */
export function isNotFoundError(err: unknown): boolean {
  const seen = new Set<object>();
  const messages: string[] = [];
  let cur: unknown = err;

  for (let depth = 0; depth < MAX_CAUSE_DEPTH && cur !== undefined && cur !== null; depth++) {
    if (cur instanceof SubstateNotFoundError) {
      return true;
    }
    if (typeof cur === "object") {
      if (seen.has(cur)) break;
      seen.add(cur);
      const record = cur as Record<string, unknown>;
      if (record.code === -32601) {
        return false;
      }
      const status = extractHttpStatus(record);
      if (status !== undefined) {
        return status === 404;
      }
      const msg = extractMessage(cur);
      if (msg) messages.push(msg);
      cur = "cause" in record ? record.cause : undefined;
    } else {
      const msg = extractMessage(cur);
      if (msg) messages.push(msg);
      break;
    }
  }

  for (const message of messages) {
    if (NON_SUBSTATE_NOT_FOUND.test(message)) {
      return false;
    }
    if (/not found/i.test(message)) {
      return true;
    }
  }
  return false;
}
