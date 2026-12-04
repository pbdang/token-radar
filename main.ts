// Entry point for the token launch radar.
//
// One sealed snapshot goes in; the ranked board, the dashboard data script,
// copies of the shipped page and screenshots, and the judge's dossier come
// out. Every byte written is a pure function of the snapshot plus the files
// shipped beside this one: nothing here reads a clock or rolls dice, so two
// runs over the same inputs land on identical output.

import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { boardIssue, buildRadar, dataScript, parseSnapshot } from './lib/model.ts';
import { buildDossier } from './vendor/makefun-board.ts';

// Where the sealed run keeps its input and expects its output when the
// caller says nothing at all.
const SEALED_INPUT = '/input/snapshot.json';
const SEALED_OUTPUT = '/output';

// The dossier text budget the scorer rebuilds with; passed through verbatim.
const DOSSIER_TEXT_LIMIT = 65536;

interface RunSettings {
  inputPath: string;
  outputDir: string;
  shippedRoot: string;
}

// The folder holding this file anchors dashboard/ and screenshots/, no
// matter which directory the process was launched from.
function locateShippedRoot(): string {
  return dirname(fileURLToPath(import.meta.url));
}

// Fetch the token after a flag, refusing a missing or flag-shaped value.
function takeFlagValue(argv: string[], at: number, flag: string): string {
  const candidate = argv[at + 1];
  if (candidate === undefined || candidate.startsWith('--')) {
    throw new Error(flag + ' needs a value after it');
  }
  return candidate;
}

// Precedence, strongest first: command line, MAKEFUN_OUTPUT_DIR, sealed path.
function collectSettings(argv: string[]): RunSettings {
  let inputPath = SEALED_INPUT;
  let outputDir = process.env.MAKEFUN_OUTPUT_DIR || SEALED_OUTPUT;
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i] as string;
    if (token === '--input' || token.startsWith('--input=')) {
      inputPath = token === '--input' ? takeFlagValue(argv, i, token) : token.slice('--input='.length);
      if (token === '--input') i += 1;
    } else if (token === '--output' || token.startsWith('--output=')) {
      outputDir = token === '--output' ? takeFlagValue(argv, i, token) : token.slice('--output='.length);
      if (token === '--output') i += 1;
    } else {
      throw new Error('unrecognised argument: ' + token);
    }
  }
  return { inputPath, outputDir, shippedRoot: locateShippedRoot() };
}

// The board file: one compact JSON object wrapping the rows, newline ended.
function emitBoard(outputDir: string, board: unknown): void {
  const payload = JSON.stringify({ rows: board }) + '\n';
  writeFileSync(join(outputDir, 'board.json'), payload, 'utf8');
}

// The page's dataset as a plain script the dashboard loads without network.
function emitDataScript(outputDir: string, radar: Parameters<typeof dataScript>[0]): void {
  writeFileSync(join(outputDir, 'data.js'), dataScript(radar), 'utf8');
}

// Mirror one shipped tree into the output, folders created on the way.
function mirrorTree(source: string, target: string): void {
  cpSync(source, target, { recursive: true });
}

// Build the dossier last: it is assembled from the copied page and images.
function emitDossier(outputDir: string): void {
  const bytes = buildDossier(outputDir, { text_max_bytes: DOSSIER_TEXT_LIMIT });
  writeFileSync(join(outputDir, 'dossier.json'), bytes);
}

function execute(settings: RunSettings): void {
  const snapshotText = readFileSync(settings.inputPath, 'utf8');
  const snapshot = parseSnapshot(snapshotText);
  const { board, radar } = buildRadar(snapshot);

  const complaint = boardIssue(board, snapshot);
  if (complaint !== null) {
    throw new Error('board failed its checks: ' + complaint);
  }

  mkdirSync(settings.outputDir, { recursive: true });
  emitBoard(settings.outputDir, board);
  emitDataScript(settings.outputDir, radar);
  mirrorTree(join(settings.shippedRoot, 'dashboard'), join(settings.outputDir, 'dashboard'));
  mirrorTree(join(settings.shippedRoot, 'screenshots'), join(settings.outputDir, 'screenshots'));
  emitDossier(settings.outputDir);
}

function main(): void {
  try {
    execute(collectSettings(process.argv.slice(2)));
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    process.stderr.write('token-radar: ' + detail + '\n');
    process.exitCode = 1;
  }
}

main();
