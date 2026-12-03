import { test } from 'node:test';
import assert from 'node:assert/strict';
import { evaluate, rank, matchKind } from '../site/engine.js';

const TODAY = '2026-12-03';
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, `${a} ≉ ${b}`);

const cashbackCard = {
  fees: { forex_markup_pct: 0 },
  networks: ['visa', 'rupay'],
  id: 'cb',
  name: 'Cashback card',
  reward_currency: { type: 'cashback', default_value_inr: 1 },
  earn_rules: [
    { id: 'base', label: 'Base', match: { all_spend: true }, rate: { type: 'percent', pct: 1 } },
    {
      id: 'food',
      label: '10% food delivery',
      match: { merchants: ['swiggy'] },
      rate: { type: 'percent', pct: 10 },
      caps: [{ amount: 1500, unit: 'inr', period: 'month', beyond_cap: 'no_reward' }],
    },
    {
      id: 'online',
      label: '5% online',
      match: { all_spend: true, modes: ['online'] },
      rate: { type: 'percent', pct: 5 },
      caps: [{ amount: 1500, unit: 'inr', period: 'month', beyond_cap: 'base_rate' }],
      min_transaction_inr: 100,
    },
  ],
  exclusions: [{ label: 'Fuel', match: { categories: ['fuel'] } }, { label: 'Rent', match: { categories: ['rent'] } }],
  spend_charges: [
    { label: 'Rent fee', match: { categories: ['rent'] }, fee_pct: 1, max_fee_inr: 3000, gst_extra: true },
    {
      label: 'Utilities above 50k',
      match: { categories: ['utilities'] },
      fee_pct: 1,
      threshold_inr: 50000,
      threshold_basis: 'per_statement_cycle',
      fee_on: 'full_amount',
      gst_extra: false,
    },
  ],
};

const pointsCard = {
  fees: { forex_markup_pct: 0 },
  networks: ['visa', 'rupay'],
  id: 'pts',
  name: 'Points card',
  reward_currency: { type: 'points', name: 'Reward Points', default_value_inr: 0.5 },
  earn_rules: [
    { id: 'base', label: 'Base', match: { all_spend: true }, rate: { type: 'per_spend', units: 5, per_inr: 150, whole_blocks_only: true } },
    {
      id: 'portal_flights',
      label: '5X flights on portal',
      match: { categories: ['flights'], via: { type: 'issuer_portal', name: 'Portal' } },
      rate: { type: 'per_spend', units: 25, per_inr: 150 },
      caps: [{ amount: 15000, unit: 'reward_units', period: 'month' }],
    },
    {
      id: 'dining_bonus',
      label: 'Dining bonus',
      match: { categories: ['dining'] },
      rate: { type: 'per_spend', units: 5, per_inr: 150 },
      includes_base: false,
    },
    {
      id: 'insurance',
      label: 'Insurance at base, capped',
      match: { categories: ['insurance'] },
      rate: { type: 'per_spend', units: 5, per_inr: 150 },
      caps: [{ amount: 5000, unit: 'reward_units', period: 'day' }],
    },
  ],
  exclusions: [{ label: 'Utilities', match: { categories: ['utilities'] } }],
};

test('matchKind picks the most specific reason', () => {
  assert.equal(matchKind({ merchants: ['swiggy'], categories: ['food_delivery'] }, { merchant: 'swiggy', category: 'food_delivery' }), 'merchant');
  assert.equal(matchKind({ categories: ['food_delivery'] }, { merchant: 'swiggy', category: 'food_delivery' }), 'category');
  assert.equal(matchKind({ all_spend: true, modes: ['online'] }, { category: 'other', mode: 'offline' }), null);
  assert.equal(matchKind({ all_spend: true }, { category: 'other', mode: 'offline' }), 'base');
});

test('merchant rule beats the online and base rules', () => {
  const r = evaluate(cashbackCard, { amount: 2000, merchant: 'swiggy', category: 'food_delivery', mode: 'online' }, TODAY);
  assert.equal(r.rule.id, 'food');
  near(r.value, 200);
  assert.equal(r.capsHit.length, 0);
});

test('cashback cap with no reward beyond it', () => {
  const r = evaluate(cashbackCard, { amount: 20000, merchant: 'swiggy', category: 'food_delivery', mode: 'online' }, TODAY);
  near(r.value, 1500);
  assert.equal(r.capsHit.length, 1);
  near(r.effectivePct, 7.5);
});

test('cap with base rate beyond it', () => {
  // 5% up to ₹1,500 means ₹30,000 at 5%; remaining ₹20,000 at 1%.
  const r = evaluate(cashbackCard, { amount: 50000, category: 'electronics', mode: 'online' }, TODAY);
  assert.equal(r.rule.id, 'online');
  near(r.value, 1500 + 200);
});

