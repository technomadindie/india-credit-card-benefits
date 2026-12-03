#!/usr/bin/env node
// Appends a merchant to data/vocab/merchants.json, one object per line.
// Usage: node scripts/add-merchant.mjs <id> "<Display name>" <category-id>
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from './lib.mjs';

const [id, name, category] = process.argv.slice(2);
if (!id || !name || !category) {
  console.error('Usage: node scripts/add-merchant.mjs <id> "<Display name>" <category-id>');
  process.exit(1);
}
if (!/^[a-z0-9_]+$/.test(id)) {
  console.error('id must be lowercase letters, digits and underscores');
  process.exit(1);
}
const vocab = join(ROOT, 'data', 'vocab');
const categories = JSON.parse(readFileSync(join(vocab, 'categories.json'), 'utf8'));
if (!categories.some((c) => c.id === category)) {
  console.error(`Unknown category "${category}". See data/vocab/categories.json`);
  process.exit(1);
}
const path = join(vocab, 'merchants.json');
const merchants = JSON.parse(readFileSync(path, 'utf8'));
const existing = merchants.find((m) => m.id === id);
if (existing) {
  console.log(`"${id}" already exists as "${existing.name}" (${existing.category}); nothing changed`);
  process.exit(0);
}
merchants.push({ id, name, category });
writeFileSync(path, '[\n' + merchants.map((m) => '  ' + JSON.stringify(m)).join(',\n') + '\n]\n');
console.log(`Added ${id}`);
