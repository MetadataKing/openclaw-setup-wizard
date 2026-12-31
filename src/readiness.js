import { configFacts, hasReference, finding } from './config.js';
const posint = n => Number.isSafeInteger(n) && n > 0;
const object = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const validName = n => typeof n === 'string' && n.length > 0 && n.length <= 256 && !hasReference(n);
const cloudHint = n => typeof n === 'string' && /(?:[:/-]cloud(?:$|[-:])|^ollama\.com\/)/i.test(n);
const key = n => {
  if (!validName(n)) return null;
  const value = n.replace(/^library\//, '');
  return value.includes(':') ? value : value + ':latest';
};
const modelName = m => m && typeof m === 'object' ? (m.model ?? m.name) : undefined;
const isRemote = m => Boolean(m?.remote_host || m?.remote_model || m?.remote || cloudHint(modelName(m) ?? ''));
const mib = bytes => (bytes / 1048576).toFixed(0);

export function localTarget(result) {
  if (result?.kind !== 'ok') return { kind: 'unknown' };
  const config = result.value;
  if (configFacts(config).includes) return { kind: 'unknown' };
  const defaults = config.agents?.defaults;
  let selection = typeof defaults?.model === 'string' ? defaults.model : defaults?.model?.primary;
  if (!validName(selection)) return { kind: 'unknown' };
  if (!selection.includes('/')) {
    const matches = Object.entries(defaults?.models ?? {}).filter(([, m]) => m?.alias === selection);
    if (matches.length !== 1) return { kind: 'unknown' };
    selection = matches[0][0];
  }
  const sep = selection.indexOf('/');
  if (sep < 1) return { kind: 'unknown' };
  const providerId = selection.slice(0, sep), name = selection.slice(sep + 1);
  const provider = Object.hasOwn(config.models?.providers ?? {}, providerId) ? config.models.providers[providerId] : undefined;
  if (providerId !== 'ollama' && provider?.api !== 'ollama') return { kind: 'other' };
  if (!validName(name) || cloudHint(name) || provider?.remote === true ||
      (provider?.api != null && provider.api !== 'ollama')) return { kind: 'other' };
  // Match only an implicit local Ollama endpoint or a verified fixed IPv4 loopback URL.
  if (provider !== undefined && !object(provider)) return { kind: 'unknown' };
  if (provider?.baseUrl != null) {
    try {
      if (typeof provider.baseUrl !== 'string' || hasReference(provider.baseUrl)) return { kind: 'unknown' };
      const u = new URL(provider.baseUrl);
      if (u.protocol !== 'http:' || !['127.0.0.1','localhost'].includes(u.hostname) ||
          u.port !== '11434' || u.pathname !== '/' || u.search || u.hash || u.username || u.password) return { kind: 'other' };
    } catch { return { kind: 'unknown' }; }
  } else if (providerId !== 'ollama') {
    return { kind: 'unknown' };
  }
  const declared = Array.isArray(provider?.models) ? provider.models.filter(m => key(m?.id) === key(name)) : [];
  if (declared.length > 1 || provider?.localService != null ||
      declared.some(m => m?.baseUrl != null || m?.api != null || m?.remote || m?.remote_host || m?.remote_model)) {
    return { kind: 'unknown' };
  }
  const declaredContext = declared.length === 1 && posint(declared[0].contextWindow) ? declared[0].contextWindow : null;
  return { kind: 'local', name, declaredContext, selection: provider?.baseUrl == null ? 'implicit' : 'fixed' };
}

export function checkReadiness(target, tags, running, gpu = null) {
  const findings = [];
  if (target.kind !== 'local') {
    findings.push(finding('MODEL_SELECTION', 'unknown', target.kind === 'other'
      ? 'Configured primary model does not refer to the fixed local Ollama endpoint.'
      : 'Effective primary model could not be resolved from this configuration.',
      'No installed/running model was attributed to the configured primary.'));
    return findings;
  }
  findings.push(finding('MODEL_SELECTION', 'pass', 'A local Ollama primary selection was identified from configuration.',
    target.selection === 'implicit' ? 'Implicit endpoint selection is inferred; profile, environment and gateway runtime overrides were not resolved.' : 'Only the default-agent selection is inspected.'));
  const match = list => list.filter(m => key(modelName(m)) === key(target.name));
  let selected;
  if (tags.kind !== 'ok') {
    findings.push(finding('MODEL_INSTALLED', 'unknown', 'Installation status could not be determined.'));
  } else {
    const matched = match(tags.models);
    if (matched.length === 1 && !isRemote(matched[0])) {
      selected = matched[0];
      findings.push(finding('MODEL_INSTALLED', 'pass', 'Configured model was listed by the loopback catalogue.',
        'Catalogue metadata is not proof that files are intact, local inference works or cloud forwarding is disabled.'));
    } else if (matched.length !== 0 || tags.models.some(m => !validName(modelName(m)))) {
      findings.push(finding('MODEL_INSTALLED', 'unknown', 'Catalogue match was ambiguous, remote or incomplete.'));
    } else {
      findings.push(finding('MODEL_INSTALLED', target.selection === 'fixed' ? 'fail' : 'unknown', 'Configured model was not found in the fixed loopback catalogue.',
        'Confirm the configured endpoint; no model was downloaded.'));
    }
  }

  if (selected && posint(selected.size) && gpu?.devices?.length) {
    const largest = gpu.devices.reduce((a,b) => b.totalMiB > a.totalMiB ? b : a);
    const total = largest.totalMiB;
    const free = largest.freeMiB;
    const size = selected.size / 1048576;
    findings.push(finding('MODEL_DISK_VS_VRAM', size > total ? 'warn' : 'unknown',
      `Catalogue artifact: approximately ${mib(selected.size)} MiB; largest reported GPU VRAM: ${total} MiB; free memory on that device: ${free} MiB.`,
      'Disk artifact size is not runtime memory demand. Quantization, KV cache, overhead, placement, and available RAM matter; no fit guarantee or automatic pull.'));
  }

  if (running.kind !== 'ok') {
    findings.push(finding('MODEL_RUNNING', 'unknown', 'Loaded-model status could not be determined.'));
  } else {
    const matched = match(running.models);
    if (matched.length !== 1 || isRemote(matched[0])) {
      findings.push(finding('MODEL_RUNNING', matched.length === 0 && running.models.every(m => validName(modelName(m))) ? 'skip' : 'unknown',
        matched.length === 0 && running.models.every(m => validName(modelName(m))) ? 'The selected model was not reported as loaded; no warm-up was requested.' : 'Running-model match was ambiguous, remote or incomplete.'));
    } else {
      const m = matched[0];
      findings.push(finding('MODEL_RUNNING', 'pass', 'Configured model was reported as loaded; inference was not tested.'));
      const actual = m.context_length;
      if (posint(actual)) {
        const warn = actual < 16384 || (target.declaredContext && actual < target.declaredContext);
        findings.push(finding('MODEL_CONTEXT', warn ? 'warn' : 'pass',
          `Reported running context: ${actual} tokens.` + (target.declaredContext ? ` Declared model context window: ${target.declaredContext} tokens.` : ''),
          '16,384 tokens is an advisory readiness reference from OpenClaw onboarding, not a universal minimum. Context metadata is not an inference test.'));
      } else {
        findings.push(finding('MODEL_CONTEXT', 'unknown', 'Running context length was unavailable.'));
      }
      if (posint(m.size) && Number.isSafeInteger(m.size_vram) && m.size_vram >= 0 && m.size_vram <= m.size) {
        const pct = Math.round(100 * m.size_vram / m.size);
        findings.push(finding('MODEL_GPU_OFFLOAD', pct < 100 ? 'warn' : 'pass',
          `Reported model GPU-resident memory: approximately ${pct}% (${mib(m.size_vram)} of ${mib(m.size)} MiB).`,
          'This is Ollama-reported memory placement, not proof of GPU kernel utilization or performance.'));
      } else {
        findings.push(finding('MODEL_GPU_OFFLOAD', 'unknown', 'Reliable GPU-resident model memory fields were unavailable.'));
      }
    }
  }
  findings.push(finding('MODEL_TOOL_SUPPORT', 'unknown', 'Tool-calling capability and successful inference were not verified.',
    'Catalogue and loaded-model endpoints are not capability tests; no model-detail POST or completion was requested.'));
  return findings;
}