test('offline spend falls to the base rule', () => {
  const r = evaluate(cashbackCard, { amount: 1000, category: 'electronics', mode: 'offline' }, TODAY);
  assert.equal(r.rule.id, 'base');
  near(r.value, 10);
});

test('minimum transaction falls through to a lower rule', () => {
  const r = evaluate(cashbackCard, { amount: 50, category: 'other', mode: 'online' }, TODAY);
  assert.equal(r.rule.id, 'base');
  near(r.value, 0.5);
});

test('exclusion zeroes the reward and the rent fee carries GST', () => {
  const r = evaluate(cashbackCard, { amount: 30000, category: 'rent', mode: 'online' }, TODAY);
  assert.equal(r.exclusion.label, 'Rent');
  near(r.value, 0);
  near(r.feeTotal, 300 * 1.18);
  near(r.net, -354);
});

test('fee is capped', () => {
  const r = evaluate(cashbackCard, { amount: 500000, category: 'rent', mode: 'online' }, TODAY);
  near(r.feeTotal, 3000 * 1.18);
});

test('cumulative threshold: under it is flagged but not charged, over it is charged in full', () => {
  const under = evaluate(cashbackCard, { amount: 20000, category: 'utilities', mode: 'online' }, TODAY);
  near(under.feeTotal, 0);
  assert.ok(under.charges[0].conditional);
  const over = evaluate(cashbackCard, { amount: 60000, category: 'utilities', mode: 'online' }, TODAY);
  near(over.feeTotal, 600);
});

test('points: whole blocks only and point valuation', () => {
  const r = evaluate(pointsCard, { amount: 1000, category: 'other', mode: 'offline' }, TODAY);
  near(r.units, 30); // floor(1000/150) = 6 blocks × 5
  near(r.value, 15);
});

test('bonus on top of base', () => {
  const r = evaluate(pointsCard, { amount: 3000, category: 'dining', mode: 'offline' }, TODAY);
  near(r.units, 100 + 100);
});

test('portal route is an option, not the direct result, and its cap applies', () => {
  const r = evaluate(pointsCard, { amount: 150000, category: 'flights', mode: 'online' }, TODAY);
  assert.equal(r.rule.id, 'base');
  near(r.units, 5000);
  assert.equal(r.viaOptions.length, 1);
  near(r.viaOptions[0].units, 15000); // 25,000 uncapped
  assert.equal(r.viaOptions[0].capsHit.length, 1);
  near(r.bestVia.value, 7500);
});

test('a category rule at base rate still applies its own cap', () => {
  const r = evaluate(pointsCard, { amount: 300000, category: 'insurance', mode: 'online' }, TODAY);
  near(r.units, 5000);
  assert.equal(r.capsHit.length, 1);
});

test('a merchant-specific earn rule overrides a category exclusion', () => {
  const card = structuredClone(pointsCard);
  card.earn_rules.push({ id: 'app', label: 'Own app bills', match: { merchants: ['airtel'] }, rate: { type: 'per_spend', units: 30, per_inr: 150 } });
  const hit = evaluate(card, { amount: 1500, merchant: 'airtel', category: 'utilities', mode: 'online' }, TODAY);
  assert.equal(hit.exclusion, null);
  near(hit.units, 300);
  const miss = evaluate(card, { amount: 1500, category: 'utilities', mode: 'online' }, TODAY);
  assert.equal(miss.exclusion.label, 'Utilities');
});

test('rules outside their effective dates are ignored', () => {
  const card = structuredClone(cashbackCard);
  card.earn_rules[1].effective_to = '2026-06-30';
  const r = evaluate(card, { amount: 2000, merchant: 'swiggy', category: 'food_delivery', mode: 'online' }, TODAY);
  assert.equal(r.rule.id, 'online');
});

test('a card with no point valuation is reported as unvalued', () => {
  const card = structuredClone(pointsCard);
  card.reward_currency.default_value_inr = null;
  const r = evaluate(card, { amount: 1500, category: 'other', mode: 'offline' }, TODAY);
  assert.equal(r.valued, false);
  near(r.units, 50);
  near(r.value, 0);
});

test('rank orders by net value and can include portal routes', () => {
  const q = { amount: 15000, category: 'flights', mode: 'online' };
  const direct = rank([pointsCard, cashbackCard], q, { today: TODAY });
  assert.equal(direct[0].card.id, 'cb'); // 5% = 750 vs 250
  const withVia = rank([pointsCard, cashbackCard], q, { includeVia: true, today: TODAY });
  assert.equal(withVia[0].card.id, 'pts'); // 2,500 points × 0.5 = 1,250
});

