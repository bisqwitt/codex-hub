import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {once} from 'node:events';
import {request} from 'node:http';
import {swiftUiTemplate,appleTeamId} from '../ios-template.mjs';
import {createHub} from '../server.mjs';

test('SwiftUI template consists of complete Xcode project, shared scheme, source and automatic signing',()=>{
  const t=swiftUiTemplate({name:'my-app',appName:'Meine "App"',teamId:'A1B2C3D4E5'});
  assert.equal(t.bundleId,'dev.bisqwitt.my-app');assert.equal(t.scheme,'my-app');
  const pbx=t.files['App.xcodeproj/project.pbxproj'];
  assert.match(pbx,/DEVELOPMENT_TEAM = "A1B2C3D4E5"/);
  assert.match(pbx,/CODE_SIGN_STYLE = Automatic/);
  assert.match(pbx,/PRODUCT_BUNDLE_IDENTIFIER = "dev\.bisqwitt\.my-app"/);
  assert.match(pbx,/INFOPLIST_KEY_CFBundleDisplayName = "Meine \\"App\\""/);
  assert.match(pbx,/productType = "com\.apple\.product-type\.application"/);
  const scheme=t.files['App.xcodeproj/xcshareddata/xcschemes/my-app.xcscheme'];
  assert.match(scheme,/buildForArchiving="YES"/);
  assert.ok(pbx.includes(scheme.match(/BlueprintIdentifier="([^"]+)"/)[1]));
  assert.match(t.files['Sources/App.swift'],/@main\s+struct NewApp: App/);
  assert.throws(()=>appleTeamId('invalid'),{status:400});
  assert.throws(()=>swiftUiTemplate({name:'../bad',appName:'App',teamId:'A1B2C3D4E5'}),{status:400});
});
test('Hub creates iOS template in one Gitea commit, saves team and automatically queues only iOS setup',async t=>{
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'hub-ios-template-')),code='test-code-abcdefghijklmnop';
  const calls=[],workerCalls=[];
  const hub=createHub({directory,workspace:'/data/projects',remoteWorkspace:true,passcode:code,giteaToken:'test-token',buildToken:'a'.repeat(64),
    buildFetch:async(url,o)=>{
      assert.equal(url,'https://bisqwitt.dev/internal/builds/setup');
      assert.equal(o.headers.Authorization,'Bearer '+'a'.repeat(64));
      const body=JSON.parse(o.body);calls.push({url,body});
      return Response.json({id:'build'});
    },
    giteaFetch:async(url,options)=>{
      const body=options.body===undefined?null:JSON.parse(options.body);calls.push({url,method:options.method,body});
      if(url.endsWith('/user/repos'))return new Response(JSON.stringify({full_name:'bisqwitt/'+body.name,default_branch:'main',private:true}));
      if(url.endsWith('/hooks')&&options.method==='GET')return new Response('[]');
      return new Response('{}');
    },
    worker:async task=>{workerCalls.push(task);return {folder:'/data/projects/gitea/'+task.repo}}});
  hub.listen(0,'127.0.0.1');await once(hub,'listening');
  t.after(async()=>{hub.close();await once(hub,'close');fs.rmSync(directory,{recursive:true,force:true})});
  let session;
  function api(route,data,headers={}){
    return new Promise((resolve,reject)=>{const req=request({hostname:'127.0.0.1',port:hub.address().port,path:route,method:data===undefined?'GET':'POST',headers:{Host:'codex-hub.bisqwitt.dev','X-Forwarded-Proto':'https',Origin:'https://codex-hub.bisqwitt.dev','Content-Type':'application/json',...(session?{'X-Hub-Session':session}:{}),...headers}},async res=>{let s='';for await(const b of res)s+=b;resolve({status:res.statusCode,...JSON.parse(s)})});req.on('error',reject);req.end(JSON.stringify(data));});
  }
  session=(await api('/login',{code})).session;
  assert.equal((await api('/gitea/create',{type:'ios',name:'invalid-team',appName:'Test',teamId:'wrong',confirm:true})).status,400);
  assert.equal(calls.length,0);
  const first=await api('/gitea/create',{type:'ios',name:'my-app',appName:'Meine App',teamId:'A1B2C3D4E5',confirm:true});
  assert.equal(first.status,201,JSON.stringify(first));assert.ok(first.setup?.id);
  assert.equal(first.bundleId,'dev.bisqwitt.my-app');
  const templates=calls.filter(c=>c.url.endsWith('/contents'));
  assert.equal(templates.length,1);assert.equal(templates[0].body.files.length,4);
  assert.ok(templates[0].body.files.every(f=>f.operation==='create'));
  assert.match(Buffer.from(templates[0].body.files.find(f=>f.path.endsWith('pbxproj')).content,'base64').toString(),/DEVELOPMENT_TEAM = "A1B2C3D4E5"/);
  assert.equal(workerCalls[0].repo,'bisqwitt/my-app');
  const state=await api('/state');assert.equal(state.iosTeamId,'A1B2C3D4E5');assert.equal(state.projects[0].name,'Meine App');
  const second=await api('/gitea/create',{type:'ios',name:'second-app',appName:'Second App',confirm:true});
  assert.equal(second.status,201);assert.ok(second.setup?.id);
  const generic=await api('/gitea/create',{type:'generic',name:'web-app'});
  assert.equal(generic.status,201);assert.equal(generic.setup,undefined);
  assert.equal(calls.filter(c=>c.url.endsWith('/contents')).length,2);
  const jobs=calls.filter(c=>c.url.endsWith('/setup'));
  assert.equal(jobs.length,2);assert.equal(jobs[0].body.container,'App.xcodeproj');assert.equal(jobs[0].body.scheme,'my-app');
});

