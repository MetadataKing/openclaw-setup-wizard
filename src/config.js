import { constants } from 'node:fs';
import { lstat, open } from 'node:fs/promises';
import { homedir } from 'node:os';
import { win32, posix } from 'node:path';
import { safeResolve, plainParents, isUncOrDevicePath } from './paths.js';
export { isUncOrDevicePath };
import { parseConfigJson5 } from './json5.js';

const MAX_CONFIG_BYTES = 1024 * 1024;
const object = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

export function configPath(env = process.env, home = homedir(), explicitProfile, opts = {}) {
  const platform = opts.platform ?? process.platform;
  const path = platform === 'win32' ? win32 : posix;
  const base = safeResolve(env.OPENCLAW_CONFIG_PATH || env.OPENCLAW_STATE_DIR || home, opts);
  if (env.OPENCLAW_CONFIG_PATH) return base;
  if (env.OPENCLAW_STATE_DIR) return safeResolve(path.join(base, 'openclaw.json'), opts);
  const profile = explicitProfile ?? env.OPENCLAW_PROFILE ?? 'default';
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(profile)) throw new Error('Unsupported profile');
  return safeResolve(path.join(base, profile === 'default' ? '.openclaw' : '.openclaw-' + profile, 'openclaw.json'), opts);
}

/** Bounded, read-only inspection. No raw data or paths escape the adapter. */
export async function readConfig(path) {
  let handle;
  try {
    try { path = safeResolve(path); } catch { return { kind: 'unsupported' }; }
    if (!await plainParents(path)) return { kind: 'unsupported' };
    const before = await lstat(path);
    // No symlinks, special devices, named pipes or unbounded reads.
    if (!before.isFile() || before.size > MAX_CONFIG_BYTES) return { kind: 'unsupported' };
    const flags = constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0);
    handle = await open(path, flags);
    const after = await handle.stat();
    if (!after.isFile() || after.size > MAX_CONFIG_BYTES ||
        before.dev !== after.dev || before.ino !== after.ino) return { kind: 'unsupported' };
    const chunks = [];
    let size = 0;
    while (size <= MAX_CONFIG_BYTES) {
      const buffer = Buffer.alloc(Math.min(64 * 1024, MAX_CONFIG_BYTES + 1 - size));
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, null);
      if (!bytesRead) break;
      size += bytesRead;
      if (size > MAX_CONFIG_BYTES) return { kind: 'unsupported' };
      chunks.push(buffer.subarray(0, bytesRead));
    }
    try {
      const decoded = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks));
      const value = parseConfigJson5(decoded);
      if (!object(value)) return { kind: 'invalid' };
      return { kind: 'ok', value };
    } catch {
      return { kind: 'unparsed' };
    }
  } catch (error) {
    return { kind: error?.code === 'ENOENT' ? 'missing' : 'unreadable' };
  } finally {
    if (handle) await handle.close().catch(() => {});
  }
}

export const readStrictConfig = readConfig; // previous review's internal adapter name

export function finding(code, status, message, guidance) {
  return { code, status, message, ...(guidance ? { guidance } : {}) };
}

