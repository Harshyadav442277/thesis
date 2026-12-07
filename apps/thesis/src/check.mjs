// `thesis check`: validate the file and show what a run would buy. Free, no key.
import { catalogue } from "./catalogue.mjs";
import { micro, RESERVE_ROUTED_USD, usd } from "./money.mjs";
import { planFor } from "./sources.mjs";
import { loadThesis } from "./thesis.mjs";

export async function runCheck(file, { cfg, now = Date.now(), log = console.log, reads = catalogue(cfg.node) }) {
  const thesis = loadThesis(file, { globalCapUsd: cfg.globalCapUsd, now });
  log(`${thesis.name} (${thesis.id}): valid`);
  const warnings = [];
  let worst = 0;
  let known = true;
  for (const assumption of thesis.assumptions) {
    const plan = planFor(thesis, assumption, "primary", now);
    const { minerId } = plan.route;
    const miner = await reads.getMiner(minerId);
    const renamed = plan.route.slug && miner && miner.slug !== plan.route.slug;
    const price = miner?.activationStatus === "active" && !renamed ? miner.priceUsd : null;
    if (price === null) {
      known = false;
      warnings.push(`#${minerId} has no usable price: ${assumption.id} would not be bought`);
    } else {
      worst += micro(price);
    }
    if (!(await reads.getIntent(plan.intent))) warnings.push(`intent ${plan.intent} could not be read`);
    if (cfg.relatedParty.includes(minerId)) {
      warnings.push(`#${minerId} is a RELATED PARTY: its answer alone cannot support a status`);
    }
    let verify = "no verify purchase";
    if (planFor(thesis, assumption, "verify", now)) {
      worst += micro(RESERVE_ROUTED_USD);
      verify = `verify if adverse: routed, reserve ${usd(RESERVE_ROUTED_USD)}`;
    }
    log(
      `- ${assumption.id}: ${plan.intent} ${JSON.stringify(plan.params)} -> direct #${minerId}` +
        ` ${miner?.slug ?? "unknown"} [${miner?.activationStatus ?? "unreadable"},` +
        ` ${price === null ? "no price" : usd(price)}]; ${verify}`,
    );
  }
  const total = known ? usd(worst / 1e6) : `unknown (at least ${usd(worst / 1e6)})`;
  log(`worst case per run: ${total}; caps: ${usd(thesis.budget.per_run_usd)} per run,` +
    ` ${usd(thesis.budget.total_usd)} per thesis, ${usd(cfg.globalCapUsd)} overall`);
  if (known && worst > micro(thesis.budget.per_run_usd)) {
    warnings.push("the worst case exceeds the per-run cap: a late verify purchase may be skipped");
  }
  for (const warning of warnings) log(`warning: ${warning}`);
  return known ? 0 : 1;
}
