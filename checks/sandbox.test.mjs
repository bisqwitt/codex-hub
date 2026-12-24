import {execFileSync} from 'node:child_process';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {once} from 'node:events';
import {request} from 'node:http';
import {createSandboxWorker} from '../sandbox-client.mjs';
import {runSandboxTask} from '../sandbox-runner.mjs';
import {createHub} from '../server.mjs';

const sandboxId='11111111-1111-1111-1111-111111111111',environmentId='22222222-2222-2222-2222-222222222222';
const projectToken='test-project-token';
function mockApi({broken=false}={}){
 const calls=[];
 let name;
 const fetchApi=async(url,options)=>{
   const {method,headers,body}=options;
   calls.push({url,method,headers,body});
   const route=new URL(url).pathname;
   if(route==='/api/v1/shell-sessions'){
     assert.equal(headers['Project-Access-Token'],projectToken);
     assert.deepEqual(JSON.parse(body),{environmentId,instanceId:sandboxId,kind:'sandbox',scope:'shell'});
     return Response.json({token:'sandbox-session-token',baseUrl:'https://ssh.railway.com:2226',expiresInSec:300});
   }
   assert.equal(headers.Authorization,'Bearer sandbox-session-token');
   assert.equal(headers['Project-Access-Token'],undefined);
   if(route==='/http/exec'){
     const data=JSON.parse(body);
     name=data.sessionName;
     assert.match(data.command,/runuser -u codex-worker/);
     assert.equal(data.stdin,true);
     assert.ok(!data.command.includes('user input'));
     return Response.json({sessionName:name,running:true},{status:202});
   }
   if(route==='/http/exec/'+name+'/stdin'){
     assert.equal(new URL(url).search,'?close=true');
     assert.equal(JSON.parse(body).input,'user input; echo nope');
     return new Response(null,{status:204});
   }
   if(route==='/http/exec/'+name+'/logs'){
     const text=[
       {type:'stdout',seq:1,data:JSON.stringify({type:'progress',message:'Codex arbeitet'})+'\n'},
       {type:'stdout',seq:2,data:JSON.stringify({type:'usage',usage:{input_tokens:42,output_tokens:8}})+'\n'},
       {type:'stdout',seq:3,data:JSON.stringify({type:'result',ok:true,value:'remote response'})+'\n'},
       ...(!broken?[{type:'exit',exitCode:0}]:[])
     ].map(v=>JSON.stringify(v)).join('\n')+'\n';
     const bytes=new TextEncoder().encode(text);
     return new Response(new ReadableStream({start(c){c.enqueue(bytes.subarray(0,19));c.enqueue(bytes.subarray(19));c.close()}}));
   }
   if(route==='/http/exec/'+name+'/kill'){
     assert.equal(JSON.parse(body).signal,'TERM');
     return Response.json({delivered:true});
   }
   throw Error('Unexpected route '+route);
 };
 return {fetchApi,calls};
}
const task={kind:'chat',directory:'/data/projects/start',write:false,input:'user input; echo nope'};
test('remote worker uses project-scoped Railway API, fixed command, stdin payload and streamed result',async()=>{
 const {fetchApi,calls}=mockApi();
 const worker=createSandboxWorker({sandboxId,environmentId,projectToken,fetchApi});
 const progress=[],usage=[];
 assert.equal(await worker(task,AbortSignal.timeout(2000),(v,u)=>u?usage.push(u):progress.push(v)),'remote response');
 assert.deepEqual(usage,[{input_tokens:42,output_tokens:8}]);
 assert.ok(progress.includes('Codex arbeitet'));
 assert.ok(calls.every(c=>!c.body?.includes(projectToken)));
});
test('remote worker requests cancellation if the stream ends without a confirmed exit',async()=>{
 const {fetchApi,calls}=mockApi({broken:true});
 const worker=createSandboxWorker({sandboxId,environmentId,projectToken,fetchApi});
 await assert.rejects(worker(task,AbortSignal.timeout(2000)),/nicht abschliessen/);
 assert.ok(calls.some(c=>c.url.endsWith('/kill')));
});
test('VM project paths are checked independently of the hub, and outside paths are rejected',async t=>{
 const temp=fs.mkdtempSync(path.join(os.tmpdir(),'sandbox-path-'));
 const workspace=path.join(temp,'projects'),directory=path.join(workspace,'start');
 fs.mkdirSync(directory,{recursive:true});
 t.after(()=>{fs.rmdirSync(directory);fs.rmdirSync(workspace);fs.rmdirSync(temp)});
 const signal=AbortSignal.timeout(1000),notify=()=>{};
 assert.equal(await runSandboxTask({kind:'project',directory},signal,notify,workspace),fs.realpathSync(directory));
 await assert.rejects(runSandboxTask({kind:'project',directory:temp},signal,notify,workspace),/ausserhalb/);
 await assert.rejects(runSandboxTask({kind:'project',directory:workspace},signal,notify,workspace),/ausserhalb/);
 assert.equal(await runSandboxTask({...task,directory:fs.realpathSync(directory)},signal,notify,workspace,async t=>t.directory),fs.realpathSync(directory));
});
test('hosted remote workspace forwards project validation, diff and chat without local directory access',async t=>{
 const directory=fs.mkdtempSync(path.join(os.tmpdir(),'remote-hub-'));
 const calls=[];
 const code='long test password only';
 const hub=createHub({directory,workspace:'/data/projects',remoteWorkspace:true,passcode:code,worker:async t=>{
   calls.push(t);
   if(t.kind==='project')return t.directory;
   if(t.kind==='diff')return 'modified test.txt';
   return 'Remote OK';
 }});
 hub.listen(0,'127.0.0.1');await once(hub,'listening');
 t.after(async()=>{hub.close();await once(hub,'close');fs.rmSync(directory,{recursive:true,force:true})});
 let session;
 function call(route,data){
   return new Promise((resolve,reject)=>{
     const req=request({hostname:'127.0.0.1',port:hub.address().port,path:route,method:data?'POST':'GET',
       headers:{host:'codex-hub.bisqwitt.dev',origin:'https://codex-hub.bisqwitt.dev','x-forwarded-proto':'https',
       'content-type':'application/json',...(session?{'x-hub-session':session}:{})}},
       async res=>{let s='';for await(const b of res)s+=b;resolve({status:res.statusCode,...JSON.parse(s)})});
     req.on('error',reject);req.end(JSON.stringify(data));
   });
 }
 session=(await call('/login',{code})).session;
 assert.equal((await call('/project',{folder:'/etc',name:'bad'})).status,400);
 const project=await call('/project',{folder:'/data/projects/new-repo',name:'test'});
 assert.equal(project.status,201);
 assert.equal((await call('/diff',{project:project.id})).diff,'modified test.txt');
 assert.equal((await call('/chat',{project:project.id,prompt:'test'})).status,202);
 assert.ok(calls.some(t=>t.kind==='chat'&&t.directory==='/data/projects/new-repo'));
});

test('remote command loads the Hub worker even when the VM worker is outdated',async t=>{
 const {fetchApi,calls}=mockApi();
 await createSandboxWorker({sandboxId,environmentId,projectToken,fetchApi})(task,AbortSignal.timeout(2000));
 const {command}=JSON.parse(calls.find(c=>c.url.endsWith('/http/exec')).body);
 const [,preload]=command.match(/--import="([^"]+)"/);
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'hub-vm-'));
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 for(const file of ['validation.mjs','codex.mjs'])
   fs.copyFileSync(new URL('../'+file,import.meta.url),path.join(dir,file));
 fs.writeFileSync(path.join(dir,'worker.mjs'),'throw Error("old worker")');
 const entry=path.join(dir,'sandbox-runner.mjs');
 fs.writeFileSync(entry,`
   import {commandArgs,availableModels} from './worker.mjs';
   console.log(JSON.stringify(commandArgs({kind:'chat',model:'test-model'},process.cwd()).slice(-3)));
 `);
 const output=execFileSync(process.execPath,['--import',preload,entry],{encoding:'utf8'});
 assert.deepEqual(JSON.parse(output),['--model','test-model','-']);
});
