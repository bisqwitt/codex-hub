import {readFileSync} from 'node:fs';
import {gzipSync} from 'node:zlib';
import {randomBytes} from 'node:crypto';
import {gitTaskKinds} from './github-shared.mjs';

const tokenUrl='https://backboard.railway.com/api/v1/shell-sessions';
// The persistent VM may still have a worker from an earlier Hub release.
// Load only the packaged worker for this process. Task data stays on stdin.
const sources=Object.fromEntries(['worker.mjs','github-git.mjs','github-shared.mjs'].map(file=>[file,gzipSync(readFileSync(new URL('./'+file,import.meta.url))).toString('base64')]));
const preload=Buffer.from(`
  import {registerHooks} from 'node:module';
  import {gunzipSync} from 'node:zlib';
  import {pathToFileURL} from 'node:url';
  const sources=new Map(Object.entries(${JSON.stringify(sources)}).map(([file,source])=>[new URL('./'+file,pathToFileURL(process.argv[1])).href,source]));
  registerHooks({load(url,context,next){
    if(!sources.has(url))return next(url,context);
    return {format:'module',source:gunzipSync(Buffer.from(sources.get(url),'base64')),shortCircuit:true};
  }});
`).toString('base64');
const runner='runuser -u codex-worker -- env HOME=/home/codex-worker CODEX_HOME=/home/codex-worker/.codex PATH=/opt/codex-worker/bin:/usr/bin:/bin CODEX_BIN=/opt/codex-worker/node_modules/.bin/codex /opt/codex-worker/bin/node --import="data:text/javascript;base64,'+preload+'" /opt/codex-worker/hub/sandbox-runner.mjs';
const gitRunner='runuser -u codex-git -- env HOME=/home/codex-git PATH=/opt/codex-worker/bin:/usr/bin:/bin /opt/codex-worker/bin/node --import="data:text/javascript;base64,'+preload+'" /opt/codex-worker/hub/github-git.mjs';
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const timeout=(signal,ms)=>signal?AbortSignal.any([signal,AbortSignal.timeout(ms)]):AbortSignal.timeout(ms);
export function createSandboxWorker({sandboxId,environmentId,projectToken,fetchApi=fetch}){
  if(!uuid.test(sandboxId??'')||!uuid.test(environmentId??'')||typeof projectToken!=='string'||!projectToken.trim())
    throw Error('Railway-Sandbox-ID, Environment-ID und Project-Token erforderlich.');
  let session;
  async function getSession(signal,force=false){
    if(!force&&session&&session.expires>Date.now()+15000)return session;
    const res=await fetchApi(tokenUrl,{method:'POST',redirect:'error',signal:timeout(signal,30000),
      headers:{'Project-Access-Token':projectToken,'Content-Type':'application/json'},
      body:JSON.stringify({environmentId,instanceId:sandboxId,kind:'sandbox',scope:'shell'})});
    if(!res.ok)throw Error('Codex Railway-Sandbox nicht erreichbar (HTTP '+res.status+').');
    const v=await res.json();
    const gateway=new URL(v.baseUrl);
    if(gateway.protocol!=='https:'||gateway.hostname!=='ssh.railway.com'||gateway.username||gateway.password||gateway.search||gateway.hash||gateway.pathname!=='/'||
       typeof v.token!=='string'||!v.token||!Number.isFinite(v.expiresInSec)||v.expiresInSec<=0)
      throw Error('Codex Railway-Sandbox: ungueltige Gateway-Antwort.');
    session={base:gateway.origin,token:v.token,expires:Date.now()+v.expiresInSec*1000};
    return session;
  }
  async function request(route,{method='GET',body,contentType='application/json',signal,stream=false}={}){
    for(let i=0;i<2;i++){
      const s=await getSession(signal,i===1);
      const res=await fetchApi(s.base+route,{method,body,redirect:'error',
        signal:stream?signal:timeout(signal,120000),
        headers:{Authorization:'Bearer '+s.token,...(body===undefined?{}:{'Content-Type':contentType})}});
      if(res.status===401&&i===0){await res.body?.cancel();continue}
      return res;
    }
  }
  async function stop(route){
    try{await request(route+'/kill',{method:'POST',body:JSON.stringify({signal:'TERM'}),signal:AbortSignal.timeout(10000)})}catch{}
  }
  return async function remote(task,signal,notify=()=>{}){
    signal.throwIfAborted();
    const name='hub-'+randomBytes(16).toString('hex'),route='/http/exec/'+name;
    let attempted=false,finished=false;
    try{
      notify('Codex Railway-VM wird gestartet');
      attempted=true;
      const started=await request('/http/exec',{method:'POST',signal,body:JSON.stringify({
        command:gitTaskKinds.has(task.kind)?gitRunner:runner,sessionName:name,cwd:'/opt/codex-worker/hub',stdin:true,
        timeoutSec:task.kind==='chat'?1800:task.kind==='status'||task.kind==='project'||task.kind==='diff'?60:180
      })});
      if(!started.ok)throw Error('Codex Railway-VM konnte nicht starten (HTTP '+started.status+').');
      const startInfo=await started.json();
      if(startInfo.sessionName!==name)throw Error('Codex Railway-VM: ungueltige Auftrags-ID.');
      const input=await request(route+'/stdin?close=true',{method:'POST',signal,
        contentType:'application/octet-stream',body:JSON.stringify(task)});
      if(!input.ok)throw Error('Codex Auftrag konnte nicht an die Railway-VM gesendet werden.');
      const logs=await request(route+'/logs?follow=true',{signal,stream:true});
      if(!logs.ok||!logs.body)throw Error('Codex Railway-VM: Ausgabe nicht erreichbar.');
      const decoder=new TextDecoder();
      let pending='',stdout='',total=0,answer,exit;
      function parseLine(line){
        if(!line.trim())return;
        const e=JSON.parse(line);
        if(e.type==='truncated')throw Error('Codex Railway-VM: Ausgabe abgeschnitten.');
        if(e.type==='stdout'){
          stdout+=e.data;
          let index;
          while((index=stdout.indexOf('\n'))>=0){
            const text=stdout.slice(0,index);stdout=stdout.slice(index+1);
            if(!text.trim())continue;
            const message=JSON.parse(text);
            if(message.type==='progress'&&typeof message.message==='string')notify(message.message.slice(0,200));
            if(message.type==='usage')notify(null,message.usage);
            if(message.type==='result')answer=message;
          }
        }
        if(e.type==='exit'){exit=e;finished=true}
      }
      for await(const chunk of logs.body){
        total+=chunk.length;
        if(total>4000000)throw Error('Codex Railway-VM: Ausgabe zu gross.');
        pending+=decoder.decode(chunk,{stream:true});
        let index;
        while((index=pending.indexOf('\n'))>=0){
          parseLine(pending.slice(0,index));pending=pending.slice(index+1);
        }
      }
      pending+=decoder.decode();
      if(pending.trim())parseLine(pending);
      signal.throwIfAborted();
      if(!exit||exit.exitCode!==0||!answer||answer.ok!==true)
        throw Error(typeof answer?.error==='string'&&/^(GitHub |Codex|Bitte in der Codex|Keine verwendbare|Unvollst)/.test(answer.error)?answer.error:'Codex Railway-VM konnte den Auftrag nicht abschliessen.');
      return answer.value;
    }catch(error){
      if(attempted&&!finished)await stop(route);
      if(signal.aborted)throw signal.reason;
      if(error.message.startsWith('GitHub ')||error.message.startsWith('Codex')||error.message.startsWith('Bitte in der Codex'))throw error;
      throw Error('Codex Railway-VM konnte nicht erreicht werden.');
    }
  };
}
