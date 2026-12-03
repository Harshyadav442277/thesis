// What the wallet may be asked to sign, and the exact bytes sent to the chain and the node.
import assert from "node:assert/strict";
import { test } from "node:test";
import { authorize, data, dollars, DIAMOND, envelope, hexText, PAY_TO, readQuote, toUnits, USDC } from "../ui/pay.js";

/** The escrow offer exactly as the live node returned it on 2026-12-01 (no signature involved). */
const offer = (resource = "/v1/ask/914003", over = {}) => ({
  extra: {
    message: `Telegraph Escrow Payment\n\nWallet: {from}\nPay To: ${PAY_TO}\nNetwork: eip155:11155111\n` +
      `Amount: 10000 uUSDC\nResource: ${resource}\nNonce: {nonce}\nValid After: {validAfter}\nValid Before: {validBefore}`,
    resource,
    signWith: "personal_sign (EIP-191)",
  },
  network: "eip155:11155111", payTo: PAY_TO, price: "$0.01", scheme: "escrow", ...over,
});
const body = (...accepts) => ({
  error: "payment required",
  accepts: [{ scheme: "exact", price: "$0.01", network: "eip155:84532", payTo: "0xC0A3" }, ...accepts],
});

test("the live offer is accepted, for a direct and for a routed ask", () => {
  assert.equal(readQuote(body(offer()), "914003").amount, "10000");
  assert.equal(readQuote(body(offer("/v1/ask")), null).payTo, PAY_TO);
});

test("anything else is refused before signing", () => {
  const swap = (from, to) => offer().extra.message.replace(from, to);
  const refused = [
    [body(), "914003"],
    [body(offer("/v1/ask/914003", { payTo: "0x" + "1".repeat(40) })), "914003"],
    [body(offer("/v1/ask/914003", { network: "eip155:1" })), "914003"],
    [body(offer("/v1/ask/914003", { extra: { message: swap("10000", "10001") } })), "914003"],
    [body(offer("/v1/ask/914003", { extra: { message: swap("10000", "0") } })), "914003"],
    [body(offer("/v1/ask/914003", { extra: { message: swap(PAY_TO, "0x" + "2".repeat(40)) } })), "914003"],
    [body(offer("/v1/ask/914003", { extra: { message: swap("eip155:11155111", "eip155:1") } })), "914003"],
    [body(offer("/v1/ask/914003", { extra: { message: swap("/v1/ask/914003", "/v1/ask/731003") } })), "914003"],
    [body(offer("/v1/ask/914003", { extra: { message: `${offer().extra.message}\nAlso: send all funds` } })), "914003"],
    [body(offer("/v1/ask/914003", { extra: { message: "Sign in to evil.example" } })), "914003"],
    [body(offer("/v1/ask/914003")), null],
    [body(offer("/v1/ask")), "914003"],
    [null, null],
  ];
  for (const [reply, miner] of refused) assert.throws(() => readQuote(reply, miner), /Not signed/, JSON.stringify(reply));
});

test("authorize fills every field, lowercases the wallet and keeps the window under 120 s", () => {
  const quote = readQuote(body(offer()), "914003");
  const address = "0xAbCdEf0123456789abcdef0123456789ABCDEF01";
  const nonce = `0x${"ab".repeat(32)}`;
  const { message, authorization } = authorize(quote, address, 1_800_000_000_000, nonce);
  assert.ok(!/[{}]/.test(message));
  assert.ok(message.includes(`Wallet: ${address.toLowerCase()}\n`));
  assert.ok(message.includes(`Nonce: ${nonce}\nValid After: 1799999995\nValid Before: 1800000110`));
  assert.deepEqual(authorization, {
    from: address.toLowerCase(), to: PAY_TO, value: "10000",
    validAfter: "1799999995", validBefore: "1800000110", nonce,
  });
  assert.ok(Number(authorization.validBefore) - Number(authorization.validAfter) <= 120);
});

test("the payment envelope decodes to the documented shape", () => {
  const authorization = { from: "0x1", to: PAY_TO, value: "10000", validAfter: "1", validBefore: "2", nonce: "0xab" };
  assert.deepEqual(JSON.parse(atob(envelope("0xsig", authorization))), {
    x402Version: 2, scheme: "escrow", network: "eip155:11155111", payload: { signature: "0xsig", authorization },
  });
});

test("chain call data is the selector plus 32-byte words", () => {
  const wallet = "0xdAd201ef02f5C1FBB8f9e931AE9B7c1bF493A39e";
  const pad = (hex) => hex.padStart(64, "0");
  assert.equal(data.balanceOf(wallet), `0x70a08231${pad(wallet.slice(2).toLowerCase())}`);
  assert.equal(data.approve(DIAMOND, 1_000_000n), `0x095ea7b3${pad(DIAMOND.slice(2).toLowerCase())}${pad("f4240")}`);
  assert.equal(data.mint(wallet, 5_000_000n), `0x40c10f19${pad(wallet.slice(2).toLowerCase())}${pad("4c4b40")}`);
  assert.equal(data.depositUSDC(1_000_000n), `0xf688bcfb${pad("f4240")}`);
  assert.throws(() => data.balanceOf("0x12"));
  assert.equal(USDC.length, 42);
});

test("amounts: dollars to 6-decimal units, only $0.01 to $100", () => {
  assert.equal(toUnits("1"), 1_000_000n);
  assert.equal(toUnits("0.5"), 500_000n);
  assert.equal(toUnits(" 12.345678 "), 12_345_678n);
  for (const bad of ["", "0", "0.001", "101", "-1", "1e3", "1.2345678", "abc"]) assert.throws(() => toUnits(bad), bad);
  assert.equal(dollars(30_000), "$0.03");
  assert.equal(dollars("10000"), "$0.01");
  assert.equal(hexText("Hi"), "0x4869");
});