export function inspectConfig(result) {
  if (result.kind !== 'ok') {
    const cases = {
      missing: ['unknown', 'No configuration file was found; OpenClaw may use defaults.', 'Check the active profile and explicit configuration path.'],
      unsupported: ['unknown', 'Configuration is not a supported bounded regular file.', 'Use a safe regular-file copy to inspect it.'],
      unreadable: ['unknown', 'Configuration could not be read.', 'Check file access; do not change permissions automatically.'],
      invalid: ['fail', 'Configuration root is not an object.', 'Validate with the installed OpenClaw version.'],
      unparsed: ['unknown', 'Configuration could not be parsed by the bounded JSON5 reader.', 'Check syntax, duplicate keys and supported limits using upstream validation.'],
    };
    const [status, message, guidance] = cases[result.kind] ?? ['unknown', 'Configuration inspection was incomplete.', 'Check manually.'];
    return [finding('CONFIG_READ', status, message, guidance)];
  }

  const config = result.value;
  const unresolved = configFacts(config);
  const findings = [finding('CONFIG_READ', 'pass', 'Configuration syntax was parsed without changes; effective schema was not verified.')];
  if (unresolved.includes) findings.push(finding('CONFIG_INCLUDES', 'unknown', 'Configuration contains include directives; they were not followed.', 'Inspect resolved configuration separately before asserting effective settings.'));
  if (unresolved.refs) findings.push(finding('CONFIG_REFERENCES', 'skip', 'Environment or secret references were detected; no values were resolved or read.'));
  const providers = config.models?.providers;
  if (object(providers)) {
    const candidates = Object.entries(providers).filter(([name, item]) =>
      object(item) && (item.api === 'ollama' || (name === 'ollama' && item.api == null)));
    if (candidates.length === 0) {
      findings.push(finding('OLLAMA_ENDPOINT', 'skip', 'No explicit native Ollama provider was identified; discovery may be implicit.'));
    } else {
      for (const [, provider] of candidates) {
        if (provider.baseUrl == null) {
          findings.push(finding('OLLAMA_ENDPOINT', 'skip', 'No literal endpoint is declared; the provider may use default discovery.'));
          continue;
        }
        if (typeof provider.baseUrl !== 'string' || hasReference(provider.baseUrl)) {
          findings.push(finding('OLLAMA_ENDPOINT', 'unknown', 'An explicit Ollama endpoint could not be inspected.', 'Check the upstream provider configuration.'));
          continue;
        }
        try {
          const url = new URL(provider.baseUrl);
          if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
            findings.push(finding('OLLAMA_ENDPOINT', 'warn', 'An Ollama endpoint uses an unexpected scheme or embedded authentication.', 'Review provider configuration manually.'));
          } else if (url.hostname === '0.0.0.0' || url.hostname === '[::]') {
            findings.push(finding('OLLAMA_ENDPOINT', 'warn', 'An Ollama endpoint uses a wildcard address.', 'Review the reachable server address; do not rewrite it automatically.'));
          } else if ((provider.api === 'ollama' || (provider.api == null)) && /\/v1\/?$/.test(url.pathname)) {
            findings.push(finding('OLLAMA_ENDPOINT', 'fail', 'Native Ollama endpoint has an OpenAI-compatible path suffix.', 'Check the native API endpoint in upstream documentation.'));
          } else {
            findings.push(finding('OLLAMA_ENDPOINT', 'pass', 'Native endpoint syntax passed the limited offline check.', 'This does not verify reachability or authentication.'));
          }
        } catch {
          findings.push(finding('OLLAMA_ENDPOINT', 'unknown', 'An Ollama endpoint could not be parsed.', 'Review provider configuration manually.'));
        }
      }
    }
  } else {
    findings.push(finding('OLLAMA_ENDPOINT', 'skip', 'Explicit provider configuration is absent or not an object; automatic discovery may be in use.'));
  }

  const token = config.gateway?.auth?.token;
  if (typeof token === 'string' && !hasReference(token) && !unresolved.includes && (config.gateway?.auth?.mode == null || config.gateway.auth.mode === 'token')) {
    const weak = token.length < 24 || ['test', 'ollama', 'password'].includes(token.toLowerCase());
    findings.push(weak
      ? finding('GATEWAY_TOKEN', 'warn', 'A literal gateway token has an apparent weakness.', 'Review authentication with upstream guidance; no automatic rotation.')
      : finding('GATEWAY_TOKEN', 'pass', 'Literal gateway token passed a limited length check.', 'Entropy, exposure and effective authentication are not verified.'));
  } else {
    findings.push(finding('GATEWAY_TOKEN', 'skip', 'No literal gateway token was inspected; authentication may be external or use another mode.'));
  }

  const bind = config.gateway?.bind;
  if (typeof bind === 'string' && ['lan', 'custom', 'tailnet', 'auto'].includes(bind) && config.gateway?.auth?.mode === 'none') {
    findings.push(finding('GATEWAY_EXPOSURE', 'warn', 'A non-loopback-capable binding is configured with authentication mode none.', 'Review the effective gateway exposure; no network scan was performed.'));
  }
  if (config.agents?.defaults?.sandbox?.mode === 'off') {
    findings.push(finding('SANDBOX_POLICY', 'warn', 'Default sandbox mode is off.', 'Review your trust boundary and OpenClaw sandbox documentation.'));
  } else {
    findings.push(finding('SANDBOX_POLICY', 'skip', 'Effective sandbox behavior was not verified.'));
  }

  if (object(config.channels?.telegram)) {
    findings.push(config.channels.telegram.dmPolicy === 'open'
      ? finding('TELEGRAM_POLICY', 'warn', 'Telegram direct-message policy is open.', 'Review channel access manually; no Telegram request or webhook change was made.')
      : finding('TELEGRAM_POLICY', 'skip', 'Telegram configuration exists; credentials and remote status were not tested.'));
  } else {
    findings.push(finding('TELEGRAM_POLICY', 'skip', 'No Telegram configuration was inspected.'));
  }
  return findings;
}


export const hasReference = value => typeof value === 'string' && value.includes('${');

export function configFacts(config) {
  let includes = false, refs = false;
  const stack = [config];
  while (stack.length) {
    const item = stack.pop();
    if (hasReference(item)) refs = true;
    if (!item || typeof item !== 'object') continue;
    if (Object.hasOwn(item, '$include')) includes = true;
    if (['env', 'file', 'exec', 'store'].includes(item.source) && typeof item.id === 'string') refs = true;
    for (const value of Object.values(item)) stack.push(value);
  }
  return { includes, refs };
}
