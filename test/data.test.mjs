// Invariants over the real card files, so a bad data edit can't produce nonsense results.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { evaluate, rank } from '../site/engine.js';
import { loadCardFiles, loadVocab } from '../scripts/lib.mjs';

const cards = loadCardFiles().map((f) => f.card);
const vocab = loadVocab();
const TODAY = new Date().toISOString().slice(0, 10);
const MODES = ['online', 'offline', 'upi', 'international'];
const AMOUNTS = [50, 999, 5000, 60000, 500000];

test('every result is finite and a direct purchase never returns an implausible share', () => {
  for (const card of cards) {
    for (const cat of vocab.categories) {
      for (const mode of MODES) {
        for (const amount of AMOUNTS) {
          const r = evaluate(card, { amount, category: cat.id, merchant: null, mode }, TODAY);
          const where = `${card.id} ${cat.id} ${mode} ${amount}`;
          assert.ok(Number.isFinite(r.net) && Number.isFinite(r.value) && Number.isFinite(r.feeTotal), where);
          assert.ok(r.value >= 0 && r.feeTotal >= 0, where);
          // Anything above 30% back on a direct purchase is almost certainly a data error.
          assert.ok(r.value / amount <= 0.3, `${where}: ${((r.value / amount) * 100).toFixed(1)}% back`);
        }
      }
    }
  }
});

test('every merchant query resolves and ranking is stable', () => {
  for (const m of vocab.merchants) {
    const out = rank(cards, { amount: 5000, category: m.category, merchant: m.id, mode: 'online' }, { today: TODAY, merchants: vocab.merchants });
    assert.equal(out.length, cards.length);
    for (let i = 1; i < out.length; i++) assert.ok(out[i - 1].score >= out[i].score, m.id);
  }
});

test('every card has a base rule or no rewards programme', () => {
  for (const card of cards) {
    if (card.reward_currency.type === 'none') continue;
    const base = card.earn_rules.filter((r) => r.match.all_spend && !r.match.modes && !r.match.via);
    assert.equal(base.length, 1, card.id);
  }
});
