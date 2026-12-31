/** Original, bounded JSON5 reader for configuration; no evaluation/imports.
 * Ambiguous duplicate keys and non-finite configuration numbers are rejected.
 * Syntax errors deliberately contain no input excerpts or values.
 */
export function parseConfigJson5(source) {
  if (typeof source !== 'string' || source.length > 1024 * 1024) throw new SyntaxError('Unsupported configuration');
  let i = 0, nodes = 0;
  const fail = () => { throw new SyntaxError('Unsupported configuration syntax'); };
  const peek = () => source[i];
  const consume = (c) => { if (peek() === c) { i++; return true; } return false; };
  const need = c => { if (!consume(c)) fail(); };
  const whitespace = /[\u0009\u000b\u000c\u0020\u00a0\ufeff\p{Zs}\r\n\u2028\u2029]/u;
  const line = /[\r\n\u2028\u2029]/u;
  const identifierStart = /[$_\p{ID_Start}]/u;
  const identifierPart = /[$_\u200c\u200d\p{ID_Continue}]/u;
  function skip() {
    while (i < source.length) {
      if (whitespace.test(peek())) { i++; continue; }
      if (source.startsWith('//', i)) {
        i += 2; while (i < source.length && !line.test(peek())) i++; continue;
      }
      if (source.startsWith('/*', i)) {
        const end = source.indexOf('*/', i + 2); if (end === -1) fail(); i = end + 2; continue;
      }
      break;
    }
  }
  function hex(n) {
    const h = source.slice(i, i + n);
    if (h.length !== n || !/^[0-9a-f]+$/i.test(h)) fail();
    i += n; return String.fromCharCode(Number.parseInt(h, 16));
  }
  function string() {
    const quote = source[i++]; let result = '';
    while (i < source.length) {
      const c = source[i++];
      if (c === quote) return result;
      if (c === '\r' || c === '\n') fail();
      if (c !== '\\') { result += c; continue; }
      if (i >= source.length) fail();
      const esc = source[i++];
      if (line.test(esc)) { if (esc === '\r' && peek() === '\n') i++; continue; }
      if (esc === 'u') { result += hex(4); continue; }
      if (esc === 'x') { result += hex(2); continue; }
      if (esc === '0') { if (i < source.length && /[0-9]/.test(peek())) fail(); result += '\0'; continue; }
      if (/[1-9]/.test(esc)) fail();
      const map = { b: '\b', f: '\f', n: '\n', r: '\r', t: '\t', v: '\v' };
      result += Object.hasOwn(map, esc) ? map[esc] : esc;
    }
    fail();
  }
  function codepoint() {
    if (source.startsWith('\\u', i)) { i += 2; return hex(4); }
    const cp = source.codePointAt(i);
    if (cp === undefined) return '';
    const c = String.fromCodePoint(cp); i += c.length; return c;
  }
  function key() {
    if (peek() === '"' || peek() === "'") return string();
    let result = '';
    let c = codepoint();
    if (!c || !identifierStart.test(c)) fail();
    result += c;
    while (i < source.length) {
      const next = i; c = codepoint();
      if (!c || !identifierPart.test(c)) { i = next; break; }
      result += c;
    }
    return result;
  }
  function value(depth) {
    if (depth > 64 || ++nodes > 50000) fail();
    skip(); const c = peek();
    if (c === '"' || c === "'") return string();
    if (consume('{')) {
      const result = Object.create(null);
      skip(); if (consume('}')) return result;
      while (true) {
        skip(); const name = key();
        if (Object.hasOwn(result, name)) fail();
        skip(); need(':'); result[name] = value(depth + 1);
        skip(); if (consume('}')) return result;
        need(','); skip(); if (consume('}')) return result;
      }
    }
    if (consume('[')) {
      const result = [];
      skip(); if (consume(']')) return result;
      while (true) {
        result.push(value(depth + 1)); skip(); if (consume(']')) return result;
        need(','); skip(); if (consume(']')) return result;
      }
    }
    for (const [token, v] of [['true', true], ['false', false], ['null', null]]) {
      if (source.startsWith(token, i)) { i += token.length; return v; }
    }
    // Sticky regex avoids slicing the remaining input for every numeric value.
    const pattern = /[+-]?(?:0[xX][0-9a-fA-F]+|(?:(?:0|[1-9][0-9]*)(?:\.[0-9]*)?|\.[0-9]+)(?:[eE][+-]?[0-9]+)?|Infinity|NaN)/y;
    pattern.lastIndex = i; const m = pattern.exec(source);
    if (!m) fail();
    i = pattern.lastIndex;
    const token = m[0];
    const n = /^[+-]?0x/i.test(token)
      ? (token[0] === '-' ? -1 : 1) * Number(token.replace(/^[+-]/, ''))
      : Number(token);
    if (!Number.isFinite(n)) fail();
    return n;
  }
  const result = value(0); skip(); if (i !== source.length) fail();
  return result;
}
