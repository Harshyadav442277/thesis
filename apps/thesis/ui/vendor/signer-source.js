// Signing for a browser-held spending wallet: new key, address, EIP-191 personal_sign, and recovery for tests.
// Bundled with `bun build` from @noble/curves 1.9.1 and @noble/hashes 1.8.0 (MIT).
import { secp256k1 } from "@noble/curves/secp256k1";
import { keccak_256 } from "@noble/hashes/sha3";
import { bytesToHex, hexToBytes, utf8ToBytes } from "@noble/hashes/utils";

const strip = (hex) => hex.replace(/^0x/, "");
const prefixed = (message) => {
  const body = utf8ToBytes(message);
  const head = utf8ToBytes(`\x19Ethereum Signed Message:\n${body.length}`);
  const joined = new Uint8Array(head.length + body.length);
  joined.set(head);
  joined.set(body, head.length);
  return keccak_256(joined);
};
const addressFromPublic = (uncompressed) => `0x${bytesToHex(keccak_256(uncompressed.slice(1)).slice(-20))}`;

/** A new random private key as 0x-prefixed hex. */
export function newPrivateKey() {
  for (;;) {
    const bytes = crypto.getRandomValues(new Uint8Array(32));
    if (secp256k1.utils.isValidPrivateKey(bytes)) return `0x${bytesToHex(bytes)}`;
  }
}

/** Lowercase 0x address of a private key. */
export function addressOf(privateKey) {
  return addressFromPublic(secp256k1.getPublicKey(hexToBytes(strip(privateKey)), false));
}

/** Same bytes a wallet's personal_sign produces: r, s, then v of 27 or 28. */
export function signMessage(privateKey, message) {
  const signature = secp256k1.sign(prefixed(message), hexToBytes(strip(privateKey)));
  return `0x${signature.toCompactHex()}${(signature.recovery + 27).toString(16)}`;
}

/** The lowercase address that signed `message`, for tests. */
export function recoverAddress(message, signature) {
  const raw = hexToBytes(strip(signature));
  const recovery = raw[64] - 27;
  const point = secp256k1.Signature.fromCompact(raw.slice(0, 64)).addRecoveryBit(recovery).recoverPublicKey(prefixed(message));
  return addressFromPublic(point.toRawBytes(false));
}
