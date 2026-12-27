// Copies HeadTTS runtime modules into public/ so they are served as plain ESM.
// HeadTTS's worker dynamically imports "./language-<lang>.mjs" (a computed
// path) and imports transformers.js from a CDN at runtime, so bundling it
// would break those relative imports. Serving the files verbatim keeps the
// upstream module layout intact.
import { existsSync, mkdirSync, cpSync, copyFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(fileURLToPath(import.meta.url));
const src = join(root, '..', 'node_modules', '@met4citizen', 'headtts');
const dst = join(root, '..', 'public', 'headtts');

if (!existsSync(src)) {
  console.log('[sync-headtts] headtts not installed — skipping');
  process.exit(0);
}

mkdirSync(dst, { recursive: true });
cpSync(join(src, 'modules'), join(dst, 'modules'), { recursive: true });
cpSync(join(src, 'dictionaries'), join(dst, 'dictionaries'), { recursive: true });
copyFileSync(join(src, 'LICENSE'), join(dst, 'LICENSE'));
console.log('[sync-headtts] copied modules + dictionaries ->', dst);
