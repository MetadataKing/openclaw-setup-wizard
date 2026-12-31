import { freemem, totalmem } from 'node:os';
import { lstat, statfs } from 'node:fs/promises';
import { join } from 'node:path';
import { safeResolve, plainParents } from './paths.js';
import { finding } from './config.js';
const GiB = 1073741824;
const gib = n => Number((Number(n) / GiB).toFixed(2));

export async function resources(workspace, adapters = {}) {
  const out = [];
  try {
    const total = (adapters.totalmem ?? totalmem)(), free = (adapters.freemem ?? freemem)();
    if (!Number.isFinite(total) || !Number.isFinite(free) || total <= 0 || free < 0 || free > total) throw Error();
    out.push(finding('RAM_SNAPSHOT', free < 4 * GiB ? 'warn' : 'pass',
      `OS-reported memory: ${gib(free)} GiB available of ${gib(total)} GiB total.`,
      '4 GiB is a planning warning, not a model minimum. Snapshot may not reflect container limits or usable model memory.'));
  } catch { out.push(finding('RAM_SNAPSHOT', 'unknown', 'OS memory snapshot unavailable.')); }
  if (!workspace) return [...out, finding('STORAGE_SNAPSHOT', 'skip', 'No workspace directory nominated; free storage not measured.')];
  try {
    const dir = safeResolve(workspace);
    const lookup = adapters.lstat ?? lstat;
    if (!await plainParents(join(dir, '.wizard-path-check'), { lstat: lookup })) throw Error();
    const entry = await lookup(dir);
    if (!entry.isDirectory() || entry.isSymbolicLink()) throw Error();
    const stats = await (adapters.statfs ?? statfs)(dir, { bigint: true });
    if (typeof stats.bavail !== 'bigint' || typeof stats.bsize !== 'bigint' || stats.bavail < 0n || stats.bsize <= 0n) throw Error();
    const free = stats.bavail * stats.bsize;
    if (!Number.isFinite(gib(free))) throw Error();
    out.push(finding('STORAGE_SNAPSHOT', free < 5n * BigInt(GiB) ? 'warn' : 'pass',
      `Workspace filesystem: approximately ${gib(free)} GiB available.`,
      '5 GiB is an advisory warning only; model size, quotas and temporary storage can require substantially more. No allocation was attempted.'));
  } catch { out.push(finding('STORAGE_SNAPSHOT', 'unknown', 'Workspace storage could not be safely measured.')); }
  return out;
}
