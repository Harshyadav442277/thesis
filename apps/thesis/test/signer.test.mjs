import assert from "node:assert/strict";
import { test } from "node:test";
import { addressOf, newPrivateKey, recoverAddress, signMessage } from "../ui/vendor/signer.js";

// A widely published vector (web3.js documentation): this private key and this address.
const KNOWN_KEY = "0x4c0883a69102937d6231471b5dbb6204fe5129617082792ae468d01a3f362318";
const KNOWN_ADDRESS = "0x2c7536e3605d9c16a7a3d7b1898e529396a65c23";

test("a known private key gives its known address", () => {
  assert.equal(addressOf(KNOWN_KEY), KNOWN_ADDRESS);
  assert.equal(addressOf(KNOWN_KEY.slice(2)), KNOWN_ADDRESS);
});

test("a signed message recovers to the signing address", () => {
  const message = "Telegraph Escrow Payment\n\nWallet: 0xabc\nNonce: n1\nValid After: 1\nValid Before: 2";
  for (let i = 0; i < 5; i += 1) {
    const key = newPrivateKey();
    const signature = signMessage(key, message);
    assert.match(signature, /^0x[0-9a-f]{130}$/);
    assert.ok(["1b", "1c"].includes(signature.slice(-2)));
    assert.equal(recoverAddress(message, signature), addressOf(key));
    assert.notEqual(recoverAddress(`${message}!`, signature), addressOf(key));
  }
});

test("new private keys are distinct 32-byte values", () => {
  const keys = new Set(Array.from({ length: 20 }, newPrivateKey));
  assert.equal(keys.size, 20);
  for (const key of keys) assert.match(key, /^0x[0-9a-f]{64}$/);
});
