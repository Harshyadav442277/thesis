// The visitor's wallet: the top-right button, its menu and the sidebar row. It is read when a button is pressed,
// never at load. Nothing here sees a key.
import { $, ADDRESS, ETHERSCAN, el, link, short } from "/views.js";
import { CHAIN_ID, data, dollars, DIAMOND, toUnits, USDC } from "/pay.js";
import { injectedSigner } from "/signers.js";

export const account = { address: null, chainOk: false, wallet: null, escrow: null };
const listeners = [];
export const onAccount = (callback) => listeners.push(callback);
const changed = () => listeners.forEach((callback) => callback());
const provider = () => window.ethereum ?? null;
let busy = false;
let listening = false;

const DEFAULT_NOTE = "Gas for deposits needs Sepolia ETH.";
const warn = (message) => {
  $("wallet-problem").textContent = message;
  $("wallet-problem").hidden = !message;
};
const say = (message) => ($("wallet-note").textContent = message);
const plain = (err) =>
  err?.code === 4001 ? "You declined in your wallet." : String(err?.message ?? err).slice(0, 200);

/** The connected wallet as a signer: personal_sign over the exact bytes of the message, as hex. */
export const walletSigner = () => injectedSigner(provider, account.address);

async function read() {
  const eth = provider();
  const hex = await eth.request({
    method: "eth_call", params: [{ to: USDC, data: data.balanceOf(account.address) }, "latest"],
  });
  account.wallet = BigInt(hex);
  const reply = await fetch(`/api/ledger?address=${account.address}`).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  account.escrow = reply && /^\d+$/.test(reply.available ?? "") ? BigInt(reply.available) : null;
}

const show = (units) => (units === null ? "unavailable" : `${dollars(units)} test USDC`);

function render() {
  const there = Boolean(account.address);
  const ready = there && account.chainOk;
  // Wrong network: the lime button switches it. Connected on Sepolia: the address chip and its menu.
  $("connect").hidden = ready;
  $("connect").textContent = there ? "Switch to Sepolia" : "Connect wallet";
  $("wallet-chip").hidden = !ready;
  $("wallet-chip").toggleAttribute("data-busy", busy);
  $("chip-text").textContent = ready ? (busy ? `${short(account.address)}, working` : short(account.address)) : "";
  if (!ready) closeMenu(false);
  $("menu-addr").replaceChildren(ready ? link(short(account.address), `${ETHERSCAN}/address/${account.address}`, account.address) : "");
  $("bal-wallet").textContent = show(account.wallet);
  $("bal-escrow").textContent = show(account.escrow);
  $("get-usdc").hidden = !ready;
  $("add-funds").disabled = busy;
  $("get-usdc").disabled = busy;
  $("side-wallet-name").textContent = there ? short(account.address) : "Guest";
  $("side-wallet-sub").textContent = !there ? "Connect wallet" : ready ? show(account.wallet) : "Switch to Sepolia";
}

function openMenu() {
  $("wallet-menu").hidden = false;
  $("wallet-chip").setAttribute("aria-expanded", "true");
}

function closeMenu(refocus = true) {
  if ($("wallet-menu").hidden) return;
  $("wallet-menu").hidden = true;
  $("wallet-chip").setAttribute("aria-expanded", "false");
  if (refocus) $("wallet-chip").focus();
}

/** The sidebar row: connect when there is no wallet, otherwise open the wallet menu. */
export function walletRow() {
  if (!account.address || !account.chainOk) return connect();
  openMenu();
  $("amount").focus();
}

/** This page stops using the wallet. The wallet itself stays permitted in the browser extension. */
function disconnect() {
  account.address = null;
  account.chainOk = false;
  account.wallet = account.escrow = null;
  say(DEFAULT_NOTE);
  closeMenu(false);
  render();
  changed();
}

async function sync() {
  const eth = provider();
  const chain = await eth.request({ method: "eth_chainId" });
  account.chainOk = chain === CHAIN_ID;
  if (account.chainOk && account.address) await read().catch(() => {});
  render();
  changed();
}

