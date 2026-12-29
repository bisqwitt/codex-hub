import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {createGiteaClient,pushEvent,hookUrl} from '../gitea-api.mjs';
import {createMacBuilds} from '../mac-builds.mjs';

const repo='bisqwitt/mise',branch='main',sha='a'.repeat(40),secret='test-only-webhook-secret';
test('Gitea creates private initialized repositories and installs a signed push hook',async()=>{
  const requests=[];
  const repository={full_name:repo,default_branch:branch,private:true,permissions:{push:true}};
  const git=createGiteaClient({token:'test-only-token',fetchApi:async(url,options)=>{
    requests.push({url,options});
    const data=url.endsWith('/hooks')&&options.method==='GET'?[]:repository;
    return new Response(JSON.stringify(data),{status:200});
  }});
  assert.equal((await git.create('mise')).fullName,repo);
  assert.deepEqual(JSON.parse(requests[0].options.body),{name:'mise',private:true,auto_init:true,default_branch:'main'});
  await git.ensureHook(repo,secret);
  assert.equal(requests[2].options.method,'POST');
  assert.deepEqual(JSON.parse(requests[2].options.body).config,{url:hookUrl,content_type:'json',secret});
  await assert.rejects(()=>git.create('../bad'),{status:400});
});
test('Gitea webhook checks raw signature, event and branch',()=>{
  const raw=Buffer.from(JSON.stringify({repository:{full_name:repo},ref:'refs/heads/main',after:sha}));
  const sig=createHmac('sha256',secret).update(raw).digest('hex');
  assert.deepEqual(pushEvent(raw,sig,'push',secret),{repo,branch,sha});
  assert.throws(()=>pushEvent(raw,'0'.repeat(64),'push',secret),{status:401});
  assert.equal(pushEvent(raw,sig,'create',secret),null);
});
test('linked Mac project queues signed commits while offline, deduplicates and requires uploaded IPA',()=>{
  let now=100000;const db=new DatabaseSync(':memory:');const mac=createMacBuilds(db,()=>now);
  mac.pair();const projects=[{id:'mise',name:'Mise',git:{repo,branch},ipa:true}];
  mac.poll({projects});
  assert.throws(()=>mac.link(repo,'other','mise'),{status:409});
  mac.link(repo,branch,'mise');now+=100000;
  assert.equal(mac.state().online,false);
  assert.equal(mac.enqueueAutomatic({repo,branch:'other',sha}).ignored,true);
  const {id}=mac.enqueueAutomatic({repo,branch,sha});
  assert.equal(mac.enqueueAutomatic({repo,branch,sha}).id,id);
  const {job}=mac.poll({projects});assert.equal(job.git_sha,sha);
  assert.throws(()=>mac.report({id,lease:job.lease,status:'done'}),{status:409});
  mac.report({id,lease:job.lease,status:'error'});
  mac.unlink('mise');assert.equal(mac.enqueueAutomatic({repo,branch,sha:'b'.repeat(40)}).ignored,true);
  db.close();
});


import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {once} from 'node:events';
import {request} from 'node:http';
import {createHub} from '../server.mjs';
test('Hub creates and connects a Gitea project, installs hook and accepts a push without browser session',async t=>{
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'gitea-hub-')),code='test-code-abcdefghijklmnop';
  const calls=[],repoInfo={full_name:repo,default_branch:branch,private:true};
  const hub=createHub({directory,workspace:'/data/projects',remoteWorkspace:true,passcode:code,giteaToken:'test-token',giteaWebhookSecret:secret,
    giteaFetch:async(url,options)=>{calls.push({url,options});return new Response(JSON.stringify(url.endsWith('/hooks')&&options.method==='GET'?[]:repoInfo))},
    worker:async task=>{assert.equal(task.provider,'gitea');assert.equal(task.gitUsername,'bisqwitt');return {folder:'/data/projects/gitea/'+repo}}});
  hub.listen(0,'127.0.0.1');await once(hub,'listening');
  t.after(async()=>{hub.close();await once(hub,'close');fs.rmSync(directory,{recursive:true,force:true})});
  const base='http://127.0.0.1:'+hub.address().port,origin='https://codex-hub.bisqwitt.dev';
  let session;
  function api(route,data,headers={}){
    return new Promise((resolve,reject)=>{const req=request({hostname:'127.0.0.1',port:hub.address().port,path:route,method:data===undefined?'GET':'POST',headers:{Host:'codex-hub.bisqwitt.dev','X-Forwarded-Proto':'https',Origin:origin,'Content-Type':'application/json',...(session?{'X-Hub-Session':session}:{}),...headers}},async res=>{let s='';for await(const b of res)s+=b;resolve({status:res.statusCode,...JSON.parse(s)})});req.on('error',reject);req.end(JSON.stringify(data));});
  }
  session=(await api('/login',{code})).session;assert.ok(session);
  const p=await api('/gitea/create',{name:'mise'});assert.equal(p.status,201,JSON.stringify(p));
  assert.equal((await api('/state')).projects[0].provider,'gitea');
  const {token}=await api('/mac-builds/pair',{});
  const auth={Authorization:'Bearer '+token};
  const projects=[{id:'mise',name:'Mise',git:{repo,branch},ipa:true}];
  await api('/mac-worker/poll',{projects},auth);
  assert.equal((await api('/mac-builds/link',{project:p.id,macProject:'mise'})).status,200);
  assert.ok(calls.some(c=>c.url.endsWith('/hooks')&&c.options.method==='POST'));
  session=null;
  const push={repository:{full_name:repo},ref:'refs/heads/main',after:sha};
  const signature=createHmac('sha256',secret).update(JSON.stringify(push)).digest('hex');
  const incoming=await api('/gitea/webhook',push,{'X-Gitea-Signature':signature,'X-Gitea-Event':'push'});
  assert.equal(incoming.status,200);assert.ok(incoming.id);
  const {job}=await api('/mac-worker/poll',{projects},auth);
  assert.equal(job.id,incoming.id);assert.equal(job.git_sha,sha);
});

