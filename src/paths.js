// Pure platform-specific path checks, plus conservative parent-directory validation.
import { win32, posix } from 'node:path';
import { release } from 'node:os';
import { lstat } from 'node:fs/promises';

export const isWsl = (platform = process.platform, kernel = release()) =>
  platform === 'linux' && /microsoft|wsl/i.test(kernel);
export const isUncOrDevicePath = p => typeof p === 'string' && /^[\\/]{2}/.test(p);
const reserved = /^(?:CON|PRN|AUX|NUL|CONIN\$|CONOUT\$|COM[1-9¹²³]|LPT[1-9¹²³])(?:\.|$)/i;

export function unsafePath(p, platform = process.platform, kernel = release()) {
  if (typeof p !== 'string' || !p || p.length > 4096 || /[\x00-\x1f]/.test(p) || isUncOrDevicePath(p)) return true;
  if (platform === 'win32') {
    if (/^[\\/]/.test(p) || /^[a-z]:(?![\\/])/i.test(p)) return true;
    const tail = p.replace(/^[a-z]:[\\/]/i, '');
    if (/[<>:"|?*]/.test(tail)) return true; // includes NTFS alternate data streams
    return tail.split(/[\\/]/).some(part => part !== '.' && part !== '..' &&
      (/[. ]$/.test(part) || reserved.test(part.replace(/ +(?=\.|$)/g, ''))));
  }
  if (/^[a-z]:/i.test(p) || p.includes('\\')) return true; // do not reinterpret Windows paths as POSIX files
  if (isWsl(platform, kernel) && /^\/mnt\/(?:[a-z]|wsl|wslg)(?:\/|$)/i.test(posix.normalize(p))) return true;
  return false;
}

export function safeResolve(p, opts = {}) {
  const platform = opts.platform ?? process.platform, kernel = opts.kernel ?? release();
  const path = platform === 'win32' ? win32 : posix;
  if (unsafePath(p, platform, kernel)) throw Error('Unsupported path');
  const resolved = opts.cwd === undefined ? path.resolve(p) : path.resolve(opts.cwd, p);
  if (unsafePath(resolved, platform, kernel)) throw Error('Unsupported path');
  return resolved;
}
export function samePath(a, b, platform = process.platform) {
  return platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;
}
export async function plainParents(p, opts = {}) {
  const platform = opts.platform ?? process.platform;
  const path = platform === 'win32' ? win32 : posix;
  const lookup = opts.lstat ?? lstat;
  const parents = [];
  let current = path.dirname(safeResolve(p, opts));
  while (true) {
    if (parents.length >= 64) return false;
    parents.unshift(current);
    const next = path.dirname(current);
    if (next === current) break;
    current = next;
  }
  for (const item of parents) {
    const info = await lookup(item);
    if (info.isSymbolicLink() || !info.isDirectory()) return false;
  }
  return true;
}
