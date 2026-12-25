#!/usr/bin/env node
/**
 * Stages a handoff for the next session that starts in a directory.
 *
 *   stage-handoff.mjs <directory>  < {"additionalContext": "...", "initialUserMessage": "..."}
 *
 * Prints the file it wrote. A handoff already staged for the same directory is replaced.
 */
import { mkdir, rename, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
  candidateFiles,
  hashFile,
  resolveDir,
  slugFile,
  stagedFor,
  stagingDir,
} from '../hooks/staged-files.mjs';

const FIELDS = ['additionalContext', 'initialUserMessage'];

async function main() {
  const dir = process.argv[2];
  if (!dir || !path.isAbsolute(dir)) {
    throw new Error('usage: stage-handoff.mjs <absolute directory>, with the handoff JSON on stdin');
  }
  const handoff = parse(await readStdin());

  const cwd = await resolveDir(dir);
  const slug = slugFile(path.resolve(dir));
  const file = (await stagedFor(slug, cwd)) === 'another' ? hashFile(cwd) : slug;

  await mkdir(stagingDir(), { recursive: true });
  // Renamed into place so that a session starting now never reads half a file.
  const partial = `${file}.partial-${process.pid}`;
  await writeFile(partial, `${JSON.stringify({ cwd, ...handoff }, null, 2)}\n`);
  await rename(partial, file);

  // An earlier one under another name is stale, and a hook that reads both would replay it.
  for (const other of await candidateFiles(dir)) {
    if (other !== file && (await stagedFor(other, cwd)) === 'us') await unlink(other).catch(() => {});
  }
  console.log(file);
}

async function readStdin() {
  const chunks = [];
  for await (const c of process.stdin) chunks.push(c);
  return Buffer.concat(chunks).toString('utf8');
}

/** The two fields the hook delivers, or an error naming what is wrong with them. */
function parse(text) {
  const data = JSON.parse(text);
  const handoff = {};
  for (const field of FIELDS) {
    if (data?.[field] === undefined) continue;
    if (typeof data[field] !== 'string') throw new Error(`${field} must be a string`);
    handoff[field] = data[field];
  }
  if (!Object.values(handoff).some(Boolean)) {
    throw new Error(`nothing to stage: give ${FIELDS.join(' or ')}`);
  }
  return handoff;
}

main().catch((e) => {
  console.error(`stage-handoff: ${e.message}`);
  process.exit(1);
});
