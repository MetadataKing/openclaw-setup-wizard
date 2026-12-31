import { configFacts, finding, inspectConfig } from './config.js';
import { localTarget } from './readiness.js';
import { probeReadiness } from './probe.js';
import { resources } from './resources.js';
import { doctorEvidence } from './doctor.js';
export const VERSION = '2.0.0-beta.1';
export const validModel = v => typeof v === 'string' && v.length <= 128 &&
  /^[A-Za-z0-9][A-Za-z0-9_.-]*(?:\/[A-Za-z0-9][A-Za-z0-9_.-]*)*(?::[A-Za-z0-9][A-Za-z0-9_.-]*)?$/.test(v) &&
  !/(?:[:/-]cloud(?:$|[-:])|^ollama\.com\/)/i.test(v);
const object = x => x !== null && typeof x === 'object' && !Array.isArray(x);
const item = (id,field,suggestedValue,impact) => ({ id, field, suggestedValue, impact });
export async function makePlan(result, opts = {}, deps = {}) {
  const findings = inspectConfig(result), candidates = [];
  let state = 'review', target = {kind:'unknown'};
  const add = (...args) => findings.push(finding(...args));
  if (result.kind === 'missing') {
    state = 'new-setup-review';
    add('PLAN_SCOPE','unknown','No existing file was found at the inspected location. Confirm active profile and that a new setup is actually intended.');
    candidates.push(item('NEW_MODE','gateway.mode','local','For a separately approved new native-host setup; never replace existing remote-gateway mode.'),
      item('NEW_BIND','gateway.bind','loopback','Restrict to local clients; containers, remote clients and service boundaries require different review.'),
      item('NEW_AUTH','gateway.auth.mode','token','Authentication configuration needs secure manual provisioning; no token generated.'),
      item('NEW_PROVIDER','models.providers.ollama.api','ollama','Native Ollama provider only if local-first setup is desired.'),
      item('NEW_ENDPOINT','models.providers.ollama.baseUrl','http://127.0.0.1:11434','Only for a separately reviewed native-host service; no install or download.'));
    if (opts.model) {
      candidates.push(item('NEW_MODEL','agents.defaults.model','explicit user-selected Ollama model (redacted)','Candidate only; confirm availability, metadata, and provider configuration.'));
      target = {kind:'local',name:opts.model,declaredContext:null,selection:'fixed'};
    } else {
      add('MODEL_CHOICE','unknown','No model was selected; automatic model picking and downloading are disabled.');
    }
  } else if (result.kind !== 'ok') {
    state = 'blocked';
    add('PLAN_SCOPE','unknown','No configuration proposals can be made from an unsupported or unparsed file. Never start over automatically.');
  } else {
    const config = result.value, facts = configFacts(config);
    const agentOverrides = config.agents?.list != null && (!Array.isArray(config.agents.list) ||
      config.agents.list.some(a => !object(a) || a.model != null));
    if (facts.includes || facts.refs || agentOverrides || opts.environmentOverride) {
      state = 'blocked';
      add('PLAN_SCOPE','unknown','Includes, references, per-agent model overrides or environment overrides require manual effective-configuration review.');
    } else {
      target = localTarget(result);
      add('PRESERVATION','pass','Existing settings, fallbacks, channels, credentials and sandbox policy remain untouched.');
      const p = config.models?.providers?.ollama;
      const primary = config.agents?.defaults?.model;
      const selected = typeof primary === 'string' ? primary : primary?.primary;
      // Suggest only an exact literal native endpoint suffix correction for the selected standard provider.
      // Never change actual config, provider IDs, or per-model endpoints.
      if (object(p) && p.api === 'ollama' &&
        typeof selected === 'string' && selected.startsWith('ollama/') && validModel(selected.slice(7)) &&
        ['http://127.0.0.1:11434/v1','http://127.0.0.1:11434/v1/',
          'http://localhost:11434/v1','http://localhost:11434/v1/'].includes(p.baseUrl) &&
        p.remote !== true && p.localService == null && Array.isArray(p.models ?? []) &&
        (p.models ?? []).every(m => object(m) && m.baseUrl == null && m.api == null && !m.remote && !m.remote_host && !m.remote_model)) {
        candidates.push(item('NATIVE_ENDPOINT','models.providers.ollama.baseUrl','http://127.0.0.1:11434',
          'Review selected native provider and installed-version schema; may affect all models sharing it.'));
      }
      if (target.kind === 'local') {
        add('MODEL_CHOICE','pass','Existing local default-agent model is preserved.');
        if (opts.model && opts.model !== target.name)
          add('MODEL_CHANGE','warn','Requested model differs from the configured primary; no replacement proposed. Review manually.');
      } else {
        add('MODEL_CHOICE','unknown','Local default-agent primary not conclusively resolved; no replacement or fallback proposed.');
      }
    }
  }
  // A missing file must not bypass environment ambiguity.
  if (opts.environmentOverride) {
    state = 'blocked'; target = {kind:'unknown'}; candidates.length = 0;
    add('ENVIRONMENT_SCOPE','unknown','Endpoint or model environment override is present; no proposal or local probe is made.');
  }
  findings.push(...await (deps.resources ?? resources)(opts.workspace));
  if (opts.doctorReport) findings.push(...doctorEvidence(opts.doctorReport));
  else add('DOCTOR_REPORT','skip','No Doctor Pro report nominated; GPU hardware inventory not measured by the Wizard.');
  if (!opts.probe) add('LOCAL_PROBE','skip','Loopback catalogue and runtime metadata are opt-in; no network requests made.');
  else if (state === 'blocked' || target.kind !== 'local')
    add('LOCAL_PROBE','unknown','Loopback probe withheld because the intended local model or scope is ambiguous.');
  else findings.push(...await (deps.probe ?? probeReadiness)(target));
  const summary = {pass:0,fail:0,warn:0,unknown:0,skip:0};
  for (const f of findings) summary[f.status]++;
  return {schemaVersion:1, product:'OpenClaw Setup Wizard', productVersion:VERSION,
    releaseState:'experimental-source-beta', mode:'plan-only', state, findings, candidates, summary,
    exitCode:summary.fail ? 1 : state === 'blocked' || summary.unknown ? 3 : 0,
    nextSteps:['Confirm active profile, installed OpenClaw version and intended deployment boundary.',
      'Review configuration and resource evidence; proposed fields are illustrative, not an executable patch.',
      'Approve any installation, model download, credential change, config edit or gateway launch separately.'],
    notice:'No configuration applied. No installation, model download, credential change, inference, process control or external service access. Local probe only if explicitly requested and unambiguous; not a readiness or security certification.'};
}
export function render(plan) {
  return ['OpenClaw Setup Wizard '+VERSION+' — experimental source beta / plan only', 'State: '+plan.state,
    ...plan.findings.flatMap(f => [`[${f.status.toUpperCase()}] ${f.code}: ${f.message}`, ...(f.guidance?['  '+f.guidance]:[])]),
    'Candidate fields (not executable):', ...plan.candidates.map(c => `  ${c.field}: ${c.suggestedValue} — ${c.impact}`),
    ...plan.nextSteps.map((s,i) => `${i+1}. ${s}`), plan.notice].join('\n')+'\n';
}
