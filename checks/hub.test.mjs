import {test} from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {createHub} from '../server.mjs';
import {execute,commandArgs,availableModels,listModels,runCli,API_MODEL} from '../worker.mjs';
import vm from 'node:vm';

test('hub page signs in and issues a one-time token using the tab session',async()=>{
 const html=fs.readFileSync(new URL('../index.html',import.meta.url),'utf8');
 const elements=new Map([...html.matchAll(/<(\w+) [^>]*?id="(\w+)"[^>]*>/g)].map(([tag,type,id])=>
   [id,{tagName:type.toUpperCase(),hidden:tag.includes('hidden'),showModal(){this.open=true}}]));
 const get=id=>elements.get(id);
 get('folder').parentElement={firstChild:{}};
 const store=new Map();
 const calls=[];
 const context={location:{protocol:'https:'},document:{getElementById:get},setTimeout(){},clearTimeout(){},
   sessionStorage:{getItem:k=>store.get(k),setItem:(k,v)=>store.set(k,v),removeItem:k=>store.delete(k)},
   fetch:async(path,options)=>{
     calls.push([path,options.headers['X-Hub-Session']]);
     if(path==='/login')return Response.json({session:'tab'});
     if(!options.headers['X-Hub-Session'])return Response.json({error:'login'},{status:401});
     if(path==='/tokens')return Response.json({token:'test-token'});
     if(path==='/status')return Response.json({status:'connected'});
     return Response.json({projects:[],jobs:[],tokens:[]});
   }};
 vm.runInNewContext(fs.readFileSync(new URL('../ui.js',import.meta.url),'utf8'),context);
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(get('login').hidden,false);
 const event={preventDefault(){}};
 await get('login').onsubmit(event);
 assert.equal(get('app').hidden,false);
 await get('keys').onclick(event);
 await get('issue').onsubmit(event);
 assert.ok(calls.some(([path,value])=>path==='/tokens'&&value==='tab'));
 assert.equal(get('output').textContent,'test-token');
 get('modal').onclose();
 assert.equal(get('output').textContent,'');
});

const proposal={test:'assert tax(10)==2',destination:'tests/test_tax.py',review:'Steuer berechnen',mutations:[
 {before:'0.2',after:'0.3',fault:'rate'}, {before:'*',after:'+',fault:'operator'}]};
