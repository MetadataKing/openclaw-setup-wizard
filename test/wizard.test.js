import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readFile, readdir, rm, symlink, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { parseArgs, run } from '../src/cli.js';
import { makePlan, validModel } from '../src/plan.js';
import { readConfig, configPath } from '../src/config.js';
import { parseConfigJson5 } from '../src/json5.js';
import { safeResolve } from '../src/paths.js';
import { resources } from '../src/resources.js';
import { doctorEvidence } from '../src/doctor.js';
import { probeReadiness, getLocalModelList } from '../src/probe.js';
const fixture = () => ({kind:'ok',value:{agents:{defaults:{model:{primary:'ollama/test-secret:latest',fallbacks:['remote/private-fallback']}}},models:{providers:{ollama:{api:'ollama',baseUrl:'http://127.0.0.1:11434',models:[{id:'test-secret:latest',contextWindow:32768}],apiKey:'SECRET-key'}}},gateway:{auth:{token:'SECRET-gateway-token-1234567'}},channels:{telegram:{botToken:'SECRET-bot-token'}}}});
const quiet = {resources: async()=>[],probe:async()=>{throw Error('unexpected probe')}};
const status = (p,c)=>p.findings.find(f=>f.code===c)?.status;
const reviewDoctor = findings=>({kind:'ok',value:{schemaVersion:1,product:'OpenClaw Doctor Pro',productVersion:'3.0.0-beta.1',reviewBuild:true,releaseState:'experimental-source-beta',mode:'read-only',findings}});
async function temp(fn) { const dir=await mkdtemp(join(tmpdir(),'wizard-fixture-')); try { return await fn(dir); } finally { await rm(dir,{recursive:true,force:true}); } }
test('CLI version and help do not read',async()=>{for(const a of ['--version','--help']){let out='';assert.equal(await run([a],{stdout:s=>out+=s,readConfig:()=>{throw Error()}}),0);assert.match(out,/2\.0\.0-beta\.1/);}});
for (const args of [['--apply'],['--fresh'],['--install'],['--pull'],['--launch'],['--telegram','SECRET'],['--discord','SECRET'],['--fix'],['--unknown'],['--model','x;whoami'],['--model','name:cloud'],['--config','file','--profile','default'],['--json','--json'],['--workspace'],['--help','--plan']]) {
 test('denied/invalid arguments before I/O: '+args[0],async()=>{let reads=0,err='';assert.equal(await run(args,{readConfig:()=>reads++,stderr:s=>err+=s}),2); assert.equal(reads,0);assert.doesNotMatch(err,/SECRET|whoami/);});
}
test('valid names and tagged namespace; reject cloud and shell',()=>{assert.ok(validModel('library/test-model:q4'));for(const x of ['x:cloud','ollama.com/x','x|y','x y','../x','x\ny'])assert.equal(validModel(x),false);});
test('existing read-only plan never invokes network; redacts values and preserves primary',async()=>{const f=fixture(),before=JSON.stringify(f); const p=await makePlan(f,{},quiet);assert.equal(JSON.stringify(f),before);assert.equal(p.state,'review'); assert.equal(p.candidates.length,0);assert.equal(status(p,'MODEL_CHOICE'),'pass');assert.equal(status(p,'LOCAL_PROBE'),'skip');assert.doesNotMatch(JSON.stringify(p),/SECRET|test-secret|private-fallback/);});
test('different requested model cannot replace selected primary',async()=>{const p=await makePlan(fixture(),{model:'different:latest'},quiet);assert.equal(status(p,'MODEL_CHANGE'),'warn');assert.equal(p.candidates.length,0);});
test('missing config yields illustrative safe candidates only',async()=>{const p=await makePlan({kind:'missing'},{model:'test-secret'},quiet);assert.equal(p.state,'new-setup-review');assert.ok(p.candidates.some(c=>c.field==='gateway.bind'&&c.suggestedValue==='loopback'));assert.equal(p.exitCode,3);assert.doesNotMatch(JSON.stringify(p),/test-secret/);});
test('missing config with no explicit model never selects or pulls',async()=>{const p=await makePlan({kind:'missing'}, {},quiet);assert.equal(status(p,'MODEL_CHOICE'),'unknown');assert.ok(!p.candidates.some(c=>c.id==='NEW_MODEL'));});
for (const kind of ['invalid','unparsed','unreadable','unsupported']) test(kind+' does not recreate config or probe',async()=>{const p=await makePlan({kind},{probe:true},quiet);assert.equal(p.state,'blocked');assert.equal(p.candidates.length,0);assert.equal(status(p,'LOCAL_PROBE'),'unknown');});
for(const [name,mutate] of [
 ['includes',f=>f.value.$include='secret/path'],['reference',f=>f.value.gateway.auth.token='${SECRET}'],
 ['per-agent model',f=>f.value.agents.list=[{model:'ollama/other'}]],
 ['per-agent malformed',f=>f.value.agents.list={model:'ollama/other'}]]) {
 test(name+' requires effective configuration review',async()=>{const f=fixture();mutate(f);const p=await makePlan(f,{probe:true},quiet);assert.equal(p.state,'blocked');assert.equal(p.candidates.length,0);assert.equal(status(p,'LOCAL_PROBE'),'unknown');});
}
test('environment ambiguity also blocks new setup',async()=>{const p=await makePlan({kind:'missing'},{model:'test',environmentOverride:true,probe:true},quiet);assert.equal(p.state,'blocked');assert.equal(p.candidates.length,0);});
for(const [name,mutate] of [
 ['remote',f=>f.value.models.providers.ollama.baseUrl='https://example.invalid'],
 ['cloud',f=>f.value.agents.defaults.model.primary='ollama/test:cloud'],
 ['other provider',f=>f.value.agents.defaults.model.primary='anthropic/test'],
 ['per-model endpoint',f=>f.value.models.providers.ollama.models[0].baseUrl='https://example.invalid'],
 ['compatible mode',f=>f.value.models.providers.ollama.api='openai-completions']]) {
 test(name+' is not probed',async()=>{const f=fixture();mutate(f);const p=await makePlan(f,{probe:true},quiet);assert.equal(status(p,'LOCAL_PROBE'),'unknown');assert.equal(p.candidates.length,0);});
}
test('exact legacy native suffix only produces a reviewed static field',async()=>{const f=fixture();f.value.models.providers.ollama.baseUrl='http://127.0.0.1:11434/v1';const before=JSON.stringify(f);const p=await makePlan(f,{probe:true},quiet);assert.equal(p.candidates[0].id,'NATIVE_ENDPOINT');assert.equal(JSON.stringify(f),before);assert.equal(status(p,'LOCAL_PROBE'),'unknown');});
test('valid local selection can opt in to adapter; no raw name in output',async()=>{let count=0;const p=await makePlan(fixture(),{probe:true},{...quiet,probe:async t=>{count++;assert.equal(t.kind,'local');return [];}});assert.equal(count,1);assert.doesNotMatch(JSON.stringify(p),/test-secret/);});
test('fresh explicit selection may opt in, no automatic model choice',async()=>{let count=0;await makePlan({kind:'missing'},{model:'local-test',probe:true},{...quiet,probe:async t=>{count++;assert.equal(t.name,'local-test');return [];}});assert.equal(count,1);});
test('doctor evidence accepts allowlisted codes/statuses only, rejects free-form',()=>{const r=doctorEvidence(reviewDoctor([{code:'GPU_NVIDIA',status:'pass',message:'SECRET'},{code:'SECRET-ID',status:'pass'},{code:'MODEL_CONTEXT',status:'SECRET'},{code:'MODEL_RUNNING',status:'unknown'}]));assert.equal(r.length,3);assert.doesNotMatch(JSON.stringify(r),/SECRET/);});
test('incompatible doctor report versions not imported',()=>{const f=reviewDoctor([]);f.value.productVersion='3.1.0';assert.equal(doctorEvidence(f)[0].status,'unknown');});
test('resource thresholds and validated workspace snapshot',async()=>temp(async dir=>{ const p=await resources(dir,{totalmem:()=>16*2**30,freemem:()=>2*2**30,statfs:async()=>({bsize:4096n,bavail:100n})});assert.equal(p[0].status,'warn');assert.equal(p[1].status,'warn');assert.doesNotMatch(JSON.stringify(p),/wizard-fixture/);}));
test('missing workspace skips statfs',async()=>{const p=await resources(undefined,{statfs:()=>{throw Error('unexpected')}});assert.equal(p[1].status,'skip');});
test('symlink workspace is not inspected',async()=>temp(async dir=>{const a=join(dir,'link');await symlink(dir,a,'dir');const p=await resources(a,{statfs:()=>assert.fail()});assert.equal(p[1].status,'unknown');}));
test('bounded JSON5 accepts comments, single quotes, bare keys, trailing commas',()=>{const obj=parseConfigJson5("{/*test*/ abc:'x', list:[1,2,],}");assert.equal(obj.abc,'x');assert.deepEqual(obj.list,[1,2]);});
test('JSON5 rejects duplicate keys, evaluation, and non-finite numbers',()=>{for(const x of ['{a:1,a:2}','{a:process.exit()}','{a:Infinity}']) assert.throws(()=>parseConfigJson5(x));});
test('config reader rejects symlinks and oversized files',async()=>temp(async dir=>{const p=join(dir,'data');await writeFile(p,' '.repeat(1024*1024+1));assert.equal((await readConfig(p)).kind,'unsupported');const link=join(dir,'link');await symlink(p,link);assert.equal((await readConfig(link)).kind,'unsupported');}));
test('Windows path policy rejects UNC, devices, drive-relative, ADS',()=>{for (const p of ['\\\\server\\share','C:filename','C:\\x\\NUL','C:\\x\\file:stream'])assert.throws(()=>safeResolve(p,{platform:'win32',cwd:'C:\\fixture'}));assert.equal(configPath({},'C:\\fixture','test',{platform:'win32'}),'C:\\fixture\\.openclaw-test\\openclaw.json');});
test('WSL mounted Windows drive rejected',()=>assert.throws(()=>safeResolve('/mnt/c/config.json',{platform:'linux',kernel:'5.15.0-microsoft-standard-WSL2'})));
function mockRequest(replies, calls) {return (opts,callback)=>{calls.push(opts);const req=new EventEmitter();req.destroy=()=>{};req.end=()=>queueMicrotask(()=>{const res=new EventEmitter();res.destroy=()=>{};const reply=replies.shift();res.statusCode=reply.code;callback(res);res.emit('data',Buffer.from(JSON.stringify(reply.body)));res.emit('end');});return req;};}
test('opt-in metadata probes only fixed IPv4 GET paths; no redirect or auth',async()=>{const calls=[];const target={kind:'local',name:'test:latest',selection:'fixed'};const findings=await probeReadiness(target,null,mockRequest([{code:200,body:{models:[{name:'test:latest'}]}},{code:200,body:{models:[{name:'test:latest',size:100,size_vram:100,context_length:32768}]}}],calls),{platform:'linux',kernel:'fixture'});assert.deepEqual(calls.map(c=>[c.hostname,c.port,c.method,c.path]),[['127.0.0.1',11434,'GET','/api/tags'],['127.0.0.1',11434,'GET','/api/ps']]);assert.ok(calls.every(c=>!c.headers.authorization));assert.equal(findings.find(f=>f.code==='MODEL_INSTALLED').status,'pass');});
test('probe refuses redirect and does not try further paths',async()=>{const calls=[];await probeReadiness({kind:'local',name:'test'},null,mockRequest([{code:302,body:{}}],calls),{platform:'linux',kernel:'fixture'});assert.equal(calls.length,1);assert.equal((await getLocalModelList('/api/generate',()=>assert.fail())).kind,'unknown');});
test('WSL does not make loopback request even when opted in',async()=>{const out=await probeReadiness({kind:'local',name:'test'},null,()=>assert.fail(),{platform:'linux',kernel:'microsoft-standard-WSL2'});assert.equal(out[0].status,'unknown');});
test('real CLI on fixture JSON5 leaves bytes and directory unchanged, no secrets output',async()=>temp(async dir=>{const p=join(dir,'openclaw.json');const content="{ // secret fixture\n agents:{defaults:{model:{primary:'ollama/test-secret:latest',fallbacks:['remote/SECRET'],},},}, gateway:{auth:{token:'SECRET'}}, }\n";await writeFile(p,content);const before=await readdir(dir);const c=spawnSync(process.execPath,['src/index.js','--config',p,'--json','--workspace',dir],{encoding:'utf8',env:{PATH:process.env.PATH}});assert.ok([0,3].includes(c.status));assert.equal(JSON.parse(c.stdout).mode,'plan-only');assert.equal(await readFile(p,'utf8'),content);assert.deepEqual(await readdir(dir),before);assert.doesNotMatch(c.stdout+c.stderr,/SECRET|test-secret|wizard-fixture/);}));
test('real CLI missing file does not create config or directory',async()=>temp(async dir=>{const p=join(dir,'uncreated','openclaw.json');const c=spawnSync(process.execPath,['src/index.js','--config',p,'--json'],{encoding:'utf8',env:{PATH:process.env.PATH}});assert.equal(c.status,3);assert.equal(JSON.parse(c.stdout).state,'new-setup-review');assert.deepEqual(await readdir(dir),[]);}));

