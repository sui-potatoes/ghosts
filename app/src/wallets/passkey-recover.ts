// Copyright (c) Sui Potatoes
// SPDX-License-Identifier: MIT

/**
 * Finding the public key of a passkey made earlier on this origin, when this
 * browser has nothing stored (another browser, cleared storage). Free of
 * wallet and browser imports so tests can drive it with a fake provider.
 *
 * An assertion carries no public key, and the user handle is random, so the key
 * comes from the signature: each signature recovers up to four candidate P-256
 * keys and two signatures share exactly one. The first request has no
 * `allowCredentials`, so the browser lists every passkey for this RP and the
 * player picks one; the second names the credential just picked, so the player
 * only confirms and cannot pick a different one.
 */

import {
    findCommonPublicKey,
    PasskeyKeypair,
    type PasskeyProvider,
} from "@mysten/sui/keypairs/passkey";

const FIRST = new TextEncoder().encode("ghosts passkey recovery #1");
const SECOND = new TextEncoder().encode("ghosts passkey recovery #2");

export type RecoveredPasskey = {
    /** Compressed P-256 public key, 33 bytes. */
    publicKey: Uint8Array;
    /** The credential the player picked; later signatures ask for it alone. */
    credentialId: Uint8Array;
};

function sameBytes(a: Uint8Array, b: Uint8Array) {
    return a.length === b.length && a.every((v, i) => v === b[i]);
}

/** Two assertions, the first through the passkey picker; see the module note. */
export async function recoverPasskeyKey(provider: PasskeyProvider): Promise<RecoveredPasskey> {
    let picked: Uint8Array | undefined;
    const pinned: PasskeyProvider = {
        create: () => provider.create(),
        get: async (challenge, credentialId) => {
            const credential = await provider.get(challenge, credentialId ?? picked);
            const id = new Uint8Array(credential.rawId);
            if (picked && !sameBytes(picked, id)) throw new Error(MISMATCH);
            picked ??= id;
            return credential;
        },
    };
    const first = await PasskeyKeypair.signAndRecover(pinned, FIRST);
    const second = await PasskeyKeypair.signAndRecover(pinned, SECOND);
    let publicKey;
    try {
        publicKey = findCommonPublicKey(first, second);
    } catch {
        throw new Error(MISMATCH);
    }
    return { publicKey: publicKey.toRawBytes(), credentialId: picked! };
}

const MISMATCH = "Could not read that passkey. Try again";
