// Copyright (c) Sui Potatoes
// SPDX-License-Identifier: MIT

import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, sign, type KeyObject } from "node:crypto";
import { test } from "node:test";

import {
    PasskeyKeypair,
    PasskeyPublicKey,
    type PasskeyProvider,
} from "@mysten/sui/keypairs/passkey";

import { recoverPasskeyKey } from "../src/wallets/passkey-recover.ts";

/** A P-256 credential like an authenticator holds: id, private key, compressed public key. */
function credential(n: number) {
    const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
    const jwk = publicKey.export({ format: "jwk" });
    const x = Buffer.from(jwk.x!, "base64url");
    const y = Buffer.from(jwk.y!, "base64url");
    const compressed = new Uint8Array([y[y.length - 1] & 1 ? 3 : 2, ...x]);
    return { id: new Uint8Array([n, n, n, n]), privateKey, compressed };
}

type Credential = ReturnType<typeof credential>;

function assertion(cred: Credential, challenge: Uint8Array) {
    const authenticatorData = new Uint8Array(37).fill(7);
    const clientDataJSON = new TextEncoder().encode(
        JSON.stringify({
            type: "webauthn.get",
            challenge: Buffer.from(challenge).toString("base64url"),
            origin: "https://ghosts.test",
        }),
    );
    const message = Buffer.concat([
        authenticatorData,
        createHash("sha256").update(clientDataJSON).digest(),
    ]);
    const signature = sign("sha256", message, {
        key: cred.privateKey as KeyObject,
        dsaEncoding: "der",
    });
    return {
        rawId: cred.id.slice().buffer,
        response: {
            authenticatorData: authenticatorData.buffer,
            clientDataJSON: clientDataJSON.buffer,
            signature: new Uint8Array(signature).buffer,
            userHandle: new Uint8Array(10).buffer,
        },
    } as unknown as AuthenticationCredential;
}

/**
 * A browser with several passkeys for the RP: a request without a credential id
 * shows the picker and the player takes `picks` in order; a request naming one
 * goes to that one alone.
 */
function browser(creds: Credential[], picks: number[]) {
    const calls: (Uint8Array | undefined)[] = [];
    const provider: PasskeyProvider = {
        create: () => Promise.reject(new Error("not used")),
        get: async (challenge, credentialId) => {
            calls.push(credentialId);
            const cred = credentialId
                ? creds.find((c) => Buffer.from(c.id).equals(Buffer.from(credentialId)))
                : creds[picks.shift()!];
            if (!cred) throw new DOMException("No passkey", "NotAllowedError");
            return assertion(cred, challenge);
        },
    };
    return { provider, calls };
}

test("passkey recovery: the picked passkey's key, the second prompt pinned to it", async () => {
    const creds = [1, 2, 3, 4, 5].map(credential);
    const { provider, calls } = browser(creds, [3]);
    const recovered = await recoverPasskeyKey(provider);
    assert.deepEqual(recovered.publicKey, creds[3].compressed);
    assert.deepEqual(recovered.credentialId, creds[3].id);
    // The first request lists every passkey; the second names the picked one.
    assert.equal(calls.length, 2);
    assert.equal(calls[0], undefined);
    assert.deepEqual(calls[1], creds[3].id);
    // The keypair built from it signs as the same address the passkey had.
    const keypair = new PasskeyKeypair(recovered.publicKey, provider, recovered.credentialId);
    assert.equal(keypair.toSuiAddress(), new PasskeyPublicKey(creds[3].compressed).toSuiAddress());
});

test("passkey recovery: a cancelled picker surfaces NotAllowedError and asks nothing more", async () => {
    const { provider, calls } = browser([credential(1)], []);
    await assert.rejects(recoverPasskeyKey(provider), (e: unknown) => {
        assert.ok(e instanceof DOMException);
        assert.equal(e.name, "NotAllowedError");
        return true;
    });
    assert.equal(calls.length, 1);
});

test("passkey recovery: a different credential on the second prompt is refused", async () => {
    const creds = [credential(1), credential(2)];
    const provider: PasskeyProvider = {
        create: () => Promise.reject(new Error("not used")),
        get: async (challenge, credentialId) => assertion(creds[credentialId ? 1 : 0], challenge),
    };
    await assert.rejects(recoverPasskeyKey(provider), /Could not read that passkey/);
});
