import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createGiteaClient} from '../gitea-api.mjs';

const repo='bisqwitt/mise',branch='main';
test('Gitea creates private initialized repositories',async()=>{
  const requests=[];
  const repository={full_name:repo,default_branch:branch,private:true,permissions:{push:true}};
  const git=createGiteaClient({token:'test-only-token',fetchApi:async(url,options)=>{
    requests.push({url,options});
    const data=url.endsWith('/hooks')&&options.method==='GET'?[]:repository;
    return new Response(JSON.stringify(data),{status:200});
  }});
  assert.equal((await git.create('mise')).fullName,repo);
  assert.deepEqual(JSON.parse(requests[0].options.body),{name:'mise',private:true,auto_init:true,default_branch:'main'});
  await assert.rejects(()=>git.create('../bad'),{status:400});
});
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {once} from 'node:events';
import {request} from 'node:http';
import {createHub} from '../server.mjs';
test('Hub creates and connects a Gitea project, leaves builds to the lobby',async t=>{
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'gitea-hub-')),code='test-code-abcdefghijklmnop';
  const calls=[],repoInfo={full_name:repo,default_branch:branch,private:true};
  const hub=createHub({directory,workspace:'/data/projects',remoteWorkspace:true,passcode:code,giteaToken:'test-token',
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
  assert.ok(!calls.some(c=>c.url.endsWith('/hooks')));
});
