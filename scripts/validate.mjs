#!/usr/bin/env node
// Validates every card file against the schema, the shared vocabulary and a few
// consistency rules the schema can't express. Exits non-zero on any error.
import { relative, join } from 'node:path';
import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import { ROOT, readJson, loadVocab, loadCardFiles } from './lib.mjs';

const ajv = new Ajv2020({ allErrors: true, strict: false });
addFormats(ajv);
const validate = ajv.compile(readJson(join(ROOT, 'schema', 'card.schema.json')));

const vocab = loadVocab();
const categoryIds = new Set(vocab.categories.map((c) => c.id));
const merchantIds = new Set(vocab.merchants.map((m) => m.id));
const issuerIds = new Set(vocab.issuers.map((i) => i.id));

let errorCount = 0;
let warnCount = 0;
const seenIds = new Map();

// Vocabulary self-checks
for (const m of vocab.merchants) {
  if (!categoryIds.has(m.category)) {
    console.error(`vocab/merchants.json: merchant "${m.id}" has unknown category "${m.category}"`);
    errorCount++;
  }
}
for (const [name, list] of Object.entries(vocab)) {
  const ids = list.map((x) => x.id);
  const dupes = ids.filter((id, i) => ids.indexOf(id) !== i);
  if (dupes.length) {
    console.error(`vocab/${name}.json: duplicate ids ${[...new Set(dupes)].join(', ')}`);
    errorCount++;
  }
}

function checkMatch(match, where, errors) {
  for (const c of match.categories ?? []) {
    if (!categoryIds.has(c)) errors.push(`${where}: unknown category "${c}" (add it to data/vocab/categories.json)`);
  }
  for (const m of match.merchants ?? []) {
    if (!merchantIds.has(m)) errors.push(`${where}: unknown merchant "${m}" (add it to data/vocab/merchants.json)`);
  }
}

function checkSourceRef(obj, where, sourceCount, errors) {
  if (obj.source !== undefined && obj.source >= sourceCount) {
    errors.push(`${where}: source index ${obj.source} is out of range (${sourceCount} sources)`);
  }
}

const files = loadCardFiles();
for (const { path, issuerDir, fileId, card, error } of files) {
  const rel = relative(ROOT, path);
  const errors = [];
  const warnings = [];

  if (error) {
    errors.push(error);
  } else if (!validate(card)) {
    for (const e of validate.errors) errors.push(`${e.instancePath || '/'} ${e.message}`);
  } else {
    if (card.id !== fileId) errors.push(`id "${card.id}" must equal the file name "${fileId}"`);
    if (card.issuer !== issuerDir) errors.push(`issuer "${card.issuer}" must equal the folder name "${issuerDir}"`);
    if (!issuerIds.has(card.issuer)) errors.push(`unknown issuer "${card.issuer}" (add it to data/vocab/issuers.json)`);
    if (seenIds.has(card.id)) errors.push(`duplicate card id, also in ${seenIds.get(card.id)}`);
    seenIds.set(card.id, rel);
    if (card.cobrand_partner && !merchantIds.has(card.cobrand_partner)) {
      errors.push(`unknown cobrand_partner "${card.cobrand_partner}"`);
    }

    const n = card.sources.length;
    const ruleIds = new Set();
    card.earn_rules.forEach((r, i) => {
      const where = `earn_rules[${i}] (${r.id})`;
      if (ruleIds.has(r.id)) errors.push(`${where}: duplicate rule id`);
      ruleIds.add(r.id);
      checkMatch(r.match, where, errors);
      checkSourceRef(r, where, n, errors);
    });
    card.earn_rules.forEach((r) => {
      for (const cap of r.caps ?? []) {
        for (const other of cap.shared_with ?? []) {
          if (!ruleIds.has(other)) errors.push(`earn rule ${r.id}: cap shared_with unknown rule "${other}"`);
        }
      }
    });
    card.exclusions.forEach((x, i) => {
      checkMatch(x.match, `exclusions[${i}]`, errors);
      checkSourceRef(x, `exclusions[${i}]`, n, errors);
    });
    (card.spend_charges ?? []).forEach((x, i) => {
      checkMatch(x.match, `spend_charges[${i}]`, errors);
      checkSourceRef(x, `spend_charges[${i}]`, n, errors);
    });
    for (const key of ['milestones', 'welcome_benefits', 'renewal_benefits', 'lounge_access', 'other_benefits', 'community_notes', 'overall_earn_caps']) {
      (card[key] ?? []).forEach((x, i) => checkSourceRef(x, `${key}[${i}]`, n, errors));
    }

    if (card.reward_currency.type !== 'none') {
      const base = card.earn_rules.filter((r) => r.match.all_spend && !r.match.modes && !r.match.via);
      if (base.length !== 1) {
        warnings.push(`expected exactly one base earn rule (all_spend, no modes/via), found ${base.length}`);
      }
      if (card.reward_currency.default_value_inr == null) {
        warnings.push('reward_currency.default_value_inr is null, so the calculator cannot value this card');
      }
    }
    if (!card.sources.some((s) => s.kind && s.kind.startsWith('issuer'))) {
      warnings.push('no issuer source listed; figures should be confirmed on the issuer site');
    }
    if (card.last_verified > new Date().toISOString().slice(0, 10)) {
      errors.push(`last_verified ${card.last_verified} is in the future`);
    }
  }

  for (const w of warnings) console.warn(`warn  ${rel}: ${w}`);
  for (const e of errors) console.error(`ERROR ${rel}: ${e}`);
  errorCount += errors.length;
  warnCount += warnings.length;
}

console.log(`\n${files.length} card file(s) checked: ${errorCount} error(s), ${warnCount} warning(s)`);
process.exit(errorCount ? 1 : 0);
