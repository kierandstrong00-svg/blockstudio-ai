// CI build entry point for Cloudflare Pages / Workers Builds.
//
// Why this exists: the app lives in apps/proof, but the hosting UI may be
// configured with a blank Root directory or with Root directory = apps/proof.
// A literal `cd apps/proof && ...` build command breaks in the second case
// (apps/proof/apps/proof does not exist). This script resolves paths from its
// own location, so it works regardless of the working directory, and it mirrors
// the output to ./dist so the same "dist" output directory is correct in both
// configurations.
//
// It also fails with an explicit message if the checked-out branch has no app,
// which is what happens when the production branch is left as `main`.

import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const app = join(root, 'apps', 'proof');

function fail(message) {
  console.error(`\n[ci-build] ${message}\n`);
  process.exit(1);
}

if (!existsSync(join(app, 'package.json'))) {
  fail(
    [
      'apps/proof/package.json was not found in this checkout.',
      '',
      `Checked out at: ${root}`,
      '',
      'This almost always means the host is building the wrong branch.',
      '`main` contains only a README; the application lives on',
      '`arena/fe274760-blockstudio-ai`.',
      'Set that branch as the production branch in the Pages/Workers project.',
    ].join('\n'),
  );
}

const run = (command, args, cwd) => {
  console.log(`\n[ci-build] ${command} ${args.join(' ')}  (in ${cwd})`);
  execFileSync(command, args, { cwd, stdio: 'inherit', env: process.env });
};

run('npm', ['ci', '--no-audit', '--no-fund'], app);
run('npm', ['run', 'build'], app);

const built = join(app, 'dist');
if (!existsSync(built)) fail('the app build finished but produced no dist/ directory');

const mirror = join(root, 'dist');
rmSync(mirror, { recursive: true, force: true });
cpSync(built, mirror, { recursive: true });

console.log(`\n[ci-build] done. Output: ${built}`);
console.log(`[ci-build] mirrored to repo-root dist for a blank Root directory: ${mirror}`);
