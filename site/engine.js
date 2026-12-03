// Reward calculation shared by the site and the tests. No DOM access here.
//
// A query describes one purchase:
//   { amount, category, merchant, mode }   mode: online | offline | upi | international
// evaluate() answers, for one card: what does this purchase earn, under which rule,
// which caps bite, is it excluded, and does the issuer charge a fee on it.
// Every period cap is applied as if this purchase were the only spend in that period.

const GST = 0.18;
const SPECIFICITY = { merchant: 3, category: 2, mode: 1, base: 0 };

/** How (if at all) a match spec covers the query. Returns null or a specificity key. */
export function matchKind(match, q) {
  if (match.modes && !match.modes.includes(q.mode)) return null;
  if (q.merchant && match.merchants?.includes(q.merchant)) return 'merchant';
  if (q.category && match.categories?.includes(q.category)) return 'category';
  if (match.all_spend) return match.modes ? 'mode' : 'base';
  return null;
}

function inForce(rule, today) {
  if (rule.effective_from && today < rule.effective_from) return false;
  if (rule.effective_to && today > rule.effective_to && !rule.renewed_periodically) return false;
  return true;
}

/** Reward units earned per rupee under a rule, before caps. */
function unitsFor(rate, amount) {
  if (rate.type === 'percent') return (amount * rate.pct) / 100;
  const blocks = rate.whole_blocks_only ? Math.floor(amount / rate.per_inr) : amount / rate.per_inr;
  return blocks * rate.units;
}

function perRupee(rate) {
  return rate.type === 'percent' ? rate.pct / 100 : rate.units / rate.per_inr;
}

const PERIOD_LABEL = {
  transaction: 'per transaction',
  day: 'per day',
  month: 'per month',
  statement_cycle: 'per statement cycle',
  quarter: 'per quarter',
  half_year: 'per half year',
  card_year: 'per card year',
  calendar_year: 'per calendar year',
  one_time: 'one time',
};
export const periodLabel = (p) => PERIOD_LABEL[p] ?? '';

/**
 * Apply one earn rule to the amount. Returns
 * { units, capsHit: [{cap, spendAtRate}], belowMinimum, aboveMaximum }.
 */
function applyRule(rule, baseRule, amount, underUnits = null) {
  const out = { units: 0, capsHit: [], notes: [] };
  if (rule.min_transaction_inr != null && amount < rule.min_transaction_inr) {
    if (rule.below_minimum === 'no_reward') {
      out.notes.push(`below the ₹${rule.min_transaction_inr} minimum for this rule, so it earns nothing`);
      return out;
    }
    out.notApplicable = `needs a transaction of at least ₹${rule.min_transaction_inr}`;
    return out;
  }
  if (rule.max_transaction_inr != null && amount > rule.max_transaction_inr) {
    out.notApplicable = `applies only to transactions up to ₹${rule.max_transaction_inr}`;
    return out;
  }

  const bonusOnTop = rule.includes_base === false && (underUnits != null || (baseRule && baseRule !== rule));
  const rate = perRupee(rule.rate);
  let spendAtRate = amount; // portion of the amount that earns at this rule's rate
  let beyond = null;

  for (const cap of rule.caps ?? []) {
    // Spend at which this cap is exhausted.
    const limitSpend = cap.unit === 'spend_inr' ? cap.amount : rate > 0 ? cap.amount / rate : Infinity;
    if (limitSpend < spendAtRate) {
      spendAtRate = limitSpend;
      beyond = cap.beyond_cap ?? null;
    }
    if (limitSpend < amount) out.capsHit.push(cap);
  }

  out.units = spendAtRate === amount ? unitsFor(rule.rate, amount) : spendAtRate * rate;
  const remainder = amount - spendAtRate;
  if (bonusOnTop) {
    out.units += underUnits ?? unitsFor(baseRule.rate, amount);
    out.notes.push(underUnits != null ? 'bonus added on top of what the purchase earns directly' : 'bonus added on top of the base rate');
  } else if (remainder > 0 && beyond === 'base_rate' && baseRule && baseRule !== rule) {
    out.units += unitsFor(baseRule.rate, remainder);
    out.notes.push(`₹${Math.round(remainder)} beyond the cap earns the base rate`);
  } else if (remainder > 0 && beyond == null && out.capsHit.length) {
    out.notes.push('treatment of spend beyond the cap is not recorded; assumed to earn nothing');
  }
  return out;
}