async function connect() {
  const eth = provider();
  if (!eth) return warn("No wallet found in this browser. Install a wallet such as MetaMask, then reload.");
  try {
    const [first] = await eth.request({ method: "eth_requestAccounts" });
    if (!ADDRESS.test(first ?? "")) throw new Error("the wallet gave no address");
    account.address = first.toLowerCase();
    if ((await eth.request({ method: "eth_chainId" })) !== CHAIN_ID) {
      await eth.request({ method: "wallet_switchEthereumChain", params: [{ chainId: CHAIN_ID }] });
    }
    if (!listening) {
      listening = true;
      eth.on?.("accountsChanged", (list) => {
        if (!account.address) return; // Disconnected on this page: stay disconnected until Connect is pressed.
        account.address = ADDRESS.test(list?.[0] ?? "") ? list[0].toLowerCase() : null;
        account.wallet = account.escrow = null;
        sync();
      });
      eth.on?.("chainChanged", () => sync());
    }
    say(DEFAULT_NOTE);
    warn("");
  } catch (err) {
    warn(plain(err));
  }
  await sync().catch((err) => warn(plain(err)));
}

/** Sends one transaction from the connected wallet and waits for it to be mined. `show` receives what to tell the visitor. */
export async function transact(to, input, show = (nodes) => $("wallet-note").replaceChildren(...nodes)) {
  const eth = provider();
  const hash = await eth.request({ method: "eth_sendTransaction", params: [{ from: account.address, to, data: input }] });
  show([el("span", { text: "Waiting for the network: " }), link(short(hash), `${ETHERSCAN}/tx/${hash}`, hash)]);
  for (let i = 0; i < 90; i += 1) {
    const receipt = await eth.request({ method: "eth_getTransactionReceipt", params: [hash] });
    if (receipt) {
      if (receipt.status !== "0x1") throw new Error("the transaction failed");
      return hash;
    }
    await new Promise((resolve) => setTimeout(resolve, 2000));
  }
  throw new Error("the transaction is still pending: check the link, then refresh");
}

async function addFunds() {
  if (busy) return;
  busy = true;
  render();
  try {
    const units = toUnits($("amount").value);
    if (account.wallet !== null && account.wallet < units) throw new Error("Not enough test USDC in your wallet: press Get test USDC first.");
    say(`Approve exactly ${dollars(units)} test USDC in your wallet (1 of 2).`);
    await transact(USDC, data.approve(DIAMOND, units));
    say(`Now confirm the deposit of ${dollars(units)} test USDC (2 of 2).`);
    const hash = await transact(DIAMOND, data.depositUSDC(units));
    await read();
    $("wallet-note").replaceChildren(el("span", { text: "Deposited. " }), link("Deposit transaction", `${ETHERSCAN}/tx/${hash}`, hash));
  } catch (err) {
    say(plain(err));
  }
  busy = false;
  render();
  changed();
}

async function getTestUsdc() {
  if (busy) return;
  busy = true;
  render();
  try {
    say("Confirm in your wallet: 5 test USDC for this address.");
    const hash = await transact(USDC, data.mint(account.address, 5_000_000n));
    await read();
    $("wallet-note").replaceChildren(el("span", { text: "You have 5 more test USDC. " }), link("Transaction", `${ETHERSCAN}/tx/${hash}`, hash));
  } catch (err) {
    say(plain(err));
  }
  busy = false;
  render();
  changed();
}

/** Re-reads the balances, for example after a run. */
export async function refreshBalances() {
  if (account.address && account.chainOk) await read().catch(() => {});
  render();
}

export function initWallet() {
  $("connect").addEventListener("click", connect);
  $("side-wallet").addEventListener("click", walletRow);
  $("disconnect").addEventListener("click", disconnect);
  $("wallet-chip").addEventListener("click", () => ($("wallet-menu").hidden ? openMenu() : closeMenu()));
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !$("wallet-menu").hidden) closeMenu();
  });
  document.addEventListener("click", (event) => {
    if (!$("wallet-menu").hidden && !event.target.closest(".wallet") && !event.target.closest("#side-wallet")) closeMenu(false);
  });
  $("add-funds").addEventListener("click", addFunds);
  $("get-usdc").addEventListener("click", getTestUsdc);
  render();
}
