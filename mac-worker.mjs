import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawn,execFileSync} from 'node:child_process';
import {setTimeout as delay} from 'node:timers/promises';

const configFile=path.resolve(process.argv[2]||path.join(os.homedir(),'.bisqwitt-mac-worker','config.json'));
const tokenFile=path.join(path.dirname(configFile),'token');
const config=JSON.parse(fs.readFileSync(configFile,'utf8'));
const token=fs.readFileSync(tokenFile,'utf8').trim();
const origin='https://codex-hub.bisqwitt.dev';
if(process.platform!=='darwin')throw Error('This worker is intended for macOS.');
if(!/^mac_[a-f0-9]{64}$/.test(token))throw Error('Invalid worker token.');
if(!Array.isArray(config.projects)||config.projects.length>50)throw Error('Invalid projects.');
const projects=new Map();
for(const p of config.projects){
  if(!p||!(/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/).test(p.id)||projects.has(p.id)||
    typeof p.name!=='string'||!p.name||p.name.length>100||typeof p.directory!=='string'||!path.isAbsolute(p.directory)||
    !Array.isArray(p.commands)||!p.commands.length||p.commands.some(c=>!Array.isArray(c)||!c.length||c.some(a=>typeof a!=='string'||a.includes('\0'))||!path.isAbsolute(c[0])))
    throw Error('Invalid project configuration.');
  if(p.ipa!==undefined&&(typeof p.ipa!=='string'||!p.ipa.endsWith('.ipa')))throw Error('Invalid IPA path.');
  if(p.git&&(!p.ipa||!(/^[A-Za-z0-9-]+\/[A-Za-z0-9_.-]+$/).test(p.git.repo)||!(/^[A-Za-z0-9_][A-Za-z0-9_.\/-]*$/).test(p.git.branch)||p.git.branch.includes('..')||!(/^[A-Za-z0-9][A-Za-z0-9_-]*$/).test(p.git.remote||'')))throw Error('Invalid Git configuration.');
  projects.set(p.id,p);
}
async function api(route,body){
  const response=await fetch(origin+'/mac-worker/'+route,{method:'POST',redirect:'error',signal:AbortSignal.timeout(45000),
    headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(body)});
  if(!response.ok)throw Error('Hub HTTP '+response.status);
  return response.json();
}
function command(args,cwd){
  return new Promise((resolve,reject)=>{
    const child=spawn(args[0],args.slice(1),{cwd,stdio:['ignore','inherit','inherit'],shell:false});
    const timeout=setTimeout(()=>child.kill('SIGTERM'),30*60*1000);
    child.once('error',e=>{clearTimeout(timeout);reject(e)});
    child.once('exit',(code,signal)=>{clearTimeout(timeout);if(code===0&&!signal)resolve();else reject(Error('Command failed ('+(code??signal)+')'));});
  });
}
function syncGit(job,p,cwd){
  if(!p.git||p.git.repo.toLowerCase()!==job.git_repo?.toLowerCase()||p.git.branch!==job.git_branch||!(/^[a-f0-9]{40,64}$/).test(job.git_sha))throw Error('Git mapping mismatch.');
  const git=(...args)=>execFileSync('/usr/bin/git',['-c','core.hooksPath=/dev/null',...args],{cwd,encoding:'utf8',timeout:45000,env:{...process.env,GIT_TERMINAL_PROMPT:'0'},stdio:['ignore','pipe','pipe']}).trim();
  const remote=new URL(git('remote','get-url',p.git.remote));
  if(remote.origin!=='https://git.bisqwitt.dev'||remote.password||remote.search||remote.hash||remote.pathname.toLowerCase()!=='/'+p.git.repo.toLowerCase()+'.git')throw Error('Git remote mismatch.');
  if(git('branch','--show-current')!==p.git.branch||git('status','--porcelain','--untracked-files=no'))throw Error('Git checkout must be clean and on configured branch.');
  git('fetch','--no-tags',p.git.remote,'refs/heads/'+p.git.branch);
  if(git('rev-parse','FETCH_HEAD')!==job.git_sha)throw Error('Push superseded by another commit.');
  git('merge','--ff-only',job.git_sha);
  if(git('rev-parse','HEAD')!==job.git_sha)throw Error('Incorrect checkout.');
}
async function publishIpa(job,p,cwd){
  const file=fs.realpathSync(path.resolve(cwd,p.ipa));
  const size=fs.statSync(file).size;
  const script=[
    'import sys, zipfile, plistlib, json',
    'with zipfile.ZipFile(sys.argv[1]) as z:',
    '    name=next(n for n in z.namelist() if n.startswith("Payload/") and n.endswith(".app/Info.plist") and n.count("/")==2)',
    '    i=plistlib.loads(z.read(name))',
    '    print(json.dumps({"bundleId":i["CFBundleIdentifier"],"version":str(i["CFBundleVersion"]),"title":i.get("CFBundleDisplayName") or i.get("CFBundleName") or "iOS App"}))'
  ].join('\n');
  const metadata=JSON.parse(execFileSync('/usr/bin/python3',['-c',script,file],{encoding:'utf8',timeout:15000,maxBuffer:8192}));
  const {url,fields}=await api('prepare-ipa',{id:job.id,lease:job.lease,artifact:{...metadata,size}});
  const destination=new URL(url);
  if(destination.protocol!=='https:'||destination.username||destination.password||!fields||typeof fields!=='object')throw Error('Invalid upload destination.');
  const form=new FormData();
  for(const [key,value] of Object.entries(fields))form.append(key,String(value));
  form.append('file',await fs.openAsBlob(file,{type:'application/octet-stream'}),path.basename(file));
  const upload=await fetch(destination,{method:'POST',body:form,redirect:'error',signal:AbortSignal.timeout(240000)});
  if(!upload.ok)throw Error('IPA upload failed (HTTP '+upload.status+')');
  await api('confirm-ipa',{id:job.id,lease:job.lease});
}
async function build(job){
  const p=projects.get(job.project);
  let detail='Build gestartet',status='running',reporting=false;
  async function report(){
    if(reporting)return;
    reporting=true;
    try{await api('report',{id:job.id,lease:job.lease,status,detail})}
    catch(e){console.error('Report:',e.message)}
    finally{reporting=false}
  }
  const timer=setInterval(report,10000);
  try{
    if(!p)throw Error('Project not configured.');
    const cwd=fs.realpathSync(p.directory);
    if(job.git_sha){detail='Git-Commit wird synchronisiert';await report();syncGit(job,p,cwd);}
    const started=Date.now();
    for(let i=0;i<p.commands.length;i++){
      detail='Schritt '+(i+1)+'/'+p.commands.length;
      await report();
      await command(p.commands[i],cwd);
    }
    if(p.ipa){
      if(job.git_sha&&fs.statSync(path.resolve(cwd,p.ipa)).mtimeMs<started-1000)throw Error('Build did not produce a fresh IPA.');
      detail='IPA wird in Bisqwitt Storage hochgeladen';
      await report();
      await publishIpa(job,p,cwd);
    }
    status='done';detail=p.ipa?'IPA bereit zur Installation.':'Alle konfigurierten Build-Schritte erfolgreich.';
  }catch(e){console.error(e.message);status='error';detail='Build fehlgeschlagen. Lokale Worker-Ausgabe pruefen.'}
  finally{clearInterval(timer);while(reporting)await delay(100);await report();}
}
console.log('Bisqwitt Mac Worker active, '+projects.size+' configured projects.');
for(;;){
  try{
    const {job}=await api('poll',{projects:[...projects.values()].map(({id,name,git,ipa})=>({id,name,...(git?{git:{repo:git.repo,branch:git.branch},ipa:!!ipa}:{})}))});
    if(job)await build(job);
  }catch(e){console.error('Worker:',e.message)}
  await delay(5000);
}
