// One audited assumption: its verdict, the evidence against it, what only one judge saw, and what supports it.
// Evidence is miner-supplied text, so it is only ever set as text.
import { el, link, signalLink } from "/views.js";

const WORDS = {
  broken: "Your assumption no longer holds up.",
  weakening: "There is evidence against it. Read it.",
  holding: "Evidence found supports it, and none was found against.",
  unknown: "Nothing found settles it either way.",
};

const safe = (url) => {
  try {
    return new URL(url).protocol === "https:" ? url : null;
  } catch {
    return null;
  }
};

const KIND = { report: "SEC report", news: "News", research: "Research", price: "Price", filing: "Filing", accounts: "Accounts" };

function evidence(piece) {
  const source = safe(piece.url);
  return el("li", {}, [
    el("span", { text: piece.text }),
    el("div", { cls: "links" }, [
      el("span", { cls: "muted", text: KIND[piece.kind] ?? piece.kind }),
      ...(source ? [link(piece.kind === "research" ? "A source of this research" : "Source", source)] : []),
      ...[signalLink(piece)].filter(Boolean),
    ]),
  ]);
}

function group(title, pieces, open) {
  if (!pieces?.length) return [];
  const list = el("ul", { cls: "evidence" }, pieces.map(evidence));
  const details = el("details", open ? { open: "" } : {}, [el("summary", { text: `${title} (${pieces.length})` }), list]);
  return [details];
}

const GRADE = { broken: "WORSE", weakening: "SLIPPING", holding: "FINE", unknown: "NO DATA" };

/** The whole business against a year earlier, whatever the assumptions are about. */
export function figuresCard(figures, named) {
  if (!figures?.length) return null;
  const bad = figures.filter((f) => f.status === "broken" || f.status === "weakening").length;
  return el("article", { cls: "card audit" }, [
    el("h3", { text: bad ? `The business: ${bad} of ${figures.length} figures going the wrong way` : "The business: no figure going the wrong way" }),
    el("ul", { cls: "evidence" }, figures.map((f) => el("li", {}, [
      el("span", { cls: `tag ${f.status}`, text: GRADE[f.status] ?? "NO DATA" }),
      el("span", { text: ` ${named(f.reason)}: ${f.status === "unknown" ? "not given in a comparable form" : f.text} ` }),
      ...(safe(f.source) ? [link("Filing", f.source)] : []),
    ]))),
    el("p", { cls: "muted", text: "From the company's SEC reports, against a year earlier. Read directly from the SEC, not bought through Telegraph." }),
  ]);
}

export function auditCard(a) {
  const found = a.audit;
  const head = [el("span", { cls: `tag ${a.status}`, text: a.status.toUpperCase() })];
  if (a.was) head.push(el("span", { cls: "was", text: `was ${a.was.toUpperCase()}` }));
  if (a.fresh) head.push(el("span", { cls: "was", text: `${a.fresh} NEW AGAINST` }));
  const notes = [
    found.factcheck && `Fact check: ${found.factcheck.verdict}${found.factcheck.counted ? "" : " (not counted)"}`,
    found.tone && `Tone of the news: ${found.tone.sentiment}`,
    found.judges?.some((j) => j.answered < j.parts) && "A judge did not answer every part",
    found.missing?.length && `No answer this time from: ${found.missing.join(", ")}`,
  ].filter(Boolean);
  const records = (found.judges ?? []).flatMap((j) => j.signalHashes.map((signalHash, i) =>
    link(`${j.miner} judgement ${i + 1}`, signalLink({ signalHash })?.href ?? "#")));
  return el("article", { cls: "card audit" }, [
    el("div", { cls: "card-head" }, head),
    el("h3", { text: a.text }),
    el("p", { text: WORDS[a.status] }),
    ...group("Against, both judges agree", found.against, true),
    ...group("Disputed, only one judge says against", found.disputed, !found.against?.length),
    ...group("For", found.support, !found.against?.length),
    ...(notes.length ? [el("p", { cls: "muted", text: notes.join(" · ") })] : []),
    el("div", { cls: "links" }, records),
  ]);
}
