import { auditCard } from "/audit-card.js";
// Shared building blocks of the screen. Server and miner text is only ever set as text, never as markup.

export const $ = (id) => document.getElementById(id);
export const ADDRESS = /^0x[0-9a-fA-F]{40}$/;
export const HASH = /^0x[0-9a-fA-F]{64}$/;
export const ETHERSCAN = "https://sepolia.etherscan.io";
export const SIGNAL_URL = "https://devnode.telegraphprotocol.com/engine/v1/signal/";
const ASKED = {
  STOCK_PRICE_US_EQUITY: "Stock price",
  REGULATORY_FILING_MONITOR_GENERAL: "SEC filings",
  FINANCIAL_DATA_GENERAL: "Market value",
};

export function el(tag, { text, cls, ...attrs } = {}, children = []) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (cls) node.className = cls;
  for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, value);
  node.append(...children);
  return node;
}
export const link = (text, href, title) =>
  el("a", { text, href, target: "_blank", rel: "noopener noreferrer", ...(title ? { title } : {}) });

// The app is silent. `play` stays so its callers need no change.
export function play() {}
export function open(dialog) {
  if (dialog.open) return;
  dialog.showModal();
  play("popup");
}

export const money = (amount) => `$${Number(amount).toFixed(6).replace(/0{1,4}$/, "")}`;
export const cost = (record) => (record.costUsd === null ? "not reported" : money(record.costUsd));
export const when = (iso) =>
  Number.isFinite(Date.parse(iso))
    ? new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })
    : "time not recorded";
export const asked = (record) => ASKED[record.intent] ?? record.intent ?? "not recorded";
export const miner = (record) => `${record.minerName ?? "name not reported"} #${record.minerId ?? "unknown"}`;
export const short = (hash) => (hash.length > 14 ? `${hash.slice(0, 8)}…${hash.slice(-4)}` : hash);

export const marks = (record) => [
  ...(record.role === "verify" ? [el("span", { cls: "tag", text: "Second opinion" })] : []),
  ...(record.auto ? [el("span", { cls: "tag", text: "Auto" })] : []),
  ...(record.relatedParty ? [el("span", { cls: "tag", text: "Related party" })] : []),
  ...(record.status === "unconfirmed" ? [el("span", { cls: "tag broken", text: "Not confirmed" })] : []),
];
export const signalLink = (record) =>
  HASH.test(record.signalHash ?? "") ? link("Signal record", SIGNAL_URL + record.signalHash) : null;

/** Filing addresses come from a miner: only an SEC address becomes a link. */
function filing(url, index, label = `SEC filing ${index + 1}`) {
  try {
    const parsed = new URL(url);
    if (parsed.protocol === "https:" && parsed.hostname === "www.sec.gov") {
      return link(label, parsed.href, parsed.href);
    }
  } catch {
    // Not an address.
  }
  return el("span", { text: url });
}

function bigValue(observed) {
  if (!observed || observed.value === null) return el("p", { cls: "value", text: "No value" });
  const { value, unit } = observed;
  const of = (text, small) => el("p", { cls: "value", text: `${text} ` }, [el("small", { text: small })]);
  if (unit === "price_usd") return of(`$${value.toLocaleString("en-US", { maximumFractionDigits: 4 })}`, "price");
  if (unit === "market_cap_usd") return of(`$${(value / 1e12).toFixed(3)}T`, "market value");
  return of(String(value), value === 1 ? (unit ?? "").replace(/s$/, "") : unit ?? "");
}

/** A result card. `was` is the status of the last run when it differs. */
export function statusCard(a) {
  if (a.audit) return auditCard(a);
  const status = a.status ?? "unknown";
  // Filing addresses are listed as links, so they are cut from the sentence.
  const detail = a.reason?.replace(/\s*https?:\/\/[^\s;]+/g, "") || "No reason is stored for this result.";
  const second = a.verification && a.verification !== "n/a" ? ` · second opinion: ${a.verification}` : "";
  const head = [el("span", { cls: `tag ${status}`, text: status.toUpperCase() })];
  if (a.was) head.push(el("span", { cls: "was", text: `was ${a.was.toUpperCase()}` }));
  return el("article", { cls: "card" }, [
    el("div", { cls: "card-head" }, head),
    bigValue(a.observed),
    el("h3", { text: a.text }),
    el("p", { cls: "detail", text: detail + second, title: detail + second }),
    el("div", { cls: "links" }, [
      ...(a.observed?.recent?.length
        ? a.observed.recent.map(({ url, date }, i) => filing(url, i, date ? `Filed ${date}` : undefined))
        : (a.observed?.urls ?? []).map((url, i) => filing(url, i))),
      ...[signalLink(a)].filter(Boolean),
    ]),
  ]);
}

export function openReceipt(record, reason, batches = {}) {
  const rows = [
    ["Time", when(record.at)],
    ...(reason ? [["Reason checked", reason]] : []),
    ["What was asked", asked(record)],
    ["Answered by", miner(record)],
    ["Status", record.status],
    ["Cost", cost(record)],
    ["Signal hash", record.signalHash],
    ["Telegraph receipt", record.receiptHash],
    [record.auto ? "Paying wallet (auto-check spending wallet)" : "Paying wallet", record.payer],
    ...(record.error ? [["Problem", record.error]] : []),
  ];
  const list = el("dl", {}, rows.flatMap(([name, value]) => [el("dt", { text: name }), el("dd", { text: value ?? "none" })]));
  const links = el("div", { cls: "links" }, [signalLink(record), batchLink(record, batches), ...autoLinks(record)].filter(Boolean));
  $("drawer-body").replaceChildren(...marks(record), list, links);
  open($("drawer"));
}

/** For a purchase made by the spending wallet: where it was paid from and the transaction that funded it. */
function autoLinks(record) {
  if (!record.auto) return [];
  return [
    ADDRESS.test(record.payer ?? "") ? link("Spending wallet", `${ETHERSCAN}/address/${record.payer}`, record.payer) : null,
    HASH.test(record.fundingTx ?? "") ? link("Funding transaction", `${ETHERSCAN}/tx/${record.fundingTx}`, record.fundingTx) : null,
  ];
}

export function batchLink(record, batches) {
  if (record.epoch === null || record.epoch === undefined) return null;
  const text = `Epoch ${record.epoch} batch`;
  const tx = batches[record.epoch]?.tx;
  return HASH.test(tx ?? "") ? link(text, `${ETHERSCAN}/tx/${tx}`, tx) : el("span", { text: `Epoch ${record.epoch}` });
}

/** One row per purchase. `batches` holds the settlement transactions known for the examples. */
export function purchaseRows(purchases, batches, reasonOf = () => "") {
  return purchases.map((p) => {
    const receipt = p.receiptHash ? el("span", { text: short(p.receiptHash), title: p.receiptHash }) : "none";
    const button = el("button", { type: "button", cls: "receipt", text: when(p.at) });
    button.addEventListener("click", () => openReceipt(p, reasonOf(p), batches));
    return el("tr", {}, [
      el("td", {}, [button]),
      el("td", { text: p.company }),
      el("td", { text: asked(p) }),
      el("td", { text: `${miner(p)} ` }, marks(p)),
      el("td", { cls: "num", text: cost(p) }),
      el("td", {}, [signalLink(p) ?? "none"]),
      el("td", {}, [receipt]),
      el("td", {}, [batchLink(p, batches) ?? "none"]),
    ]);
  });
}