test('portal-only exclusions and charges do not hit direct purchases', () => {
  const card = structuredClone(cashbackCard);
  card.exclusions.push({ label: 'Issuer bill-pay', match: { all_spend: true, via: { type: 'issuer_portal', name: 'BillPay' } } });
  card.spend_charges.push({ label: 'Education via apps', match: { categories: ['education'], via: { type: 'partner_app', name: 'third-party apps' } }, fee_pct: 1 });
  const r = evaluate(card, { amount: 1000, category: 'education', mode: 'online' }, TODAY);
  assert.equal(r.exclusion, null);
  near(r.value, 50);
  near(r.feeTotal, 0);
  assert.ok(r.charges[0].conditional);
});

test('card-wide ceiling and below-minimum no-reward', () => {
  const card = structuredClone(cashbackCard);
  card.overall_earn_caps = [{ amount: 1000, unit: 'inr', period: 'statement_cycle' }];
  const r = evaluate(card, { amount: 20000, merchant: 'swiggy', category: 'food_delivery', mode: 'online' }, TODAY);
  near(r.value, 1000);
  assert.ok(r.overallCapHit);
  card.earn_rules[2].below_minimum = 'no_reward';
  const low = evaluate(card, { amount: 50, category: 'other', mode: 'online' }, TODAY);
  near(low.value, 0);
});

test('a portal bonus stacks on the accelerated direct rate, not just the base', () => {
  const card = structuredClone(pointsCard);
  card.earn_rules.push(
    { id: 'hotels10x', label: '10X hotels', match: { categories: ['hotels'] }, rate: { type: 'per_spend', units: 10, per_inr: 200 } },
    { id: 'app_hotels', label: 'App hotel bonus', match: { categories: ['hotels'], via: { type: 'issuer_portal', name: 'App' } }, rate: { type: 'per_spend', units: 40, per_inr: 200 }, includes_base: false, stacks_on: 'direct' },
  );
  const r = evaluate(card, { amount: 2000, category: 'hotels', mode: 'online' }, TODAY);
  near(r.units, 100);
  near(r.viaOptions[0].units, 500);
});

test('a percent rule on a points card is valued in rupees', () => {
  const card = structuredClone(pointsCard);
  card.reward_currency.default_value_inr = 0.25;
  card.earn_rules.push({ id: 'fuel', label: '4% on fuel', match: { merchants: ['hpcl'] }, rate: { type: 'percent', pct: 4 } });
  const r = evaluate(card, { amount: 5000, merchant: 'hpcl', category: 'fuel', mode: 'offline' }, TODAY);
  near(r.value, 200);
});

test('a blanket international exclusion overrides merchant rules', () => {
  const card = structuredClone(cashbackCard);
  card.exclusions.push({ label: 'International spend', match: { all_spend: true, modes: ['international'] } });
  const abroad = evaluate(card, { amount: 2000, merchant: 'swiggy', category: 'food_delivery', mode: 'international' }, TODAY);
  assert.equal(abroad.exclusion.label, 'International spend');
  const home = evaluate(card, { amount: 2000, merchant: 'swiggy', category: 'food_delivery', mode: 'online' }, TODAY);
  near(home.value, 200);
});

test('international spend deducts forex markup with GST; UPI needs a RuPay or UPI-enabled card', () => {
  const card = { ...structuredClone(cashbackCard), fees: { forex_markup_pct: 3.5 }, networks: ['visa'] };
  const abroad = evaluate(card, { amount: 10000, category: 'hotels', mode: 'international' }, TODAY);
  near(abroad.feeTotal, 350 * 1.18);
  near(abroad.net, 100 - 413);
  const upi = evaluate(card, { amount: 1000, category: 'other', mode: 'upi' }, TODAY);
  assert.ok(upi.unusable);
  near(upi.net, 0);
  const rupay = evaluate({ ...card, networks: ['visa', 'rupay'] }, { amount: 1000, category: 'other', mode: 'upi' }, TODAY);
  near(rupay.value, 10);
});

test('a category query surfaces a better merchant-specific rate and ranks by it', () => {
  const merchants = [
    { id: 'swiggy', name: 'Swiggy', category: 'food_delivery' },
    { id: 'zomato', name: 'Zomato', category: 'food_delivery' },
  ];
  const flat = { ...structuredClone(cashbackCard), id: 'flat', name: 'Flat card', earn_rules: [{ id: 'base', label: '6% flat', match: { all_spend: true }, rate: { type: 'percent', pct: 6 } }] };
  const q = { amount: 1000, category: 'food_delivery', merchant: null, mode: 'online' };
  const out = rank([flat, cashbackCard], q, { today: TODAY, merchants });
  assert.equal(out[0].card.id, 'cb');
  assert.equal(out[0].rule.id, 'online'); // general outcome kept: 5%
  assert.deepEqual(out[0].merchantBest.merchants.map((m) => m.id), ['swiggy']);
  near(out[0].merchantBest.result.value, 100);
  assert.equal(out[1].merchantBest, null);
  // Without the vocabulary the flat card wins on the general rate.
  assert.equal(rank([flat, cashbackCard], q, { today: TODAY })[0].card.id, 'flat');
});

