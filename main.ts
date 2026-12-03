// Token Radar entry, model radar-2 (Node 22, standard library only).
//
// Run it from the repository root:
//   mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input ../input/snapshot.json
//
// What it does, in order: read the sealed snapshot, score every pre-token protocol with the
// category-multiple model in lib/model.ts, refuse a board the gate would refuse, then write
// board.json and data.js, copy this repository's dashboard/ and screenshots/ into the output,
// and finish with dossier.json from the vendored make.fun library. The grader runs the same
// program twice in a sandbox with no network; the output must be byte-identical both times, so
// nothing here reads the clock, the environment or the network, and every sort has a slug
// tie-break.

import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { boardIssue, buildRadar, dataScript, parseSnapshot } from './lib/model.ts';
import { buildDossier } from './vendor/makefun-board.ts';

const ROOT = fileURLToPath(new URL('.', import.meta.url));
const TEXT_CAP = 65_536;

function flagValue(name: string, fallback: string): string {
  const i = process.argv.indexOf(`--${name}`);
  if (i >= 0 && i + 1 < process.argv.length) return process.argv[i + 1]!;
  const eq = process.argv.find((a) => a.startsWith(`--${name}=`));
  return eq === undefined ? fallback : eq.slice(name.length + 3);
}

function snapshotPath(): string {
  const given = flagValue('input', '/input');
  return given.endsWith('.json') ? given : join(given, 'snapshot.json');
}

function outputDir(): string {
  return flagValue('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');
}

/** Copy a directory's regular files, skipping dotfiles, and return the names copied. */
function copyDir(from: string, to: string): string[] {
  if (!existsSync(from)) return [];
  mkdirSync(to, { recursive: true });
  const names: string[] = [];
  for (const name of readdirSync(from)) {
    if (name.startsWith('.')) continue;
    const src = join(from, name);
    if (!statSync(src).isFile()) continue;
    copyFileSync(src, join(to, name));
    names.push(name);
  }
  return names;
}

function main(): void {
  const input = snapshotPath();
  if (!existsSync(input)) {
    process.stderr.write(`token radar: no snapshot at ${input}\n`);
    process.exit(2);
  }
  const out = outputDir();
  const snapshot = parseSnapshot(readFileSync(input, 'utf8'));
  const { board, radar } = buildRadar(snapshot);

  const problem = boardIssue(board, snapshot);
  if (problem !== null) {
    process.stderr.write(`token radar: refusing to write a board the gate would refuse: ${problem}\n`);
    process.exit(1);
  }

  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, 'board.json'), `${JSON.stringify({ rows: board })}\n`);
  writeFileSync(join(out, 'data.js'), dataScript(radar));

  const pageFiles = copyDir(join(ROOT, 'dashboard'), join(out, 'dashboard'));
  if (pageFiles.length < 3) {
    process.stderr.write(`token radar: dashboard/ holds ${pageFiles.length} files, expected index.html, app.css and app.js\n`);
    process.exit(1);
  }
  const shots = copyDir(join(ROOT, 'screenshots'), join(out, 'screenshots'));
  if (shots.length < 3 || shots.length > 4) {
    process.stderr.write(`token radar: screenshots/ holds ${shots.length} images, hand in 3 or 4\n`);
    process.exit(1);
  }
  const badName = shots.find((n) => !/^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/.test(n));
  if (badName !== undefined) {
    process.stderr.write(`token radar: screenshots/${badName} is not a plain dossier image name\n`);
    process.exit(1);
  }

  writeFileSync(
    join(out, 'dossier.json'),
    buildDossier(out, {
      text_max_bytes: TEXT_CAP,
      screenshots: { max: 4, max_bytes: 524_288 },
      dashboard: { max_files: 400, max_bytes: 4_194_304 },
    }),
  );

  process.stdout.write(
    `token radar radar-2: ${snapshot.protocols.length} protocols, ${snapshot.watchlist.length} on the watchlist, ${board.length} rows scored (${radar.early_size} early, ${radar.live_size} live set aside)\n` +
      `token radar radar-2: wrote ${join(out, 'board.json')}, ${join(out, 'data.js')}, dashboard (${pageFiles.length} files), screenshots (${shots.length} images), ${join(out, 'dossier.json')}\n`,
  );
}

main();
