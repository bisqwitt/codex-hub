import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {once} from 'node:events';
import vm from 'node:vm';
import {createHub} from '../server.mjs';

test('project folders persist, group independent conversations, constrain repository selection and preserve chats on removal',async t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'hub-folders-'));
 const directory=path.join(root,'state'),a=path.join(root,'repo-a'),b=path.join(root,'repo-b');
 fs.mkdirSync(a);fs.mkdirSync(b);fs.writeFileSync(path.join(a,'unchanged.txt'),'safe');
 const passcode='fixture-only-long-password',calls=[];
 let hub,origin,session='';
 async function stop(){if(hub){const instance=hub;hub=null;await new Promise(resolve=>instance.close(resolve))}}
 t.after(async()=>{await stop();fs.rmSync(root,{recursive:true,force:true})});
 async function boot(){
   hub=createHub({directory,passcode,worker:async task=>{calls.push(task);return 'Answer'}});
   hub.listen(0,'127.0.0.1');await once(hub,'listening');
   origin='http://127.0.0.1:'+hub.address().port;session='';
 }
 async function call(route,data,expected=200){
   const r=await fetch(origin+route,{method:data===undefined?'GET':'POST',headers:{Origin:origin,'Content-Type':'application/json','X-Hub-Session':session},body:JSON.stringify(data)});
   const result=await r.json();
   assert.equal(r.status,expected,route+': '+JSON.stringify(result));
   return result;
 }
 async function chat(fields){
   const result=await call('/chat',fields,202);
   const job=await call('/job/'+result.id);
   assert.equal(job.status,'done');
   return result;
 }
 await boot();
 await call('/folders/create',{name:'Not logged in'},401);
 session=(await call('/login',{code:passcode})).session;
 const initial=await call('/state');assert.deepEqual(initial.folders,[]);assert.deepEqual(initial.threads,[]);
 const p1=(await call('/project',{name:'Workspace A',folder:a},201)).id;
 const p2=(await call('/project',{name:'Workspace B',folder:b},201)).id;
 const existing=await chat({project:p1,prompt:'Existing unfiled'});
 const alpha=(await call('/folders/create',{name:'Folder A'},201)).id;
 const beta=(await call('/folders/create',{name:'Folder B',project:p2},201)).id;
 await call('/chat',{project:p1,folder:alpha,prompt:'Cannot chat before connection'},409);
 await call('/folders/link',{id:alpha,project:p1});
 const first=await chat({project:p1,folder:alpha,prompt:'First conversation'});
 const second=await chat({project:p1,folder:alpha,prompt:'Second conversation'});
 assert.notEqual(first.thread,second.thread);
 const follow=await chat({project:p1,folder:alpha,thread:first.thread,prompt:'Follow-up'});
 assert.equal(follow.thread,first.thread);
 assert.match(calls.at(-1).history,/First conversation/);
 let state=await call('/state');
 assert.equal(state.threads.length,3);
 assert.equal(state.threads.find(j=>j.thread===first.thread).title,'First conversation');
 assert.equal(state.threads.find(j=>j.thread===first.thread).id,follow.id);
 assert.equal(state.threads.find(j=>j.thread===first.thread).folder_id,alpha);
 assert.equal(state.threads.find(j=>j.thread===existing.thread).folder_id,null);
 const history=await call('/thread/'+first.thread);
 assert.deepEqual(history.jobs.map(j=>j.title),['First conversation','Follow-up']);
 assert.equal(history.total,2);
 await call('/chat',{project:p2,folder:alpha,prompt:'Wrong repo'},409);
 await call('/chat',{project:p2,folder:beta,thread:first.thread,prompt:'Wrong repo in existing thread'},409);
 await call('/folders/move',{thread:first.thread,folder:beta},409);
 await call('/folders/link',{id:alpha,project:p2},409);
 await call('/folders/update',{id:alpha,name:'Renamed',project:p1});
 const gamma=(await call('/folders/create',{name:'Folder C'},201)).id;
 await call('/folders/move',{thread:existing.thread,folder:gamma});
 assert.equal((await call('/state')).folders.find(f=>f.id===gamma).project_id,p1);
 await call('/folders/move',{thread:second.thread,folder:null});
 assert.equal((await call('/state')).threads.find(j=>j.thread===second.thread).folder_id,null);
 await stop();await boot();
 session=(await call('/login',{code:passcode})).session;
 state=await call('/state');assert.equal(state.folders.find(f=>f.id===alpha).name,'Renamed');
 assert.equal(state.folders.find(f=>f.id===alpha).project_id,p1);
 assert.equal(state.threads.find(j=>j.thread===first.thread).folder_id,alpha);
 await call('/folders/delete',{id:alpha},400);
 await call('/folders/delete',{id:alpha,confirm:true});
 state=await call('/state');
 assert.ok(!state.folders.some(f=>f.id===alpha));
 assert.equal(state.threads.find(j=>j.thread===first.thread).folder_id,null);
 assert.equal((await call('/thread/'+first.thread)).total,2);
 assert.ok(state.projects.some(p=>p.id===p1));
 assert.equal(fs.readFileSync(path.join(a,'unchanged.txt'),'utf8'),'safe');
});
test('folder UI creates empty folder, connects imported repo, and starts independent conversations',async()=>{
 const html=fs.readFileSync(new URL('../index.html',import.meta.url),'utf8');
 const elements=new Map([...html.matchAll(/<(\w+) [^>]*?id="(\w+)"[^>]*>/g)].map(([tag,type,id])=>{
   let markup='';
   return [id,{
     tagName:type.toUpperCase(),hidden:tag.includes('hidden'),value:'',dataset:{},
     showModal(){this.open=true},close(){this.open=false;this.onclose?.()},
     get innerHTML(){return markup},
     set innerHTML(value){markup=value;if(this.tagName==='SELECT')this.value=value.match(/<option value="([^"]*)"/)?.[1]||''}
   }];
 }));
 const get=id=>elements.get(id),calls=[];
 const state={githubEnabled:true,gitBusy:false,projects:[],folders:[],threads:[],jobs:[],tokens:[]};
 const response=async(route,options)=>{
   const body=options.body?JSON.parse(options.body):null;
   calls.push({route,body});
   if(route==='/state')return Response.json(state);
   if(route==='/status')return Response.json({status:'Connected'});
   if(route==='/folders/create'){state.folders.push({id:'folder1',name:body.name,project_id:null});return Response.json({id:'folder1'})}
   if(route==='/github/repos')return Response.json({repositories:[{fullName:'fixture/repo',branch:'main'}]});
   if(route==='/github/import'){
     state.projects.push({id:'repo1',name:'fixture/repo',repo:'fixture/repo',folder:'/data/projects/github/fixture/repo',branch:'main'});
     return Response.json({id:'repo1'});
   }
   if(route==='/folders/link'){
     assert.deepEqual(body,{id:'folder1',project:'repo1'});
     state.folders[0].project_id=body.project;return Response.json({ok:true});
   }
   if(route==='/chat'){
     assert.equal(body.project,'repo1');assert.equal(body.folder,'folder1');
     const id='job'+(state.jobs.length+1),thread=body.thread||id;
     const job={id,thread,kind:'chat',project:'repo1',folder_id:'folder1',created:Date.now(),title:body.prompt,status:'done',detail:'',answer:'OK'};
     state.jobs.unshift(job);
     if(!body.thread)state.threads.unshift(job);
     return Response.json({id,thread});
   }
   if(route.startsWith('/thread/'))return Response.json({total:1,jobs:state.jobs.filter(j=>j.thread===route.slice(8))});
   throw Error('Unexpected route '+route);
 };
 const context={document:{getElementById:get},setTimeout(){},clearTimeout(){},sessionStorage:{getItem:()=> 'fixture-session'},fetch:response};
 vm.runInNewContext(fs.readFileSync(new URL('../ui.js',import.meta.url),'utf8'),context);
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(get('app').hidden,false);
 assert.equal(get('recent').innerHTML,'');
 const event={preventDefault(){}};
 await get('folderCreate').onclick(event);
 get('folderName').value='My Project';
 await get('folderForm').onsubmit(event);
 assert.equal(get('folderContext').textContent,'My Project');
 assert.equal(get('composer').hidden,true);
 assert.equal(get('githubImport').textContent,'Repository verbinden');
 await get('githubImport').onclick(event);
 await get('githubForm').onsubmit(event);
 assert.equal(get('projects').value,'repo1');
 assert.equal(get('projects').disabled,true);
 assert.equal(get('composer').hidden,false);
 get('prompt').value='First task';
 await get('composer').onsubmit(event);
 assert.match(get('recent').innerHTML,/First task/);
 await get('recent').onclick({...event,target:{dataset:{folder:'folder1'}}});
 get('prompt').value='Second task';
 await get('composer').onsubmit(event);
 assert.match(get('recent').innerHTML,/First task/);
 assert.match(get('recent').innerHTML,/Second task/);
 const chats=calls.filter(c=>c.route==='/chat');
 assert.equal(chats.length,2);
 assert.ok(chats.every(c=>c.body.folder==='folder1'&&!c.body.thread&&c.body.write===true));
 assert.equal(get('mode'),undefined);
 await get('projectNav').onclick(event);
 assert.equal(get('projectView').hidden,false);
 assert.equal(get('chat').hidden,true);
 assert.match(get('projectList').innerHTML,/fixture\/repo/);
 get('projectSearch').value='missing';get('projectSearch').oninput();
 assert.doesNotMatch(get('projectList').innerHTML,/fixture\/repo/);
 await get('chatNav').onclick(event);
 assert.equal(get('chat').hidden,false);
 assert.equal(get('projectView').hidden,true);
});