test('a bonus without stacks_on sits on the base rate even when the direct rate is higher', () => {
  const card = structuredClone(pointsCard);
  card.earn_rules.push(
    { id: 'hotels10x', label: '10X hotels', match: { categories: ['hotels'] }, rate: { type: 'per_spend', units: 10, per_inr: 200 } },
    { id: 'portal', label: 'Portal bonus', match: { categories: ['hotels'], via: { type: 'issuer_portal', name: 'P' } }, rate: { type: 'per_spend', units: 14, per_inr: 100 }, includes_base: false },
  );
  const r = evaluate(card, { amount: 3000, category: 'hotels', mode: 'online' }, TODAY);
  near(r.viaOptions[0].units, 420 + 100); // 14/100 bonus + base 5/150 on whole blocks
});

test('every matching exclusion must be beaten, not only the most specific', () => {
  const card = structuredClone(cashbackCard);
  card.exclusions = [
    { label: 'Utilities', match: { categories: ['utilities'] } },
    { label: 'International', match: { all_spend: true, modes: ['international'] } },
  ];
  card.earn_rules.push({ id: 'own_app', label: 'Own app', match: { merchants: ['amazon_pay'] }, rate: { type: 'percent', pct: 2 } });
  const home = evaluate(card, { amount: 1000, merchant: 'amazon_pay', category: 'utilities', mode: 'online' }, TODAY);
  near(home.value, 20);
  const abroad = evaluate(card, { amount: 1000, merchant: 'amazon_pay', category: 'utilities', mode: 'international' }, TODAY);
  assert.equal(abroad.exclusion.label, 'International');
});

test('portal routes are offered only for online purchases', () => {
  for (const mode of ['offline', 'upi', 'international']) {
    const r = evaluate(pointsCard, { amount: 15000, category: 'flights', mode }, TODAY);
    assert.equal(r.viaOptions.length, 0, mode);
  }
});

test('"or more" thresholds charge at exactly the threshold', () => {
  const card = structuredClone(cashbackCard);
  card.spend_charges = [{ label: 'Wallet 5,000 or more', match: { categories: ['wallet_load'] }, fee_pct: 1, threshold_inr: 5000, threshold_basis: 'per_transaction', threshold_inclusive: true }];
  near(evaluate(card, { amount: 5000, category: 'wallet_load', mode: 'online' }, TODAY).feeTotal, 50);
  near(evaluate(card, { amount: 4999, category: 'wallet_load', mode: 'online' }, TODAY).feeTotal, 0);
});

test('category exploration: reports worse merchants, skips the catch-all and spend abroad, and equal-rate rules are listed', () => {
  const merchants = [
    { id: 'swiggy', name: 'Swiggy', category: 'food_delivery' },
    { id: 'zomato', name: 'Zomato', category: 'food_delivery' },
    { id: 'cult_fit', name: 'cult.fit', category: 'other' },
  ];
  const card = structuredClone(cashbackCard);
  card.earn_rules.push(
    { id: 'zomato_low', label: 'Zomato carve-out', match: { merchants: ['zomato'] }, rate: { type: 'percent', pct: 0.5 } },
    { id: 'cult', label: 'cult 20%', match: { merchants: ['cult_fit'] }, rate: { type: 'percent', pct: 20 } },
    { id: 'food_member', label: 'Member rate', match: { merchants: ['swiggy'] }, rate: { type: 'percent', pct: 3 } },
  );
  const q = { amount: 1000, category: 'food_delivery', merchant: null, mode: 'online' };
  const [r] = rank([card], q, { today: TODAY, merchants });
  assert.deepEqual(r.merchantWorse.map((w) => w.merchant.id), ['zomato']);
  assert.deepEqual(r.merchantBest.result.alternates.map((a) => a.id), ['food_member']);
  assert.equal(rank([card], { ...q, category: 'other' }, { today: TODAY, merchants })[0].merchantBest, null);
  assert.equal(rank([card], { ...q, mode: 'international' }, { today: TODAY, merchants })[0].merchantBest, null);
});

test('UPI: cards with unverified support rank below verified ones', () => {
  const known = { ...structuredClone(cashbackCard), id: 'known', name: 'Known', networks: ['rupay'] };
  const unknown = { ...structuredClone(cashbackCard), id: 'unknown', name: 'Unknown', networks: [], earn_rules: [{ id: 'base', label: '9%', match: { all_spend: true }, rate: { type: 'percent', pct: 9 } }] };
  const out = rank([unknown, known], { amount: 1000, category: 'other', merchant: null, mode: 'upi' }, { today: TODAY });
  assert.equal(out[0].card.id, 'known');
  assert.ok(out[1].upiUnverified);
});
