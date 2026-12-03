import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, dirname, basename } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const CARDS_DIR = join(ROOT, 'data', 'cards');

export const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'));

export function loadVocab() {
  const dir = join(ROOT, 'data', 'vocab');
  return {
    categories: readJson(join(dir, 'categories.json')),
    merchants: readJson(join(dir, 'merchants.json')),
    issuers: readJson(join(dir, 'issuers.json')),
  };
}

/** Every card file as { path, issuerDir, fileId, card | error }. */
export function loadCardFiles() {
  const out = [];
  for (const issuerDir of readdirSync(CARDS_DIR).sort()) {
    const dir = join(CARDS_DIR, issuerDir);
    if (!statSync(dir).isDirectory()) continue;
    for (const file of readdirSync(dir).sort()) {
      if (!file.endsWith('.json')) continue;
      const path = join(dir, file);
      const entry = { path, issuerDir, fileId: basename(file, '.json') };
      try {
        entry.card = readJson(path);
      } catch (e) {
        entry.error = `invalid JSON: ${e.message}`;
      }
      out.push(entry);
    }
  }
  return out;
}
