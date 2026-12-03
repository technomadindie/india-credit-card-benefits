#!/usr/bin/env node
// Bundles all card files and the vocabulary into one JSON file for the site.
import { writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT, loadVocab, loadCardFiles } from './lib.mjs';

const files = loadCardFiles();
const broken = files.filter((f) => f.error);
if (broken.length) {
  for (const f of broken) console.error(`${f.path}: ${f.error}`);
  process.exit(1);
}

const cards = files.map(({ card }) => {
  const { $schema, ...rest } = card;
  return rest;
});

const outDir = join(ROOT, 'site', 'data');
mkdirSync(outDir, { recursive: true });
const bundle = {
  generated: new Date().toISOString().slice(0, 10),
  vocab: loadVocab(),
  cards,
};
writeFileSync(join(outDir, 'cards.json'), JSON.stringify(bundle));
console.log(`site/data/cards.json: ${cards.length} card(s)`);
