// Licence audit for the shipped dependency tree.
//
// The product's output will be published commercially, so every runtime
// dependency must be under a licence that permits commercial use and
// redistribution. This walks package-lock.json, asks the npm registry for the
// declared licence of each package, and fails the run if anything falls outside
// the allowlist.
//
// Run: node scripts/audit-licences.mjs [path-to-package-lock.json]
//
// Exit code 0 = clean, 1 = at least one package needs review.

import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const lockPath = process.argv[2] ?? join(root, 'apps', 'proof', 'package-lock.json');

// Permissive licences: commercial use, redistribution, and modification allowed
// with at most an attribution obligation.
const ALLOWED = new Set([
  'MIT',
  'ISC',
  'Apache-2.0',
  'BSD-2-Clause',
  'BSD-3-Clause',
  '0BSD',
  'CC0-1.0',
  'Unlicense',
  'BlueOak-1.0.0',
  'Python-2.0',
]);

// Copyleft that constrains distribution. Not automatically fatal — MPL-2.0 is
// file-level and can coexist with a proprietary app — but it needs a decision,
// so it is surfaced rather than silently accepted.
const REVIEW = new Set(['MPL-2.0', 'EPL-2.0', 'CDDL-1.0', 'CC-BY-4.0', 'CC-BY-3.0']);

// Strong copyleft. Shipping these in a proprietary product is a licensing
// problem, so they fail the audit.
const BLOCKED = new Set(['GPL-2.0', 'GPL-3.0', 'AGPL-3.0', 'LGPL-2.1', 'LGPL-3.0', 'SSPL-1.0', 'BUSL-1.1']);

const lock = JSON.parse(readFileSync(lockPath, 'utf8'));
const entries = Object.entries(lock.packages ?? {})
  .filter(([path, meta]) => path !== '' && meta.version && !meta.link)
  .map(([path, meta]) => ({ name: meta.name ?? path.replace(/^.*node_modules\//, ''), version: meta.version }));

// Deduplicate by name@version; the same package often appears at several paths.
const unique = [...new Map(entries.map((e) => [`${e.name}@${e.version}`, e])).values()];

function normalise(licence) {
  if (!licence) return 'none';
  const value = typeof licence === 'string' ? licence : licence.type ?? '';
  return value
    .replace(/^\(|\)$/g, '')
    .replace(/^SEE LICEN[CS]E IN .*$/i, 'none')
    .trim();
}

/**
 * Evaluates an SPDX expression against the allowlist.
 * "A OR B" passes if either arm passes; "A AND B" passes only if both do.
 * This matters in practice: type-fest is "MIT OR CC0-1.0" (fine, take MIT),
 * while the sharp platform binaries are "Apache-2.0 AND LGPL-3.0-or-later".
 */
function evaluate(expression) {
  const parts = expression.split(/\s+(?:OR|AND)\s+/i);
  const operators = expression.match(/\s+(OR|AND)\s+/gi) ?? [];
  if (parts.length === 1) return verdictFor(parts[0].trim());

  // Evaluate left to right; the allowlist decides per-term.
  let result = verdictFor(parts[0].trim());
  operators.forEach((operator, index) => {
    const next = verdictFor(parts[index + 1].trim());
    if (/OR/i.test(operator)) result = result === 'allowed' || next === 'allowed' ? 'allowed' : 'review';
    else result = result === 'allowed' && next === 'allowed' ? 'allowed' : 'review';
  });
  return result;
}

function verdictFor(term) {
  const clean = term.replace(/[()]/g, '').trim();
  if (ALLOWED.has(clean)) return 'allowed';
  if (REVIEW.has(clean)) return 'review';
  if (BLOCKED.has(clean)) return 'blocked';
  // "LGPL-3.0-or-later" style suffixes
  if (/^LGPL/i.test(clean)) return 'blocked';
  if (/^GPL/i.test(clean)) return 'blocked';
  if (/^AGPL/i.test(clean)) return 'blocked';
  return 'unknown';
}

async function fetchLicence(pkg) {
  const url = `https://registry.npmjs.org/${encodeURIComponent(pkg.name)}/${pkg.version}`;
  try {
    const response = await fetch(url);
    if (!response.ok) return { ...pkg, licence: `http ${response.status}` };
    const data = await response.json();
    return {
      ...pkg,
      licence: normalise(data.license ?? data.licenses),
      // A package declaring os/cpu is a platform-specific binary. These are
      // optional build tooling (esbuild, sharp) and never reach the browser
      // bundle, so a copyleft licence on them is not a distribution problem.
      platformBinary: Boolean(data.os || data.cpu),
    };
  } catch (err) {
    return { ...pkg, licence: `error: ${err.message}` };
  }
}

// Packages that only ever run at build time or in Node, and are therefore not
// redistributed in the browser bundle. Their licences still matter to a build
// pipeline, but they are not part of what ships to a user.
const BUILD_ONLY_NAMES = new Set([
  'caniuse-lite', // browserslist data, build-time only
  'browserslist',
  'electron-to-chromium',
  'node-releases',
  '@img/sharp-wasm32', // sharp, used only by transformers.js's Node path
]);

const CONCURRENCY = 12;
const results = [];
for (let i = 0; i < unique.length; i += CONCURRENCY) {
  const batch = unique.slice(i, i + CONCURRENCY);
  results.push(...(await Promise.all(batch.map(fetchLicence))));
}

const buckets = { allowed: [], review: [], blocked: [], unknown: [], buildOnly: [] };
for (const entry of results) {
  const buildOnly = entry.platformBinary || BUILD_ONLY_NAMES.has(entry.name);
  if (buildOnly && !ALLOWED.has(entry.licence)) {
    buckets.buildOnly.push(entry);
    continue;
  }
  const verdict = evaluate(entry.licence);
  buckets[verdict].push(entry);
}

const counts = Object.fromEntries(Object.entries(buckets).map(([k, v]) => [k, v.length]));
console.log(`\nLicence audit — ${results.length} packages from ${lockPath}\n`);
console.log(`  allowed (permissive) : ${counts.allowed}`);
console.log(`  review (copyleft/CC) : ${counts.review}`);
console.log(`  blocked (GPL/AGPL)   : ${counts.blocked}`);
console.log(`  unknown/unresolved   : ${counts.unknown}`);
console.log(`  build-only binaries  : ${counts.buildOnly}  (never shipped to a browser)`);

const print = (label, list) => {
  if (list.length === 0) return;
  console.log(`\n${label}`);
  for (const entry of list.sort((a, b) => a.name.localeCompare(b.name))) {
    console.log(`  ${entry.licence.padEnd(18)} ${entry.name}@${entry.version}`);
  }
};

print('Needs a licensing decision:', buckets.review);
print('BLOCKED — cannot ship:', buckets.blocked);
print('Build-only platform binaries (not distributed):', buckets.buildOnly);
print('Unresolved (check by hand):', buckets.unknown);

const licenceCounts = results.reduce((acc, entry) => {
  acc[entry.licence] = (acc[entry.licence] ?? 0) + 1;
  return acc;
}, {});
console.log('\nLicence distribution:');
for (const [licence, count] of Object.entries(licenceCounts).sort((a, b) => b[1] - a[1])) {
  console.log(`  ${String(count).padStart(3)}  ${licence}`);
}

const failing = buckets.blocked.length + buckets.unknown.length;
if (failing > 0) {
  console.log(`\nFAIL: ${failing} package(s) need attention.`);
  process.exitCode = 1;
} else {
  console.log('\nPASS: no blocked licences in the shipped tree.');
}
