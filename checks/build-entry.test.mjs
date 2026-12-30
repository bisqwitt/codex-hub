import test from 'node:test';
import assert from 'node:assert/strict';
import {createSsoClient} from '../sso-client.mjs';

test('Lobby SSO returns to iOS Builds on direct entry',async()=>{
  const client=createSsoClient({hubHost:'hub.test',check:assert.ok,secret:'a'.repeat(64),
    fetchAuth:async()=>Response.json({grant:'b'.repeat(64),expiresAt:Date.now()+60000})});
  const cookies=[];
  let location;
  const res={appendHeader(_,value){cookies.push(value.split(';')[0])},writeHead(_,h){location=h.Location},end(){}};
  const req={method:'GET',headers:{}};
  assert.ok(await client.navigation(req,res,'/mac-builds.html'));
  const state=new URL(location).searchParams.get('state');
  req.headers.cookie=cookies.join('; ');
  await client.navigation(req,res,'/sso/callback?state='+state+'&code='+'c'.repeat(64));
  assert.equal(location,'https://hub.test/mac-builds.html');
});
