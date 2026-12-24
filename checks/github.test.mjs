import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import net from 'node:net';
import {once} from 'node:events';
import {request} from 'node:http';
import {createGitManager} from '../github-git.mjs';
import {createHub} from '../server.mjs';
import {createGitHubClient} from '../github-api.mjs';

const repo='bisqwitt/bisqwitt-hub',branch='main',sha='a'.repeat(40),fingerprint='b'.repeat(64);
const author={name:'bisqwitt',email:'123+bisqwitt@users.noreply.github.com'};
const token='test-only-github-token';
function temp(t,prefix,cleanup=true){
 const folder=fs.realpathSync(fs.mkdtempSync(path.join(process.platform==='win32'&&prefix==='hub-git-'?path.resolve(import.meta.dirname,'..'):os.tmpdir(),prefix)));
 if(cleanup)t.after(()=>fs.rmSync(folder,{recursive:true,force:true}));
 return folder;
}
test('real Git import, review, stale review rejection, secret guard, push and pull (transport on Linux)',t=>{
 const root=temp(t,'hub-git-');
 const remote=path.join(root,'remote.git'),seed=path.join(root,'seed'),work=path.join(root,'projects'),meta=path.join(root,'metadata');
 for(const folder of [seed,work,meta])fs.mkdirSync(folder);
 const git=(cwd,...a)=>execFileSync('git',['-c','core.longpaths=true','-c','user.name=Fixture','-c','user.email=fixture@example.invalid','-c','core.autocrlf=false',...a],{cwd,encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim();
 git(seed,'init','--initial-branch=main');
 fs.writeFileSync(path.join(seed,'README.md'),'Before\n');
 git(seed,'add','.');git(seed,'commit','-m','Initial');
 if(process.platform!=='win32')git(root,'clone','--bare','--local',seed,remote);
 git(seed,'remote','add','origin',remote);
 if(process.platform!=='win32'){git(seed,'fetch','origin');git(seed,'branch','--set-upstream-to=origin/main','main')}
 const manage=createGitManager({workRoot:work,metadataRoot:meta,gitHome:root,remoteUrl:()=>remote,allowFile:true});
 const run=(kind,fields={})=>manage({kind,repo,branch,...fields});
 let folder;
 if(process.platform==='win32'){
   // Set up identical Git metadata without MSYS-based clone transport in this restricted Windows host.
   folder=path.join(work,'bisqwitt','bisqwitt-hub');
   fs.mkdirSync(folder,{recursive:true});
   const gitDir=path.join(meta,createHash('sha256').update(repo).digest('hex'));
   git(folder,'init','--initial-branch=main','--separate-git-dir='+gitDir);
   fs.writeFileSync(path.join(folder,'README.md'),'Before\n');
   git(folder,'add','.');git(folder,'commit','-m','Initial');
   git(folder,'remote','add','origin',remote);
   git(folder,'update-ref','refs/remotes/origin/main',git(folder,'rev-parse','HEAD'));
   assert.equal(run('github-import').folder,folder);
 }else({folder}=run('github-import'));
 assert.equal(folder,path.join(work,'bisqwitt','bisqwitt-hub'));
 assert.equal(run('github-review').dirty,false);
 fs.writeFileSync(path.join(folder,'README.md'),'After\n');
 fs.writeFileSync(path.join(folder,'new.txt'),'New content\n');
 let review=run('github-review');
 assert.ok(review.dirty);assert.match(review.diff,/After/);assert.match(review.diff,/New content/);
 assert.throws(()=>run('github-pull'),/Pull blockiert/);
 fs.writeFileSync(path.join(folder,'new.txt'),'Changed after review\n');
 assert.throws(()=>run('github-push',{fingerprint:review.fingerprint,message:'Update',author}),/Vorschau/);
 fs.writeFileSync(path.join(folder,'.env'),'FAKE_SECRET=test\n');
 review=run('github-review');
 assert.deepEqual(review.blockedFiles,['.env']);
 assert.throws(()=>run('github-push',{fingerprint:review.fingerprint,message:'Update',author}),/Geheimdateien/);
 fs.unlinkSync(path.join(folder,'.env'));
 review=run('github-review');
 // Git for Windows uses an MSYS shell for local transport, unavailable in restricted desktop sandboxes.
 // The production Linux container runs this full branch.
 if(process.platform==='win32'){t.diagnostic('Windows: local Git transport push/pull exercised by the Linux test run.');return}
 const pushed=run('github-push',{fingerprint:review.fingerprint,author});
 assert.equal(pushed.message,'2 Dateien aktualisieren');
 assert.equal(git(remote,'log','-1','--format=%s','main'),pushed.message);
 assert.equal(git(remote,'rev-parse','main'),pushed.head);
 assert.equal(git(remote,'show','main:README.md'),'After');
 assert.equal(git(remote,'show','main:new.txt'),'Changed after review');
 assert.equal(run('github-review').dirty,false);
 git(seed,'pull','--ff-only');
 fs.writeFileSync(path.join(seed,'README.md'),'Remote update\n');
 git(seed,'add','.');git(seed,'commit','-m','Remote');git(seed,'push');
 const pulled=run('github-pull');
 assert.equal(pulled.head,git(remote,'rev-parse','main'));
 assert.match(fs.readFileSync(path.join(folder,'README.md'),'utf8'),/Remote update/);
});
const repoInfo={full_name:repo,default_branch:branch,private:true,permissions:{push:true}};
function githubMock(url,options){
 assert.ok(url.startsWith('https://api.github.com/'));
 assert.equal(options.redirect,'error');assert.equal(options.headers.Authorization,'Bearer '+token);
 const route=new URL(url).pathname;
 if(route==='/user/repos')return Response.json([repoInfo]);
 if(route==='/repos/'+repo)return Response.json(repoInfo);
 if(route==='/user')return Response.json({login:'bisqwitt',id:123});
 if(route.endsWith('/status'))return Response.json({statuses:[{context:'Railway',state:'success'}]});
 if(route.endsWith('/check-runs'))return Response.json({check_runs:[]});
 if(route.endsWith('/deployments'))return Response.json([]);
 throw Error('Unexpected request: '+route);
}
test('GitHub client lists selected repos and only reports returned status',async()=>{
 const client=createGitHubClient({token,fetchApi:githubMock});
 assert.deepEqual((await client.repositories()).map(r=>r.fullName),[repo]);
 assert.deepEqual(await client.author(),author);
 assert.deepEqual(await client.deployment(repo,sha),{sha,reported:[{name:'Railway',state:'success'}]});
});
test('Hub GitHub endpoints require a browser login and confirmation, never expose PAT to Codex',async t=>{
 const directory=temp(t,'hub-github-api-',false),calls=[],code='test-password-at-least-20';
 const hub=createHub({directory,workspace:'/data/projects',remoteWorkspace:true,passcode:code,githubToken:token,githubFetch:githubMock,worker:async task=>{
   calls.push(task);
   if(task.kind==='github-import')return {folder:'/data/projects/github/'+repo};
   if(task.kind==='github-review')return {head:sha,branch,status:' M README.md',diff:'test diff',dirty:true,ahead:0,behind:0,blockedFiles:[],fingerprint};
   if(task.kind==='github-push')return {head:sha,repo,branch};
   return 'OK';
 }});
 hub.listen(0,'127.0.0.1');await once(hub,'listening');
 t.after(async()=>{hub.close();await once(hub,'close');fs.rmSync(directory,{recursive:true,force:true})});
 let session='';
 function call(route,data,origin='https://codex-hub.bisqwitt.dev'){
   return new Promise((resolve,reject)=>{
     const req=request({hostname:'127.0.0.1',port:hub.address().port,path:route,method:data?'POST':'GET',
       headers:{host:'codex-hub.bisqwitt.dev',origin,'x-forwarded-proto':'https','content-type':'application/json','x-hub-session':session}},
       async res=>{let s='';for await(const b of res)s+=b;resolve({status:res.statusCode,...JSON.parse(s)})});
     req.on('error',reject);req.end(JSON.stringify(data));
   });
 }
 assert.equal((await call('/github/repos')).status,401);
 session=(await call('/login',{code})).session;
 assert.ok(session);
 assert.equal((await call('/github/repos')).repositories[0].fullName,repo);
 const imported=await call('/github/import',{repo});
 assert.equal(imported.status,201,JSON.stringify(imported));
 const project=imported.id;
 assert.equal((await call('/github/review',{project})).fingerprint,fingerprint);
 assert.equal((await call('/github/push',{project,fingerprint,message:'Update'})).status,400);
 assert.equal((await call('/github/push',{project,fingerprint,message:'Update',confirm:true},'https://invalid.test')).status,403);
 assert.ok(!calls.some(t=>t.kind==='github-push'));
 const pushed=await call('/github/push',{project,fingerprint,confirm:true});
 assert.equal(pushed.head,sha,JSON.stringify(pushed));
 assert.equal(calls.find(t=>t.kind==='github-push').githubToken,token);
 assert.equal((await call('/github/deployment',{project})).reported[0].state,'success');
 const state=await call('/state');
 assert.ok(state.githubEnabled);
 assert.equal(state.projects[0].repo,repo);
 assert.ok(!JSON.stringify(state).includes(token));
 assert.equal((await call('/chat',{project,prompt:'Update design',write:true})).status,202);
 assert.ok(calls.some(t=>t.kind==='chat'&&t.directory==='/data/projects/github/'+repo));
 assert.ok(!JSON.stringify(calls.find(t=>t.kind==='chat')).includes(token));
});