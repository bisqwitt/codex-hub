import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {request} from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createHub} from '../server.mjs';
import {validPassword,replacePassword} from '../password.mjs';

test('hosted hub requires the exact HTTPS origin and a valid code, and confines projects',async t=>{
 const directory=fs.mkdtempSync(path.join(os.tmpdir(),'hosting-'));
 const workspace=path.join(directory,'projects');
 const folder=path.join(workspace,'start');
 fs.mkdirSync(folder,{recursive:true});
 const code='Test password with ! & 123',host='codex-hub.bisqwitt.dev';
 const hub=createHub({directory,workspace,passcode:code});
 hub.listen(0,'127.0.0.1');await once(hub,'listening');
 t.after(async()=>{hub.close();await once(hub,'close');fs.rmSync(directory,{recursive:true,force:true})});
 function call(route,data,headers={}){
   return new Promise((resolve,reject)=>{
     const req=request({hostname:'127.0.0.1',port:hub.address().port,path:route,method:data?'POST':'GET',
       headers:{host,origin:'https://'+host,'x-forwarded-proto':'https','content-type':'application/json',...headers}},
       async res=>{let s='';for await(const b of res)s+=b;resolve({status:res.statusCode,...JSON.parse(s)})});
     req.on('error',reject);req.end(JSON.stringify(data));
   });
 }
 assert.equal((await call('/healthz',undefined,{host:'healthcheck.railway.app'})).status,200);
 assert.equal((await call('/state')).status,401);
 for(const headers of [{host:'evil.test'},{origin:'https://bisqwitt.dev'},{'x-forwarded-proto':'http'}])
   assert.equal((await call('/login',{code},headers)).status,403);
 assert.equal((await call('/login',{code:'incorrect'})).status,401);
 const login=await call('/login',{code});
 assert.equal(login.status,200);
 const h={'x-hub-session':login.session};
 assert.equal((await call('/project',{folder:directory,name:'outside'},h)).status,403);
 assert.equal((await call('/project',{folder,name:'start'},h)).status,201);
 await call('/logout',{},h);
 assert.equal((await call('/state',undefined,h)).status,401);
 for(let i=0;i<10;i++)await call('/login',{code:'incorrect'});
 assert.equal((await call('/login',{code},{})).status,429);
});

test('password rotation accepts a long non-hex password and preserves the old file on invalid input',t=>{
 const directory=fs.mkdtempSync(path.join(os.tmpdir(),'password-'));
 t.after(()=>{fs.unlinkSync(path.join(directory,'login-code'));fs.rmdirSync(directory)});
 const file=path.join(directory,'login-code');
 const old='a'.repeat(64),custom='Test password with ! & 123';
 fs.writeFileSync(file,old+'\n');
 assert.ok(validPassword(old));
 assert.ok(validPassword(custom));
 for(const invalid of ['short',' '+custom,custom+'\n',custom+'\0','a'.repeat(257)]){
   assert.equal(validPassword(invalid),false);
   assert.throws(()=>replacePassword(file,invalid,invalid));
   assert.equal(fs.readFileSync(file,'utf8'),old+'\n');
 }
 assert.throws(()=>replacePassword(file,custom,'different'));
 assert.equal(fs.readFileSync(file,'utf8'),old+'\n');
 replacePassword(file,custom,custom);
 assert.equal(fs.readFileSync(file,'utf8'),custom+'\n');
 if(process.platform!=='win32')assert.equal(fs.statSync(file).mode&0o777,0o600);
});
