//   Copyright 2026 The Tari Project
//   SPDX-License-Identifier: BSD-3-Clause

import type { IndexerGetSubstateResponse, SubstateValue } from "@tari-project/ootle-ts-bindings";
import { InvalidArgumentError } from "../errors";
import { decodeSubstateValue } from "./decode";

/**
 * The decoded value of a fetched substate, or `null` if the indexer answered that the
 * requested version is down (only possible for a request with `include_proof`
 * that names the version).
 *
 * The indexer serves the value CBOR-encoded (`state.up.substate` is base64); this decodes it.
 *
 * @throws {InvalidArgumentError} if `response.state` is missing, malformed, or ambiguous.
 * @throws {CryptoBridgeError} if the served value is not a valid `SubstateValue` encoding.
 */
export function upSubstateValue(response: IndexerGetSubstateResponse): SubstateValue | null {
  if (
    typeof response !== "object" ||
    response === null ||
    typeof response.state !== "object" ||
    response.state === null
  ) {
    throw new InvalidArgumentError("upSubstateValue: expected an IndexerGetSubstateResponse with a state object");
  }
  const state = response.state as Record<string, unknown>;
  const hasUp = Object.hasOwn(state, "up") && state.up !== undefined;
  const hasDown = Object.hasOwn(state, "down") && state.down !== undefined;
  if (hasUp === hasDown) {
    throw new InvalidArgumentError("upSubstateValue: response.state must carry exactly one of 'up' or 'down'");
  }
  if (hasDown) {
    if (typeof state.down !== "object" || state.down === null) {
      throw new InvalidArgumentError("upSubstateValue: response.state.down must be an object");
    }
    return null;
  }
  const up = state.up;
  if (typeof up !== "object" || up === null || typeof (up as { substate?: unknown }).substate !== "string") {
    throw new InvalidArgumentError("upSubstateValue: response.state.up.substate must be a base64 CBOR string");
  }
  return decodeSubstateValue((up as { substate: string }).substate);
}
