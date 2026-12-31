import { homedir } from 'node:os';
import { configPath, readConfig } from './config.js';
import { safeResolve } from './paths.js';
import { makePlan, render, VERSION, validModel } from './plan.js';
const help = `OpenClaw Setup Wizard ${VERSION} — experimental source beta, read-only
Usage: node src/index.js [--plan] [--json] [--config FILE | --profile NAME] [--model ID]
                         [--workspace DIRECTORY] [--doctor-report FILE] [--probe-local]
  --model ID       Explicit candidate for missing config; existing primary is never replaced.
  --probe-local    Optional fixed IPv4 loopback Ollama metadata GETs; withheld in WSL.
  --doctor-report  Optional compatible Doctor Pro review JSON; statuses only.
  --workspace      Optional read-only available-storage snapshot.
  --help / --version  Standalone.
No apply, installs, pulls, process control, channel changes, or inference.
Exit: 0 completed limited plan, 1 finding failed, 2 arguments/internal error, 3 unknown/blocked.
`;
export function parseArgs(args) {
  const out = {}, seen = new Set();
  if (args.length === 1 && ['--version','--help'].includes(args[0])) return { info:args[0] };
  const flags = new Map([['--plan','plan'],['--json','json'],['--probe-local','probe']]);
  const params = new Map([['--config','config'],['--profile','profile'],['--workspace','workspace'],
    ['--doctor-report','doctorPath'],['--model','model']]);
  for (let i=0;i<args.length;i++) {
    const a=args[i];
    if (seen.has(a)) throw Error();
    seen.add(a);
    if (flags.has(a)) out[flags.get(a)] = true;
    else if (params.has(a)) {
      const v=args[++i];
      if (!v || v.startsWith('-') || v.length>4096 || /[\x00-\x1f]/.test(v)) throw Error();
      out[params.get(a)] = v;
    } else throw Error();
  }
  if (out.config && out.profile || out.model && !validModel(out.model) ||
      out.profile && !/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(out.profile)) throw Error();
  return out;
}
export async function run(args, deps = {}) {
  const stdout = deps.stdout ?? (s=>process.stdout.write(s));
  const stderr = deps.stderr ?? (s=>process.stderr.write(s));
  try {
    const opts = parseArgs(args);
    if (opts.info) { stdout(opts.info==='--help'?help:VERSION+'\n'); return 0; }
    const env = deps.env ?? process.env;
    // Reject explicit profile ambiguity rather than silently preferring environment paths.
    if (opts.profile && (env.OPENCLAW_CONFIG_PATH || env.OPENCLAW_STATE_DIR)) throw Error();
    const path = opts.config ? safeResolve(opts.config) : configPath(env,deps.home??homedir(),opts.profile);
    // Validate all explicit paths before reading anything.
    if (opts.workspace) opts.workspace = safeResolve(opts.workspace);
    if (opts.doctorPath) opts.doctorPath = safeResolve(opts.doctorPath);
    opts.environmentOverride = ['OLLAMA_HOST','OPENCLAW_MODEL','OPENCLAW_DEFAULT_MODEL'].some(k=>Boolean(env[k]));
    const read = deps.readConfig ?? readConfig;
    const result = await read(path);
    if (opts.doctorPath) opts.doctorReport = await read(opts.doctorPath);
    const plan = await makePlan(result,opts,deps);
    stdout(opts.json ? JSON.stringify(plan,null,2)+'\n' : render(plan));
    return plan.exitCode;
  } catch { stderr('Wizard could not complete the plan. Unsupported arguments, path, or inspection error. See --help.\n'); return 2; }
}