test('Doctor import accepts prior private label and final beta label but rejects other states',()=>{
  const current=reviewDoctor([{code:'GPU_NVIDIA',status:'skip'}]);
  assert.equal(doctorEvidence(current)[0].status,'pass');
  current.value.releaseState='private-beta-candidate';
  assert.equal(doctorEvidence(current)[0].status,'pass');
  current.value.releaseState='stable';
  assert.equal(doctorEvidence(current)[0].status,'unknown');
});
test('finalized beta metadata retains MIT and private npm safeguard with no dependencies',async()=>{
  const p=JSON.parse(await readFile(new URL('../package.json',import.meta.url),'utf8'));
  assert.equal(p.private,true);assert.equal(p.license,'MIT');assert.equal(p.version,'2.0.0-beta.1');
  assert.equal(p.engines.node,'>=24 <25');assert.deepEqual(Object.keys(p.scripts),['test']);
  assert.equal(p.dependencies,undefined);assert.equal(p.devDependencies,undefined);
  assert.match(await readFile(new URL('../LICENSE',import.meta.url),'utf8'),/Copyright \(c\) 2026 André Luiz \(MetadataKing\)/);
  const plan=await makePlan(fixture(),{},quiet);assert.equal(plan.releaseState,'experimental-source-beta');
});
