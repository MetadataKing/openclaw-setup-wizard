import { request as httpRequest } from 'node:http';
import { finding } from './config.js';
import { checkReadiness } from './readiness.js';
import { isWsl } from './paths.js';

const MAX_RESPONSE_BYTES = 256 * 1024;
const DEADLINE_MS = 2000;
const ALLOWED = new Set(['/api/tags', '/api/ps']);

// Fixed loopback GETs only; no redirect, external endpoint, auth, inference or shell.
export function getLocalModelList(path, request = httpRequest) {
  if (!ALLOWED.has(path)) return Promise.resolve({ kind: 'unknown' });
  return new Promise((resolve) => {
    let req, settled = false, timer;
    const finish = result => {
      if (settled) return;
      settled = true; clearTimeout(timer); req?.destroy(); resolve(result);
    };
    timer = setTimeout(() => finish({ kind: 'timeout' }), DEADLINE_MS);
    try {
      req = request({ protocol: 'http:', hostname: '127.0.0.1', port: 11434,
        path, method: 'GET', agent: false, headers: { accept: 'application/json' } }, res => {
        let bytes = 0; const chunks = [];
        res.on('error', () => finish({ kind: 'unknown' }));
        res.on('aborted', () => finish({ kind: 'unknown' }));
        if (res.statusCode !== 200) { finish({ kind: 'unknown' }); res.destroy(); return; }
        res.on('data', chunk => {
          if (settled) return;
          const b = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
          bytes += b.length;
          if (bytes > MAX_RESPONSE_BYTES) { finish({ kind: 'unknown' }); res.destroy(); return; }
          chunks.push(b);
        });
        res.on('end', () => {
          if (settled) return;
          try {
            const value = JSON.parse(new TextDecoder('utf8', { fatal: true }).decode(Buffer.concat(chunks)));
            if (!Array.isArray(value?.models) || value.models.length > 1000) return finish({ kind: 'unknown' });
            finish({ kind: 'ok', models: value.models });
          } catch { finish({ kind: 'unknown' }); }
        });
      });
      req.on('error', () => finish({ kind: 'unreachable' }));
      req.end();
    } catch { finish({ kind: 'unknown' }); }
  });
}

function probeFinding(result, running = false) {
  const code = running ? 'OLLAMA_RUNNING_PROBE' : 'OLLAMA_LOCAL_PROBE';
  const label = running ? 'Local running-model list' : 'Local Ollama model catalogue';
  if (result.kind === 'ok') return finding(code, 'pass', label + ' responded.', 'No inference or model load was requested.');
  if (result.kind === 'unreachable') return finding(code, 'fail', label + ' could not be reached.', 'Check local server status manually.');
  if (result.kind === 'timeout') return finding(code, 'unknown', label + ' probe timed out.', 'Check local server status manually.');
  return finding(code, 'unknown', label + ' probe was inconclusive.', 'No alternate endpoint or redirect was followed.');
}
export async function probeLocalOllama(request = httpRequest) {
  return probeFinding(await getLocalModelList('/api/tags', request));
}
export async function probeReadiness(target, gpu = null, request = httpRequest, context = {}) {
  // WSL mirrored networking can route loopback to a Windows-hosted listener.
  // No implicit cross-host probing until a separately designed/authorized policy exists.
  if (isWsl(context.platform, context.kernel)) return [
    finding('OLLAMA_LOCAL_PROBE','unknown','WSL loopback probe withheld because Windows-host isolation cannot be established.',
      'Run a separately approved native-host check or verify the service boundary; no host IP or alternate endpoint was queried.'),
    finding('OLLAMA_RUNNING_PROBE','skip','Running-model query was not attempted.'),
    ...checkReadiness(target,{kind:'skipped'},{kind:'skipped'},gpu)
  ];
  const tags = await getLocalModelList('/api/tags', request);
  // Do not retry an unreachable server or redirect. If catalogue fails, no further request.
  const running = tags.kind === 'ok' ? await getLocalModelList('/api/ps', request) : { kind: 'skipped' };
  return [probeFinding(tags), running.kind === 'skipped'
    ? finding('OLLAMA_RUNNING_PROBE', 'skip', 'Running-model query skipped after inconclusive catalogue.')
    : probeFinding(running, true), ...checkReadiness(target, tags, running, gpu)];
}
