import {randomBytes,createHash} from 'node:crypto';

const lobbyOrigin='https://bisqwitt.dev';
const hubCookie='__Host-bisqwitt-hub';
const stateCookie='__Host-bisqwitt-sso';
const fresh=()=>randomBytes(32).toString('hex');
const digest=value=>createHash('sha256').update(value).digest('hex');
const valid=value=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value);
function getCookie(req,name){
  const values=(req.headers.cookie||'').split(';').map(value=>value.trim()).filter(value=>value.startsWith(name+'='));
  const value=values.length===1?values[0].slice(name.length+1):'';
  return valid(value)?value:null;
}
function cookie(res,name,value,age){
  res.appendHeader('Set-Cookie',name+'='+value+'; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age='+age);
}
function redirect(res,to){res.writeHead(303,{Location:to});res.end()}

export function createSsoClient({hubHost,check,secret,fetchAuth=fetch,clock=Date.now}){
  check(valid(secret),'BISQWITT_SSO_SECRET: 64 zufällige Hex-Zeichen erforderlich.');
  const hubOrigin='https://'+hubHost;
  async function call(route,body){
    let response,data;
    try{
      response=await fetchAuth(lobbyOrigin+route,{method:'POST',redirect:'error',
        signal:AbortSignal.timeout(5000),headers:{'Content-Type':'application/json',Authorization:'Bearer '+secret},body:JSON.stringify(body)});
      data=await response.json();
    }catch{check(false,'Zentrale Anmeldung momentan nicht erreichbar.',503)}
    if(response.status===403&&route==='/sso/exchange')check(false,'Anmeldung abgelaufen. Bitte Codex Hub erneut öffnen.',403);
    check(response.ok,'Zentrale Anmeldung momentan nicht erreichbar.',503);
    return data;
  }
  async function authenticated(req,route=null){
    const grant=getCookie(req,hubCookie);
    if(!grant)return false;
    const data=await call('/sso/session',{grant,...(route?{visit:{route,agent:String(req.headers['user-agent']||'').slice(0,512),country:req.headers['cf-ipcountry'],region:req.headers['cf-region'],city:req.headers['cf-ipcity']}}:{})});
    return data.authenticated===true;
  }
  async function owner(req){
    const grant=getCookie(req,hubCookie);
    if(!grant)return false;
    const data=await call('/sso/session',{grant,includeOwner:true});
    return data.authenticated===true&&data.owner===true;
  }
  const builds='/mac-builds.html',buildCookie='__Host-bisqwitt-build-return';
  function start(res,target){
    const verifier=fresh(),state=digest(verifier);
    cookie(res,stateCookie,verifier,300);
    if(target===builds)cookie(res,buildCookie,state,300);
    redirect(res,lobbyOrigin+'/sso/authorize?state='+state);
  }
  async function navigation(req,res,url){
    const route=new URL(url,hubOrigin);
    if(req.method==='GET'&&route.pathname==='/sso/callback'){
      const state=route.searchParams.get('state'),code=route.searchParams.get('code');
      const verifier=getCookie(req,stateCookie);
      check(valid(state)&&valid(code)&&verifier&&digest(verifier)===state,'Ungültige Anmeldung. Bitte Codex Hub erneut öffnen.',403);
      const {grant,expiresAt}=await call('/sso/exchange',{code,verifier});
      check(valid(grant)&&Number.isFinite(expiresAt)&&expiresAt>clock(),'Ungültige Sitzung.',403);
      cookie(res,hubCookie,grant,Math.min(28800,Math.ceil((expiresAt-clock())/1000)));
      cookie(res,stateCookie,'',0);
      const toBuilds=getCookie(req,buildCookie)===state;
      if(toBuilds)cookie(res,buildCookie,'',0);
      redirect(res,hubOrigin+(toBuilds?builds:'/'));
      return true;
    }
    if(req.method==='GET'&&(url==='/'||url===builds)&&!(await authenticated(req,url))){start(res,url);return true}
    return false;
  }
  async function logout(req,res){
    const grant=getCookie(req,hubCookie);
    if(grant)await call('/sso/revoke',{grant});
    cookie(res,hubCookie,'',0);cookie(res,stateCookie,'',0);
  }
  return {navigation,authenticated,owner,logout};
}
