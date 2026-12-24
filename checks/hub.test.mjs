import {test} from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {createHub} from '../server.mjs';
import {execute,commandArgs,availableModels,listModels} from '../worker.mjs';
import vm from 'node:vm';

test('hub page signs in and issues a one-time token using the tab session',async()=>{
 const html=fs.readFileSync(new URL('../index.html',import.meta.url),'utf8');
 const elements=new Map([...html.matchAll(/<(\w+) [^>]*?id="(\w+)"[^>]*>/g)].map(([tag,type,id])=>
   [id,{tagName:type.toUpperCase(),hidden:tag.includes('hidden'),showModal(){this.open=true}}]));
 const get=id=>elements.get(id);
 const store=new Map();
 const calls=[];
 const context={document:{getElementById:get},setTimeout(){},clearTimeout(){},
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
 const {id}=await r('/chat',{project,prompt:'hello',write:true,model:'test-model'},202);
 assert.equal(calls[0].model,'test-model');
 assert.equal((await r('/thread/'+id)).jobs[0].model,'test-model');
 assert.equal((await r('/job/'+id)).answer,'OK');
 await r('/chat',{project,prompt:'next',thread:id},202);
 assert.match(calls[1].history,/hello/);
 const {token}=await r('/tokens',{label:'first',scope:'ask'},201);
 const other=await r('/tokens',{label:'other',scope:'ask'},201);
 const state=await r('/state');
 assert.ok(!JSON.stringify(state).includes(token));
 await r('/api/generate',{},403,token);
 await r('/v1/jobs',{},401);
 const job=await r('/v1/jobs',{prompt:'wait',project,write:true},202,token);
 assert.deepEqual(calls.at(-1),{kind:'ask',input:'wait'});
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

test('chat model selection respects CLI visibility and leaves automation defaults intact',t=>{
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
 assert.ok(!commandArgs({kind:'ask',model:'test-model'},home).includes('--model'));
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