const passcode='for-tests-only-abcdefghijkl';
async function serve(t,server){
 server.listen(0,'127.0.0.1');await once(server,'listening');
 t.after(async()=>{server.close();await once(server,'close')});
 const origin='http://127.0.0.1:'+server.address().port;
 let cookie='',session='';
 async function request(route,data,expected=200,token='',from=origin){
   const res=await fetch(origin+route,{method:data?'POST':'GET',headers:{Origin:from,Cookie:cookie,
     'X-Hub-Session':session,Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(data)});
   if(res.headers.has('set-cookie'))cookie=res.headers.get('set-cookie').split(';')[0];
   const result=await res.json();
   if(result.session)session=result.session;
   assert.equal(res.status,expected,JSON.stringify(result.error));
   return result;
 }
 return {origin,request};
}
async function setup(t){
 const directory=fs.mkdtempSync(path.join(os.tmpdir(),'hub-test-'));
 const calls=[];
 const worker=async(task,signal)=>{
   calls.push(task);
   if(task.input==='wait')await new Promise(resolve=>signal.addEventListener('abort',resolve,{once:true}));
   return task.kind==='tests'?proposal:'OK';
 };
 const hub=await serve(t,createHub({directory,passcode,worker}));
 return {...hub,directory,calls};
}
test('browser authentication, workspace and isolated API permissions',async t=>{
 const {origin,request:r,directory,calls}=await setup(t);
 t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
 for(const file of ['/','/ui.js','/ui.css'])assert.equal((await fetch(origin+file)).status,200);
 await r('/state',undefined,401);
 await r('/login',{code:passcode},403,'','https://invalid.test');
 await r('/login',{code:'incorrect'},401);
 await r('/login',{code:passcode});
 const {id:project}=await r('/project',{name:'Demo',folder:directory},201);
 await r('/chat',{project,prompt:'invalid',model:'--help'},400);
 const {id}=await r('/chat',{project,prompt:'hello',write:false,model:'test-model'},202);
 assert.equal(calls[0].model,'test-model');
 assert.equal(calls[0].write,true);
 assert.equal((await r('/thread/'+id)).jobs[0].model,'test-model');
 assert.equal((await r('/job/'+id)).answer,'OK');
 await r('/chat',{project,prompt:'next',thread:id},202);
 assert.match(calls[1].history,/hello/);
 assert.equal(calls[1].write,true);
 const {token}=await r('/tokens',{label:'first',scope:'ask'},201);
 const other=await r('/tokens',{label:'other',scope:'ask'},201);
 const state=await r('/state');
 assert.ok(!JSON.stringify(state).includes(token));
 await r('/api/generate',{},403,token);
 await r('/v1/jobs',{},401);
 const job=await r('/v1/jobs',{prompt:'wait',project,write:true,model:'other-model',reasoningEffort:'high'},202,token);
 assert.deepEqual(calls.at(-1),{kind:'ask',input:'wait',model:API_MODEL});
 await r('/v1/jobs/'+job.id,undefined,404,other.token);
 await r('/revoke',{id:state.tokens.find(k=>k.label==='first').id});
 await r('/v1/jobs/'+job.id,undefined,401,token);
 assert.equal((await r('/job/'+job.id)).status,'cancelled');
 await r('/logout',{});
 await r('/state',undefined,401);
});

test('test tokens accept the Testwerk HTTP contract',async t=>{
 const {origin,request:r,directory}=await setup(t);
 await r('/login',{code:passcode});
 const {token:key}=await r('/tokens',{label:'test',scope:'tests'},201);
 t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
 const data={source:'src/tax.py',revision:'abcdef1234',ref:'main',code:'return amount * 0.2',diff:'+return amount * 0.2'};
 const {run,...output}=await r('/api/generate',{...data,framework:'pytest',language:'Python'},200,key);
 assert.ok(run);
 assert.deepEqual(output,proposal);
});
test('CLI receives isolated API options and a validated structured response',async()=>{
 const runner=async(args,opts,prompt)=>{
   if(args[0]==='login')return true;
   assert.ok(args.includes('read-only')&&args.includes('shell_tool'));
   assert.ok(!args.includes('workspace-write'));
   assert.equal(opts.env.OPENAI_API_KEY,undefined);
   assert.match(prompt,/tax.py/);
   const schema=JSON.parse(fs.readFileSync(path.join(opts.cwd,'schema.json')));
   assert.ok(schema.required.includes('destination'));
   fs.writeFileSync(path.join(opts.cwd,'reply.txt'),JSON.stringify(proposal));
 };
 const task={kind:'tests',input:{source:'tax.py',code:'return amount * 0.2'}};
 assert.deepEqual(await execute(task,new AbortController().signal,()=>{},runner),proposal);
});

test('chat model selection respects CLI visibility and pins all API jobs to Sol medium',t=>{
 const home=fs.mkdtempSync(path.join(os.tmpdir(),'hub-models-'));
 t.after(()=>fs.rmSync(home,{recursive:true,force:true}));
 assert.deepEqual(availableModels(home),[]);
 fs.writeFileSync(path.join(home,'models_cache.json'),JSON.stringify({models:[
   {slug:'test-model',visibility:'list',display_name:'Test'},
   {slug:'hidden',visibility:'hide'},{slug:'--help',visibility:'list'}
 ]}));
 assert.deepEqual(availableModels(home),[{id:'test-model',label:'Test'}]);
 assert.deepEqual(commandArgs({kind:'chat',model:'test-model'},home).slice(-3),['--model','test-model','-']);
 assert.throws(()=>commandArgs({kind:'chat',model:'--help'},home));
 assert.ok(!commandArgs({kind:'chat'},home).includes('--model'));
 for(const kind of ['ask','tests']){
   const args=commandArgs({kind,model:'test-model',reasoningEffort:'high'},home);
   assert.equal(args[args.indexOf('--model')+1],'gpt-6.2-sol');
   assert.equal(args[args.indexOf('-c')+1],'model_reasoning_effort="medium"');
   assert.ok(!args.includes('test-model'));
 }
 assert.ok(!commandArgs({kind:'chat',model:'test-model'},home).some(arg=>arg.startsWith('model_reasoning_effort=')));
});

test('Codex model list handles pagination and excludes hidden and invalid IDs',async()=>{
 const cli=`
 require('node:readline').createInterface({input:process.stdin}).on('line',line=>{
   const {id,method,params}=JSON.parse(line);
   if(method==='initialized')return;
   const result=method==='initialize'?{}:params.cursor==='next'
     ?{data:[{id:'second'}]}
     :{data:[{model:'first',displayName:'First'},{model:'private',hidden:true},{model:'bad id'}],nextCursor:'next'};
   console.log(JSON.stringify({id,result}));
 });`;
 const signal=AbortSignal.timeout(3000);
 assert.deepEqual(await listModels({},signal,[process.execPath,'-e',cli]),[
   {id:'first',label:'First'},{id:'second',label:'second'}
 ]);
 assert.deepEqual(await listModels({},signal,[process.execPath,'-e','process.exit(1)']),[]);
});

const metrics={input_tokens:120,cached_input_tokens:40,output_tokens:30,reasoning_output_tokens:10};
test('API usage counts requests, jobs and reported tokens without leaking credentials or losing revoked keys',async t=>{
 const directory=fs.mkdtempSync(path.join(os.tmpdir(),'hub-usage-'));
 const worker=async(task,signal,notify)=>{
   if(task.input==='missing')return 'OK';
   notify(null,metrics);
   return task.kind==='tests'?proposal:'OK';
 };
 const {request:r}=await serve(t,createHub({directory,passcode,worker}));
 t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
 await r('/api-usage',undefined,401);
 await r('/login',{code:passcode});
 const a=await r('/tokens',{label:'Automation A',scope:'ask'},201);
 const b=await r('/tokens',{label:'Automation B',scope:'tests'},201);
 const idA=(await r('/state')).tokens.find(k=>k.label==='Automation A').id;
 const job=await r('/v1/jobs',{prompt:'Explain something'},202,a.token);
 await r('/v1/jobs/'+job.id,undefined,200,a.token);
 await r('/v1/jobs',{prompt:'missing'},202,a.token);
 await r('/api/generate',{},403,a.token);
 await r('/api/generate',{source:'tax.py',code:'SECRET SOURCE',diff:'SECRET DIFF',framework:'pytest',language:'Python'},200,b.token);
 await r('/revoke',{id:idA});
 await r('/v1/jobs',{prompt:'invalid'},401,a.token);
 const report=await r('/api-usage?days=all');
 assert.deepEqual({...report.totals},{requests:5,jobs:3,measured:2,polls:1,errors:1,input_tokens:240,output_tokens:60,cached_input_tokens:80,reasoning_output_tokens:20});
 assert.equal(report.keys.find(k=>k.id===idA).active,0);
 assert.equal(report.rows.find(r=>r.job_id===job.id).description,'Explain something');
 assert.ok(report.rows.some(r=>r.job_status==='done'&&r.description==='missing'&&r.input_tokens===null));
 assert.ok(report.rows.some(r=>r.scope==='tests'&&r.description.includes('tax.py')));
 for(const secret of [a.token,b.token,'SECRET SOURCE','SECRET DIFF'])assert.ok(!JSON.stringify(report).includes(secret));
 const filtered=await r('/api-usage?days=7&token='+idA);
 assert.equal(filtered.totals.requests,4);
 assert.equal(filtered.totals.input_tokens,120);
 assert.equal(filtered.rows.length,4);
 await r('/logout',{});
 await r('/api-usage?days=all',undefined,401);
});

test('CLI JSON usage event is forwarded without changing the worker result',async()=>{
 const original=process.env.CODEX_BIN;
 process.env.CODEX_BIN=process.execPath;
 const received=[];
 try{
   const script='console.log(JSON.stringify({type:"turn.completed",usage:{input_tokens:10,output_tokens:4,cached_input_tokens:2}}))';
   assert.equal(await runCli(['-e',script],{env:process.env},'',AbortSignal.timeout(5000),(message,usage)=>received.push(usage)),true);
   assert.deepEqual(received,[{input_tokens:10,output_tokens:4,cached_input_tokens:2}]);
 }finally{
   if(original===undefined)delete process.env.CODEX_BIN;
   else process.env.CODEX_BIN=original;
 }
});

test('Git tool is restricted to opted-in chat jobs and keeps credentials out of argv',()=>{
  const key='f'.repeat(64);
  const args=commandArgs({kind:'chat',gitToolKey:key},process.cwd());
  assert.ok(args.some(a=>a.startsWith('mcp_servers.hub_git.url=')));
  assert.ok(!args.join(' ').includes(key));
  for(const kind of ['chat','tests','ask'])assert.ok(!commandArgs({kind},process.cwd()).join(' ').includes('hub_git'));
});