function pickRule(rules, q, baseRule, amount) {
  let best = null;
  const matched = [];
  for (const rule of rules) {
    const kind = matchKind(rule.match, q);
    if (!kind) continue;
    const applied = applyRule(rule, baseRule, amount);
    const cand = { rule, kind, ...applied };
    if (cand.notApplicable) {
      best ??= cand; // remember it so we can explain, but anything applicable beats it
      continue;
    }
    matched.push(cand);
    if (
      !best ||
      best.notApplicable ||
      SPECIFICITY[kind] > SPECIFICITY[best.kind] ||
      (SPECIFICITY[kind] === SPECIFICITY[best.kind] && cand.units > best.units)
    ) {
      best = cand;
    }
  }
  // Other rules that match just as specifically but pay less (e.g. member vs non-member rates).
  if (best && !best.notApplicable) {
    best.alternates = matched.filter((c) => c !== best && c.kind === best.kind && c.kind !== 'base').map((c) => c.rule);
  }
  return best;
}

function chargeFor(charge, amount) {
  if (charge.match.via) {
    // Only levied when paying through a particular app/portal, which the query doesn't tell us.
    return { charge, fee: 0, conditional: `applies only when paid through ${charge.match.via.name}` };
  }
  const t = charge.threshold_inr;
  let basis = amount;
  const conditional = null;
  if (t != null) {
    const under = charge.threshold_inclusive ? amount < t : amount <= t;
    if (charge.threshold_basis === 'per_transaction' || charge.threshold_basis == null) {
      if (under) return null;
    } else if (under) {
      // Cumulative threshold: this purchase alone doesn't cross it, but earlier spend might.
      return { charge, fee: 0, conditional: `applies once such spend ${charge.threshold_inclusive ? 'reaches' : 'exceeds'} ₹${t} ${periodLabel(charge.threshold_basis.replace('per_', ''))}` };
    }
    if (charge.fee_on === 'amount_above_threshold') basis = amount - t;
  }
  let fee = (basis * (charge.fee_pct ?? 0)) / 100 + (charge.fee_fixed_inr ?? 0);
  if (charge.max_fee_inr != null) fee = Math.min(fee, charge.max_fee_inr);
  if (charge.gst_extra) fee *= 1 + GST;
  return { charge, fee, conditional };
}

/** Can the card pay by UPI? true, false, or null when not on record. */
export function upiSupport(card) {
  return card.upi_enabled ?? (card.networks?.length ? card.networks.includes('rupay') : null);
}

/**
 * Evaluate one purchase on one card.
 * @param card   a card object from data/cards
 * @param q      { amount, category, merchant, mode }
 * @param today  ISO date used for effective_from/effective_to
 */
