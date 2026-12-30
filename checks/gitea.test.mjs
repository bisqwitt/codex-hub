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
import {createHub,afterPull} from '../server.mjs';
test('Hub creates and connects a Gitea project, leaves builds to the lobby',async t=>{
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'gitea-hub-')),code='test-code-abcdefghijklmnop';
  const tasks=[];let blocked=false;
  const calls=[],repoInfo={full_name:repo,default_branch:branch,private:true};
  const hub=createHub({directory,workspace:'/data/projects',remoteWorkspace:true,passcode:code,giteaToken:'test-token',
    giteaFetch:async(url,options)=>{calls.push({url,options});return new Response(JSON.stringify(url.endsWith('/hooks')&&options.method==='GET'?[]:repoInfo))},
    worker:async task=>{
      tasks.push(task);
      if(task.kind==='chat'&&task.input==='Arbeite mit dem neuesten Stand'){
        const rpc=(method,params={})=>api('/internal/agent/git',{jsonrpc:'2.0',id:1,method,params},{authorization:'Bearer '+task.gitToolKey});
        assert.ok((await rpc('initialize')).result.capabilities.tools);
        assert.equal((await rpc('tools/list')).result.tools[0].name,'git_pull');
        assert.equal((await rpc('tools/call',{name:'git_pull',arguments:{repo:'other/repo'}})).error.code,-32602);
        const pull=()=>rpc('tools/call',{name:'git_pull',arguments:{}});
        const result=await pull();
        assert.equal((await pull()).result.isError,true);
        return result.result.content[0].text;
      }
      if(task.kind==='chat')return 'Fertig';
      if(task.kind==='github-pull'){
        if(blocked)throw Error('GitHub Pull blockiert: Es gibt ungesicherte Aenderungen.');
        return {head:'a'.repeat(40),branch,dirty:false,behind:0};
      }
      assert.equal(task.provider,'gitea');assert.equal(task.gitUsername,'bisqwitt');return {folder:'/data/projects/gitea/'+repo}}});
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
  async function chat(prompt,thread){
    const job=await api('/chat',{project:p.id,prompt,thread});
    assert.equal(job.status,202);
    return api('/job/'+job.id);
  }
  const sync=await chat('pulle als erstes damit du auf dem aktuellsten stand bist');
  assert.match(sync.answer,/Git-Pull erfolgreich.*aaaaaaaaa/);
  assert.equal(tasks.at(-1).kind,'github-pull');
  const retry=await chat('versuch jetzt nochmal',sync.thread);
  assert.match(retry.answer,/Git-Pull erfolgreich/);
  assert.equal(retry.title,'versuch jetzt nochmal');
  assert.equal(tasks.at(-1).kind,'github-pull');
  await chat('noch mal',sync.thread);
  assert.equal(tasks.at(-1).kind,'github-pull');
  await chat('versuch jetzt nochmal');
  assert.equal(tasks.at(-1).kind,'chat');
  await chat('Erkläre das Projekt',sync.thread);
  await chat('versuch jetzt nochmal',sync.thread);
  assert.equal(tasks.at(-1).kind,'chat');
  const combined=await chat('Bitte pulle zuerst und dann ändere das Design');
  assert.match(combined.answer,/Fertig/);
  assert.deepEqual(tasks.slice(-2).map(t=>t.kind),['github-pull','chat']);
  assert.equal(tasks.at(-2).githubToken,'test-token');
  assert.equal(tasks.at(-2).provider,'gitea');
  assert.equal(tasks.at(-2).repo,repo);
  assert.match(tasks.at(-1).input,/ändere das Design/);
  assert.ok(!JSON.stringify(tasks.at(-1)).includes('test-token'));
  const agent=await api('/chat',{project:p.id,prompt:'Arbeite mit dem neuesten Stand'});
  let finished;
  for(let i=0;i<100;i++){
    finished=await api('/job/'+agent.id);
    if(finished.status!=='running')break;
    await new Promise(resolve=>setTimeout(resolve,10));
  }
  assert.equal(finished.status,'done',JSON.stringify(finished));
  assert.match(finished.answer,/Git-Pull erfolgreich/);
  assert.deepEqual(tasks.slice(-2).map(t=>t.kind),['chat','github-pull']);
  assert.equal(tasks.at(-1).repo,repo);
  assert.ok(!JSON.stringify(tasks.at(-2)).includes('test-token'));
  const expired={authorization:'Bearer '+tasks.at(-2).gitToolKey};
  assert.equal((await api('/internal/agent/git',{method:'tools/list'},expired)).status,401);
  blocked=true;
  const failed=await chat('/pull: ändere das Design');
  assert.equal(failed.status,'error');
  assert.match(failed.detail,/lokale Änderungen/);
  assert.equal(tasks.at(-1).kind,'github-pull');
});

test('Only direct pull requests at the beginning of the current message trigger Git',()=>{
  for(const prompt of ['Wie funktioniert git pull?', 'git pull --rebase','Bitte nicht pullen','pull request erstellen','pulle zuerst nicht','Text: git pull','git pull?','git pull origin other'])
    assert.equal(afterPull(prompt),null,prompt);
  assert.equal(afterPull('git pull'),'');
  assert.equal(afterPull('Pulle als erstes, damit du auf dem aktuellsten Stand bist. Danach teste die App.'),'teste die App.');
  assert.equal(afterPull('/pull\nPrüfe den Chat'),'Prüfe den Chat');
});
