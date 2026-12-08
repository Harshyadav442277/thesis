// Turns the "Your reasons" form into a thesis the shared rules accept. Pure: no DOM, no storage.

const TICKER = /^[A-Z.]{1,6}$/;

function need(ok, message) {
  if (!ok) throw new Error(message);
}

const trimmed = (value) => String(value ?? "").trim();
const positive = (value) => Number.isFinite(value) && value > 0;
const today = (now) => new Date(now).toISOString().slice(0, 10);

function isoDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const at = Date.parse(`${value}T00:00:00Z`);
  return Number.isFinite(at) && new Date(at).toISOString().startsWith(value);
}

/** An empty field is no reason; anything else must be a plain number above zero. */
function amount(value, label) {
  const raw = trimmed(value).replaceAll(",", "");
  if (!raw) return null;
  need(/^\d+(\.\d+)?$/.test(raw) && positive(Number(raw)), `${label} must be a number above 0.`);
  return Number(raw);
}

const dollars = (value) => `$${value.toLocaleString("en-US", { maximumFractionDigits: 4 })}`;

/** A fall in per cent, or null. Its dollar floor is only known after a first answer. */
function drop(value, label) {
  const pct = amount(value, label);
  need(pct === null || pct < 100, `${label} must be below 100 per cent.`);
  return pct;
}

// The warning band is half the fall, at most 5%, so a first answer never starts inside it.
const fallReason = (id, type, pct, text) => ({ id, text, type, drop_pct: pct, warn_pct: Math.min(5, pct / 2) });

export function buildThesis({ name, ticker, cik, price, priceDrop, marketCapBillions, marketCapDrop, since, claims }, now = Date.now()) {
  const company = trimmed(name);
  need(company, "Enter the company name.");
  const symbol = trimmed(ticker).toUpperCase();
  need(TICKER.test(symbol) && /[A-Z]/.test(symbol), "The ticker must be 1 to 6 letters (dots allowed).");
  // A company that is not on the list has no CIK, so it cannot be watched for filings.
  const digits = trimmed(cik);
  need(!digits || (/^\d{1,10}$/.test(digits) && Number(digits) > 0), "The SEC CIK number must be 1 to 10 digits.");

  const assumptions = [];
  // One written assumption per line, in the owner's words.
  const lines = (Array.isArray(claims) ? claims : trimmed(claims).split("\n")).map(trimmed).filter(Boolean);
  need(lines.length <= 5, "Write at most 5 assumptions.");
  need(lines.every((line) => line.length <= 200), "Keep each assumption under 200 characters.");
  need(!lines.length || digits, "An audit needs a company from the list.");
  lines.forEach((line, i) => assumptions.push({ id: `claim-${i + 1}`, text: line, type: "claim" }));
  const priceFall = drop(priceDrop, "The price drop");
  if (priceFall !== null) {
    assumptions.push(fallReason("price-floor", "price_floor", priceFall, `${symbol} price has not dropped ${priceFall}%`));
  }
  const floor = priceFall === null ? amount(price, "The price") : null;
  if (floor !== null) {
    assumptions.push({
      id: "price-floor", text: `${symbol} price stays above ${dollars(floor)}`,
      type: "price_floor", threshold_usd: floor, warn_pct: 5,
    });
  }
  const valueFall = drop(marketCapDrop, "The market value drop");
  if (valueFall !== null) {
    assumptions.push(fallReason("mcap-floor", "market_cap_floor", valueFall, `Market value has not dropped ${valueFall}%`));
  }
  const billions = valueFall === null ? amount(marketCapBillions, "The market value") : null;
  if (billions !== null) {
    const threshold = Math.round(billions * 1e9);
    need(positive(threshold), "The market value must be a number above 0.");
    assumptions.push({
      id: "mcap-floor", text: `Market value stays above ${dollars(billions)} billion`,
      type: "market_cap_floor", threshold_usd: threshold, warn_pct: 5,
    });
  }
  const from = trimmed(since);
  if (from) {
    need(digits, "Filing alerts need a company from the list.");
    need(isoDate(from) && Date.parse(from) <= now, `The filing date must be ${today(now)} (UTC) or earlier.`);
    assumptions.push({
      id: "no-new-8k", text: `No new 8-K filing since ${from}`, type: "no_new_filing", form: "8-K", since: from,
    });
  }
  need(assumptions.length, "Add at least one reason.");

  return {
    id: `my-${symbol.toLowerCase().split(".").filter(Boolean).join("-")}`,
    name: company,
    company: { name: company, ticker: symbol, cik: digits && digits.padStart(10, "0") },
    cadence_minutes: 360,
    budget: { per_run_usd: 0.6, total_usd: 2 },
    assumptions,
  };
}
