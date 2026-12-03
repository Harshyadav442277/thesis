// What may be signed, how a payment is wrapped, and the chain call data. Pure: no DOM, no network.

export const PAY_TO = "0x72a70e949362670bf8bcead24efc5b8f950aa08b";
export const NETWORK = "eip155:11155111";
export const CHAIN_ID = "0xaa36a7";
export const USDC = "0xcc194e1a843B658526D0D5C431f670028582Ae17";
export const DIAMOND = "0x72a70e949362670Bf8bceAd24eFC5b8f950aa08b";
export const MAX_UUSDC = 10_000;
export const SESSION_CAP_UUSDC = 600_000;

// The whole message must have this shape: nothing else is ever put in front of the wallet.
const MESSAGE = new RegExp(
  "^Telegraph Escrow Payment\\n\\nWallet: \\{from\\}\\nPay To: (0x[0-9a-fA-F]{40})\\nNetwork: eip155:11155111" +
  "\\nAmount: ([1-9]\\d{0,8}) uUSDC\\nResource: (/v1/ask(?:/\\d+)?)\\nNonce: \\{nonce\\}" +
  "\\nValid After: \\{validAfter\\}\\nValid Before: \\{validBefore\\}$",
);

function need(ok, message) {
  if (!ok) throw new Error(message);
}

/** The escrow offer inside a 402 body, or a refusal to sign it. `minerId` is null for a routed ask. */
export function readQuote(body, minerId) {
  const offer = body?.accepts?.find((a) => a?.scheme === "escrow" && a.network === NETWORK);
  need(offer, "Not signed: the node offered no escrow payment on Ethereum Sepolia.");
  need(String(offer.payTo).toLowerCase() === PAY_TO, "Not signed: unexpected pay-to address.");
  const template = offer.extra?.message;
  const found = typeof template === "string" ? MESSAGE.exec(template) : null;
  need(found, "Not signed: unexpected message from the node.");
  const [, to, amount, resource] = found;
  need(to.toLowerCase() === PAY_TO, "Not signed: the message pays another address.");
  need(Number(amount) <= MAX_UUSDC, "Not signed: the price is above $0.01.");
  need(resource === (minerId ? `/v1/ask/${minerId}` : "/v1/ask"), "Not signed: the message is for another request.");
  return { template, amount, payTo: offer.payTo };
}

export const randomNonce = () =>
  `0x${[...crypto.getRandomValues(new Uint8Array(32))].map((b) => b.toString(16).padStart(2, "0")).join("")}`;

/** The text to sign and the authorization that goes with it. The window is under the node's 120 s. */
export function authorize(quote, address, nowMs, nonce) {
  const from = address.toLowerCase();
  const validAfter = String(Math.floor(nowMs / 1000) - 5);
  const validBefore = String(Number(validAfter) + 115);
  const message = quote.template
    .replace("{from}", from)
    .replace("{nonce}", nonce)
    .replace("{validAfter}", validAfter)
    .replace("{validBefore}", validBefore);
  return { message, authorization: { from, to: quote.payTo, value: quote.amount, validAfter, validBefore, nonce } };
}

export const envelope = (signature, authorization) =>
  btoa(JSON.stringify({ x402Version: 2, scheme: "escrow", network: NETWORK, payload: { signature, authorization } }));

/** personal_sign takes the message as hex bytes. */
export const hexText = (text) =>
  `0x${[...new TextEncoder().encode(text)].map((b) => b.toString(16).padStart(2, "0")).join("")}`;

const word = (value) => BigInt(value).toString(16).padStart(64, "0");
function addressWord(address) {
  need(/^0x[0-9a-fA-F]{40}$/.test(address), "not an address");
  return address.slice(2).toLowerCase().padStart(64, "0");
}

export const data = {
  balanceOf: (owner) => `0x70a08231${addressWord(owner)}`,
  approve: (spender, units) => `0x095ea7b3${addressWord(spender)}${word(units)}`,
  mint: (to, units) => `0x40c10f19${addressWord(to)}${word(units)}`,
  depositUSDC: (units) => `0xf688bcfb${word(units)}`,
  /** depositUSDCFor(address beneficiary, uint256 amount): the beneficiary's escrow is credited. */
  depositUSDCFor: (beneficiary, units) => `0x68ce4e62${addressWord(beneficiary)}${word(units)}`,
};

/** "1.5" to 1500000n. Between $0.01 and $100. */
export function toUnits(text) {
  const found = /^(\d{1,3})(?:\.(\d{1,6}))?$/.exec(String(text).trim());
  need(found, "Enter an amount such as 1 or 0.50.");
  const units = BigInt(found[1]) * 1_000_000n + BigInt((found[2] ?? "").padEnd(6, "0"));
  need(units >= 10_000n && units <= 100_000_000n, "Enter between $0.01 and $100.");
  return units;
}

/** What a spending wallet may be funded with in one go: $0.01 to $5. */
export function toFundingUnits(text) {
  const units = toUnits(text);
  need(units <= 5_000_000n, "Fund at most $5 at a time.");
  return units;
}

/** Micro-USDC, as a number, bigint or digit string, to "$0.03". */
export function dollars(units) {
  const value = Number(units) / 1e6;
  return Number.isFinite(value) ? `$${value.toFixed(6).replace(/0{1,4}$/, "")}` : "unknown";
}
