import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawn} from 'node:child_process';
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
  projects.set(p.id,p);
}
async function api(route,body){
  const response=await fetch(origin+'/mac-worker/'+route,{method:'POST',redirect:'error',signal:AbortSignal.timeout(15000),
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
    for(let i=0;i<p.commands.length;i++){
      detail='Schritt '+(i+1)+'/'+p.commands.length;
      await report();
      await command(p.commands[i],cwd);
    }
    status='done';detail='Alle konfigurierten Build- und Distributionsschritte erfolgreich.';
  }catch(e){console.error(e.message);status='error';detail='Build fehlgeschlagen. Lokale Worker-Ausgabe pruefen.'}
  finally{clearInterval(timer);while(reporting)await delay(100);await report();}
}
console.log('Bisqwitt Mac Worker active, '+projects.size+' configured projects.');
for(;;){
  try{
    const {job}=await api('poll',{projects:[...projects.values()].map(({id,name})=>({id,name}))});
    if(job)await build(job);
  }catch(e){console.error('Worker:',e.message)}
  await delay(5000);
}