export function evaluate(card, q, today = new Date().toISOString().slice(0, 10)) {
  const amount = q.amount;
  const unitValue = card.reward_currency.type === 'cashback' ? 1 : card.reward_currency.default_value_inr;
  const rules = card.earn_rules.filter((r) => inForce(r, today));
  const baseRule = rules.find((r) => r.match.all_spend && !r.match.modes && !r.match.via) ?? null;
  const direct = rules.filter((r) => !r.match.via);
  const viaRules = rules.filter((r) => r.match.via);

  const result = {
    card,
    amount,
    unitValue,
    valued: unitValue != null,
    rule: null,
    kind: null,
    units: 0,
    value: 0,
    capsHit: [],
    notes: [],
    exclusion: null,
    alternates: [],
    viaExclusions: [],
    charges: [],
    feeTotal: 0,
    viaOptions: [],
    bestVia: null,
    net: 0,
    effectivePct: 0,
  };

  // Credit cards work on UPI only on the RuPay network (or where the issuer says so).
  const upi = upiSupport(card);
  if (q.mode === 'upi' && upi === false) {
    result.unusable = card.upi_enabled === false ? 'This card cannot be linked to UPI' : 'No RuPay variant of this card is on record, so it is treated as not usable on UPI';
    return result;
  }
  if (q.mode === 'upi' && upi == null) {
    result.upiUnverified = true;
    result.notes.push('whether this card can be linked to UPI is not verified');
  }

  const picked = pickRule(direct, q, baseRule, amount);

  // Every matching exclusion has to be beaten for the purchase to earn. A category or merchant
  // exclusion loses to an earn rule that names the spend more specifically (utilities excluded
  // in general, but a co-brand card rewards its own app). A blanket mode exclusion ("nothing on
  // international spend") loses only to a rule written for that mode.
  const usable = picked && !picked.notApplicable;
  for (const ex of card.exclusions) {
    if (!inForce(ex, today)) continue;
    const kind = matchKind(ex.match, q);
    if (!kind) continue;
    if (ex.match.via) {
      // Tied to a portal/app route: doesn't apply to a direct purchase, but worth saying.
      result.viaExclusions.push(ex);
      continue;
    }
    const blanketMode = ex.match.all_spend && ex.match.modes;
    const beaten = usable && (blanketMode ? Boolean(picked.rule.match.modes?.includes(q.mode)) : SPECIFICITY[picked.kind] > SPECIFICITY[kind]);
    if (!beaten && (!result.exclusion || SPECIFICITY[kind] > result.exclusionRank)) {
      result.exclusion = ex;
      result.exclusionRank = SPECIFICITY[kind];
    }
  }

  if (!result.exclusion && picked) {
    result.rule = picked.rule;
    result.kind = picked.kind;
    if (picked.notApplicable) {
      result.notes.push(`"${picked.rule.label}" ${picked.notApplicable}`);
    } else {
      result.units = picked.units;
      result.capsHit = picked.capsHit;
      result.alternates = picked.alternates ?? [];
      result.capUnmodelled = Boolean(picked.rule.cap_unmodelled);
      result.notes.push(...picked.notes);
    }
  }
  const directUnits = result.units;
  // Card-wide ceilings on total rewards.
  const overall = (units) => {
    let capped = units;
    let hit = null;
    for (const cap of card.overall_earn_caps ?? []) {
      const limit = cap.unit === 'inr' && unitValue ? cap.amount / unitValue : cap.amount;
      if (limit < capped) {
        capped = limit;
        hit = cap;
      }
    }
    return { capped, hit };
  };
  const o = overall(result.units);
  if (o.hit) {
    result.units = o.capped;
    result.overallCapHit = o.hit;
  }
  // A percent rate is always rupees back, even on a card whose main currency is points.
  const toValue = (rule, units) => (!rule ? 0 : rule.rate.type === 'percent' ? units : unitValue != null ? units * unitValue : 0);
  if (result.rule?.rate.type === 'percent') result.valued = true;
  result.value = toValue(result.rule, result.units);

  for (const charge of card.spend_charges ?? []) {
    if (!inForce(charge, today) || !matchKind(charge.match, q)) continue;
    const c = chargeFor(charge, amount);
    if (c) {
      result.charges.push(c);
      result.feeTotal += c.fee;
    }
  }

  // Paying in a foreign currency costs the issuer's markup, plus GST on it.
  if (q.mode === 'international') {
    const pct = card.fees.forex_markup_pct;
    if (pct == null) {
      result.notes.push('foreign currency markup is not verified, so it is not deducted');
    } else if (pct > 0) {
      const fee = ((amount * pct) / 100) * (1 + GST);
      result.charges.push({ charge: { label: 'Foreign currency markup', fee_pct: pct, gst_extra: true, match: {} }, fee, conditional: null, forex: true });
      result.feeTotal += fee;
    }
  }

  // Portal / voucher routes are alternatives the cardholder can choose, shown separately. They
  // are online purchases in rupees, so they are offered only for an online query. Exclusions are
  // not applied to them: the purchase is made from the portal, not the merchant.
  if (q.mode === 'online') {
    for (const rule of viaRules) {
      const kind = matchKind(rule.match, q);
      if (!kind) continue;
      // A bonus normally sits on the base rate; `stacks_on: "direct"` says it sits on whatever
      // the same purchase earns when made directly.
      const under = rule.includes_base === false && rule.stacks_on === 'direct' ? directUnits : null;
      const applied = applyRule(rule, baseRule, amount, under);
      if (applied.notApplicable) continue;
      const ov = overall(applied.units);
      applied.units = ov.capped;
      if (ov.hit) applied.notes.push('card-wide earning ceiling reached');
      const option = {
        rule,
        via: rule.match.via,
        units: applied.units,
        value: toValue(rule, applied.units),
        capsHit: applied.capsHit,
        capUnmodelled: Boolean(rule.cap_unmodelled),
        notes: applied.notes,
      };
      const existing = result.viaOptions.find((x) => x.via.name === option.via.name);
      if (!existing) result.viaOptions.push(option);
      else if (option.value > existing.value) Object.assign(existing, option);
    }
  }

  result.net = result.value - result.feeTotal;
  result.effectivePct = amount > 0 ? (result.net / amount) * 100 : 0;
  result.bestVia = result.viaOptions.reduce((a, b) => (a && a.value >= b.value ? a : b), null);
  return result;
}

/**
 * Evaluate every card and sort by net value, highest first.
 *
 * When the query names only a category, a card may pay more, or less, at particular merchants
 * in it (a co-brand card at its own app; a carve-out for a marketplace; a fee at one merchant).
 * If `merchants` (the vocabulary list) is given, each result gets:
 *   merchantBest  { result, merchants }  the best merchant-specific outcome, if it beats the general one
 *   merchantWorse [{ merchant, result }] merchants where the card does worse than the general outcome
 * Ranking uses the best case, and the caller must label it as merchant-specific. This is skipped
 * for the catch-all category and for spend abroad, where the listed merchants don't apply.
 */
export function rank(cards, q, { includeVia = false, today, merchants = null } = {}) {
  const score = (r) => (includeVia && r.bestVia ? Math.max(r.net, r.bestVia.value - r.feeTotal) : r.net);
  const explore = !q.merchant && merchants && q.category !== 'other' && q.mode !== 'international';
  const inCategory = explore ? merchants.filter((m) => m.category === q.category) : [];
  return cards
    .map((card) => {
      const r = evaluate(card, q, today);
      let best = null;
      const worse = [];
      if (!r.unusable) {
        for (const m of inCategory) {
          const alt = evaluate(card, { ...q, merchant: m.id }, today);
          const merchantSpecific = alt.kind === 'merchant' || alt.feeTotal !== r.feeTotal || (alt.exclusion && alt.exclusion !== r.exclusion);
          if (!merchantSpecific) continue;
          if (score(alt) < score(r) - 1e-9) {
            worse.push({ merchant: m, result: alt });
          } else if (score(alt) > score(r) + 1e-9 && !alt.exclusion) {
            if (!best || score(alt) > score(best.result) + 1e-9) best = { result: alt, merchants: [m] };
            else if (Math.abs(score(alt) - score(best.result)) <= 1e-9 && alt.rule === best.result.rule) best.merchants.push(m);
          }
        }
      }
      r.merchantBest = best;
      r.merchantWorse = worse;
      r.score = best ? score(best.result) : score(r);
      return r;
    })
    .sort(
      (a, b) =>
        // Cards whose UPI support isn't on record go below those known to work.
        Number(Boolean(a.upiUnverified)) - Number(Boolean(b.upiUnverified)) ||
        b.score - a.score ||
        a.card.name.localeCompare(b.card.name),
    );
}

/** Human-readable rate, e.g. "5%" or "5 points per ₹150". */
export function rateLabel(rate, currency) {
  if (rate.type === 'percent') return `${rate.pct}% cashback`;
  const unit = currency.name || (currency.type === 'miles' ? 'miles' : 'points');
  return `${rate.units} ${unit} per ₹${rate.per_inr}`;
}

export function capLabel(cap, currency) {
  const n = cap.amount.toLocaleString('en-IN');
  const what =
    cap.unit === 'inr'
      ? `₹${n} cashback`
      : cap.unit === 'spend_inr'
        ? `₹${n} of spend`
        : `${n} ${currency.name || 'points'}`;
  return `${what} ${periodLabel(cap.period)}`.trim();
}
