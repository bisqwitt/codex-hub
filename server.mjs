import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {randomBytes,createHash,timingSafeEqual} from 'node:crypto';
import {execFile,execFileSync} from 'node:child_process';
import {execute,testInput,validModel,API_MODEL} from './worker.mjs';
import {requireValue as check,clean} from './validation.mjs';
import {validPassword} from './password.mjs';
import {createSsoClient} from './sso-client.mjs';
import {createSandboxWorker} from './sandbox-client.mjs';
import {createGitHubClient} from './github-api.mjs';
import {createGiteaClient} from './gitea-api.mjs';
import {appleTeamId,swiftUiTemplate} from './ios-template.mjs';
import {repositoryName,repositoryFolder,providerRoot} from './github-shared.mjs';
import {createApiUsage} from './api-usage.mjs';

const random=(n=32)=>randomBytes(n).toString('hex');
const hash=s=>createHash('sha256').update(s).digest('hex');
const same=(a,b)=>timingSafeEqual(Buffer.from(hash(a)),Buffer.from(hash(b)));
const pages={'/':['index.html','text/html'],'/ui.js':['ui.js','text/javascript'],'/ui.css':['ui.css','text/css']};
for(const file of ['marked.umd.js','highlight.min.js','purify.min.js','mermaid.min.js','github-dark.min.css'])
  pages['/'+file]=['vendor/'+file,file.endsWith('.css')?'text/css':'text/javascript'];
pages['/diagram.html']=['diagram.html','text/html'];
pages['/diagram.js']=['diagram.js','text/javascript'];
const now=()=>Date.now();
async function read(req){
  check(req.headers['content-type']?.split(';')[0]==='application/json','JSON erwartet.',415);
  const parts=[];let size=0;
  for await(const b of req){size+=b.length;check(size<=300000,'Zu gross.',413);parts.push(b)}
  try{const value=JSON.parse(Buffer.concat(parts));if(value&&typeof value==='object'&&!Array.isArray(value))return value}catch{}
  check(false,'Ungültige Anfrage.');
}

// Resolve explicit retries only against user messages in this project and thread.
const retryPull=/^(?:bitte\s+)?(?:(?:versuch(?:e)?|probier(?:e)?)(?:\s+es)?(?:\s+jetzt)?\s+)?(?:noch\s*mal(?:s)?|erneut|wiederholen|try again|retry)[.!]*$/i;

export function afterPull(prompt){
  const command=/^(?:bitte[ \t]+)?(?:(?:zuerst|erstmal|als erstes)[ \t]+)?(?:\/pull|git pull|pull(?:e)?|mach(?:e)? (?:einen )?git pull)(?:[ \t]+(?:zuerst|erstmal|als erstes|first))?(?:,?[ \t]+damit du auf dem (?:aktuellsten|neuesten) stand bist)?(?:[ \t]*[.!,:;\n]+[ \t]*|[ \t]+(?=(?:und |dann |danach |and )\b)|[ \t]*$)/i;
  const match=command.exec(prompt.trim());
  if(!match)return null;
  const rest=prompt.trim().slice(match[0].length).trim();
  if(/^(?:(?:und|aber|and|but)\s+)?(?:nicht|kein|nur wenn|erst wenn|not|only if)\b/i.test(rest))return null;
  return rest.replace(/^(?:und dann|und|dann|danach|and then|and)\s+/i,'');
}

export const publicHost='codex-hub.bisqwitt.dev';
export function createHub({directory,passcode,worker=execute,workspace=null,remoteWorkspace=false,ssoSecret=null,ssoFetch=fetch,ssoClock=Date.now,githubToken=null,githubFetch=fetch,buildToken=null,buildFetch=fetch,giteaToken=null,giteaFetch=fetch}){
  const lobby='https://bisqwitt.dev';
  async function buildCall(action,body){
    check(buildToken,'Build-Verbindung zur Lobby fehlt.',503);
    const response=await buildFetch(lobby+'/internal/builds/'+action,{
      method:'POST',redirect:'error',signal:AbortSignal.timeout(35000),
      headers:{Authorization:'Bearer '+buildToken,'Content-Type':'application/json'},body:JSON.stringify(body)
    });
    const result=await response.json();
    check(response.ok,result.error||'Build-Dienst nicht erreichbar.',502);
    return result;
  }
  const online=workspace!==null;
  if(ssoSecret&&!online)throw Error('SSO requires hosted mode.');
  if(githubToken&&!remoteWorkspace)throw Error('GitHub requires the remote Railway workspace.');
  const github=githubToken?createGitHubClient({token:githubToken,fetchApi:githubFetch}):null;
  const gitea=giteaToken&&remoteWorkspace?createGiteaClient({token:giteaToken,fetchApi:giteaFetch}):null;
  const paths=remoteWorkspace?path.posix:path;
  const root=online?(remoteWorkspace?paths.resolve(workspace):fs.realpathSync(workspace)):null;
  function allowed(folder){
    if(!online)return true;
    const rel=paths.relative(root,folder);
    return !!rel&&!paths.isAbsolute(rel)&&rel!=='..'&&!rel.startsWith('..'+paths.sep);
  }
  check(validPassword(passcode),'Ein gueltiges Passwort mit 20 bis 256 Zeichen ist erforderlich.');
  fs.mkdirSync(directory,{recursive:true,mode:0o700});
  const db=new DatabaseSync(path.join(directory,'hub.sqlite'));
  db.exec(`CREATE TABLE IF NOT EXISTS tokens(id TEXT PRIMARY KEY,label TEXT,scope TEXT,hash TEXT UNIQUE,created INTEGER);
    CREATE TABLE IF NOT EXISTS projects(id TEXT PRIMARY KEY,name TEXT,folder TEXT UNIQUE);
    CREATE TABLE IF NOT EXISTS repositories(project_id TEXT PRIMARY KEY,full_name TEXT UNIQUE COLLATE NOCASE,branch TEXT NOT NULL,last_push_sha TEXT);
    CREATE TABLE IF NOT EXISTS jobs(id TEXT PRIMARY KEY,owner TEXT,kind TEXT,created INTEGER,status TEXT,title TEXT,
      project TEXT,thread TEXT,mode TEXT,answer TEXT,detail TEXT);
    CREATE TABLE IF NOT EXISTS conversation_folders(id TEXT PRIMARY KEY,name TEXT NOT NULL,project_id TEXT,created INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS conversation_folder_threads(thread TEXT PRIMARY KEY,folder_id TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS conversation_folder_idx ON conversation_folder_threads(folder_id);
    CREATE INDEX IF NOT EXISTS conversation_job_idx ON jobs(owner,kind,thread,created);
    UPDATE jobs SET status='error',detail='Server neu gestartet' WHERE status IN ('queued','running');`);
  const usage=createApiUsage(db);
  const one=(sql,...args)=>db.prepare(sql).get(...args);
  const all=(sql,...args)=>db.prepare(sql).all(...args);
  const run=(sql,...args)=>db.prepare(sql).run(...args);
  db.exec('CREATE TABLE IF NOT EXISTS ios_settings(singleton INTEGER PRIMARY KEY CHECK(singleton=1),team_id TEXT NOT NULL)');
  const savedTeamId=()=>one('SELECT team_id FROM ios_settings WHERE singleton=1')?.team_id||'';
  if(!all('PRAGMA table_info(repositories)').some(c=>c.name==='provider'))db.exec("BEGIN; ALTER TABLE repositories RENAME TO repositories_old; CREATE TABLE repositories(project_id TEXT PRIMARY KEY,full_name TEXT NOT NULL COLLATE NOCASE,branch TEXT NOT NULL,last_push_sha TEXT,provider TEXT NOT NULL DEFAULT 'github',UNIQUE(provider,full_name)); INSERT INTO repositories(project_id,full_name,branch,last_push_sha) SELECT project_id,full_name,branch,last_push_sha FROM repositories_old; DROP TABLE repositories_old; COMMIT;");
  if(!all('PRAGMA table_info(jobs)').some(c=>c.name==='model'))db.exec('ALTER TABLE jobs ADD COLUMN model TEXT');
  function getFolder(id){
    const folder=typeof id==='string'&&one('SELECT * FROM conversation_folders WHERE id=?',id);
    check(folder,'Projektordner nicht gefunden.',404);
    return folder;
  }
  function folderProject(id){
    if(id==null||id==='')return null;
    check(typeof id==='string'&&one('SELECT id FROM projects WHERE id=?',id),'Arbeitsprojekt nicht gefunden.',404);
    return id;
  }
  function setFolderProject(folder,project){
    if(folder.project_id===project)return;
    check(!one('SELECT 1 FROM conversation_folder_threads WHERE folder_id=? LIMIT 1',folder.id),
      'Verschiebe zuerst die Gespräche aus diesem Ordner, um das Repository zu wechseln.',409);
    run('UPDATE conversation_folders SET project_id=? WHERE id=?',project,folder.id);
  }
  function threadInfo(thread){
    const info=typeof thread==='string'&&one("SELECT id,thread,project FROM jobs WHERE owner='browser' AND kind='chat' AND thread=? ORDER BY created DESC,rowid DESC LIMIT 1",thread);
    check(info,'Gespräch nicht gefunden.',404);
    return info;
  }
  function conversationThreads(){
    return all(
      "WITH ranked AS (SELECT id,kind,created,status,project,thread,mode,detail, "+
      "FIRST_VALUE(substr(title,1,100)) OVER (PARTITION BY thread ORDER BY created,rowid) AS title, "+
      "ROW_NUMBER() OVER (PARTITION BY thread ORDER BY created DESC,rowid DESC) AS position "+
      "FROM jobs WHERE owner='browser' AND kind='chat') "+
      "SELECT ranked.id,kind,created,status,project,ranked.thread,mode,detail,title,folder_id "+
      "FROM ranked LEFT JOIN conversation_folder_threads f ON f.thread=ranked.thread "+
      "WHERE position=1 ORDER BY created DESC,ranked.id DESC");
  }
  const sessions=new Map(),queue=[],limits=new Map();
  let running=null,closing=false,gitBusy=false;
  function limit(id,n){
    const entry=limits.get(id);
    if(!entry||entry.until<now())limits.set(id,{until:now()+60000,count:1});
    else check(++entry.count<=n,'Zu viele Anfragen. Bitte kurz warten.',429);
  }
  const sso=ssoSecret?createSsoClient({hubHost:publicHost,check,secret:ssoSecret,fetchAuth:ssoFetch,clock:ssoClock}):null;
  function githubProject(id){
    const p=one('SELECT p.*,r.full_name,r.branch,r.last_push_sha,r.provider FROM projects p JOIN repositories r ON p.id=r.project_id WHERE p.id=?',String(id||''));
    check(p&&p.folder===repositoryFolder(p.full_name,providerRoot(p.provider)),'GitHub Projekt nicht gefunden.',404);
    return p;
  }
  async function withGit(fn){
    check(!running&&!queue.length&&!gitBusy,'Bitte warte, bis die laufenden Auftraege beendet sind.',409);
    gitBusy=true;
    try{return await fn()}catch(error){
      if(error.status)throw error;
      check(false,String(error.message).startsWith('GitHub ')?error.message:'GitHub Vorgang fehlgeschlagen.',502);
    }finally{gitBusy=false}
  }
  function gitTask(p,kind,extra={},signal=AbortSignal.timeout(180000)){
    return worker({kind,repo:p.full_name,branch:p.branch,...(p.provider==='gitea'?{provider:'gitea',gitUsername:'bisqwitt'}:{}),...extra},signal,()=>{});
  }
  let activeGit=null;
  async function agentChat(task,signal,update){
    if(!remoteWorkspace||!one('SELECT 1 FROM repositories WHERE project_id=?',task.project))
      return worker(task,signal,update);
    const session={key:random(),signal,task,update,pending:null,used:false};
    activeGit=session;
    try{
      return await worker({...task,gitToolKey:session.key},signal,update);
    }finally{
      activeGit=null;
      // Keep the job lock until any in-flight Git operation settles.
      if(session.pending)await session.pending.catch(()=>{});
    }
  }
  async function runJob(task,signal,update){
    const rest=task.kind==='chat'?afterPull(task.input):null;
    if(rest===null)return task.kind==='chat'?agentChat(task,signal,update):worker(task,signal,update);
    const summary=await pullProject(task,signal,update);
    if(!rest)return summary;
    update(summary);
    const answer=await worker({...task,input:summary+'\nDer Hub hat den Pull bereits ausgeführt. Führe keinen weiteren Pull aus. Folgeauftrag:\n'+rest},signal,update);
    return summary+'\n\n'+answer;
  }
  async function pullProject(task,signal,update){
    signal.throwIfAborted();
    // pump already owns the queue lock, so manual Git actions cannot overlap this pair.
    let p;
    try{p=githubProject(task.project)}catch{throw Error('Codex Hub: Dieses Projekt ist nicht mit Git verbunden. Bitte zuerst das Repository importieren.')}
    const token=p.provider==='gitea'?giteaToken:githubToken;
    if(!token||p.folder!==task.directory)throw Error('Codex Hub: Git-Verbindung für dieses Projekt prüfen.');
    update('Git-Pull läuft …');
    let result;
    try{
      result=await gitTask(p,'github-pull',{githubToken:token},AbortSignal.any([signal,AbortSignal.timeout(180000)]));
    }catch(e){
      if(e.message?.includes('ungesicherte Aenderungen'))throw Error('Codex Hub: Pull gestoppt. Bitte lokale Änderungen zuerst sichern.');
      if(e.message?.includes('Arbeitsbranch'))throw Error('Codex Hub: Pull gestoppt. Der aktive Branch stimmt nicht mit dem importierten Branch überein.');
      throw Error('Codex Hub: Pull fehlgeschlagen. Prüfe Git-Zugriff und Branch-Verlauf. Nur Fast-Forward ist möglich.');
    }
    signal.throwIfAborted();
    if(result?.branch!==p.branch||!/^[a-f0-9]{40,64}$/.test(result.head)||result.dirty||result.behind)
      throw Error('Codex Hub: Projektstand nach dem Pull konnte nicht bestätigt werden.');
    return 'Git-Pull erfolgreich · '+p.full_name+' · '+p.branch+' · '+result.head.slice(0,9);
  }
  async function pump(){
    if(running||closing||!queue.length)return;
    const job=running=queue.shift();
    const {id,task,controller}=job;
    const update=(msg,metrics)=>{
      if(metrics&&job.owner!=='browser')usage.recordUsage(id,metrics);
      if(typeof msg==='string')run('UPDATE jobs SET detail=? WHERE id=?',msg,id);
    };
    const timeout=setTimeout(()=>controller.abort(),task.kind==='chat'?1800000:180000);
    run("UPDATE jobs SET status='running',detail='Anmeldung prüfen' WHERE id=?",id);
    try{
      const result=await runJob(task,controller.signal,update);
      controller.signal.throwIfAborted();
      run("UPDATE jobs SET status='done',answer=?,detail='' WHERE id=?",JSON.stringify(result),id);
      job.resolve(result);
    }catch(err){
      const aborted=controller.signal.aborted;
      const msg=aborted?'Gestoppt oder Zeitlimit erreicht.':/^(Codex|Bitte in der Codex|Keine verwendbare|Unvollständiger)/.test(err.message)?err.message:'Antwort konnte nicht verarbeitet werden.';
      run('UPDATE jobs SET status=?,detail=? WHERE id=?',aborted?'cancelled':'error',msg,id);
      job.resolve(null);
    }finally{clearTimeout(timeout);running=null;if(closing)db.close();else pump()}
  }
  function enqueue(owner,task,title,thread=null){
    check(queue.length<10,'Warteschlange voll.',429);
    check(!gitBusy,'GitHub Vorgang laeuft. Bitte kurz warten.',409);
    const id=random(12),controller=new AbortController();
    run('INSERT INTO jobs VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',id,owner,task.kind,now(),'queued',title,task.project||null,thread||id,task.write?'write':'read',null,'Wartet',task.model||null);
    const result=new Promise(resolve=>queue.push({owner,id,task,controller,resolve}));
    pump();
    return {id,result};
  }
  function cancel(id){
    if(running&&running.id===id){running.controller.abort();return}
    const i=queue.findIndex(j=>j.id===id);
    if(i<0)return;
    queue.splice(i,1)[0].resolve(null);
    run("UPDATE jobs SET status='cancelled',detail='Gestoppt' WHERE id=?",id);
  }
  const server=http.createServer(async(req,res)=>{
    res.setHeader('Cache-Control','no-store');
    res.setHeader('Content-Security-Policy',"default-src 'self'; frame-ancestors 'none'; object-src 'none'; base-uri 'none'; form-action 'self'");
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Referrer-Policy','no-referrer');
    let audit=null,auditFinished=false;
    const reply=(object,status=200)=>{
      if(audit&&!auditFinished){usage.finish(audit,status);auditFinished=true}
      res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(object))
    };
    res.once('close',()=>{if(audit&&!auditFinished){usage.finish(audit,null);auditFinished=true}});
    try{
      if(online&&req.method==='GET'&&req.url==='/healthz')return reply({ok:true});
      const host=online?publicHost:'127.0.0.1:'+server.address().port;
      check(req.headers.host===host,'Ungültiger Host.',403);
      if(online){
        check(req.headers['x-forwarded-proto']==='https','HTTPS erforderlich.',403);
        res.setHeader('Strict-Transport-Security','max-age=31536000');
      }
      const url=req.url, post=req.method==='POST';
      check(post||req.method==='GET','Methode nicht erlaubt.',405);
      if(url==='/internal/agent/git'){
        const session=activeGit;
        check(session&&!session.signal.aborted&&same(req.headers.authorization||'','Bearer '+session.key),'Nicht autorisiert.',401);
        check(post,'Nur POST.',405);
        const rpc=await read(req);
        check(activeGit===session&&!session.signal.aborted,'Auftrag beendet.',401);
        const {method,id,params}=rpc;
        const send=result=>reply({jsonrpc:'2.0',id,result});
        const fail=(code,message)=>reply({jsonrpc:'2.0',id:id??null,error:{code,message}});
        if(rpc.jsonrpc!=='2.0'||typeof method!=='string')return fail(-32600,'Invalid request');
        if(id===undefined){res.writeHead(202);return res.end()}
        if(method==='initialize')return send({
          protocolVersion:['2025-03-26','2025-06-18','2025-11-25'].includes(params?.protocolVersion)?params.protocolVersion:'2025-06-18',
          capabilities:{tools:{}},serverInfo:{name:'hub_git',version:'1.0.0'}
        });
        if(method==='ping')return send({});
        if(method==='tools/list')return send({tools:[{name:'git_pull',
          description:'Fetch and fast-forward the current project from its configured branch before editing. Refuses local changes. Available once per task.',
          inputSchema:{type:'object',properties:{},additionalProperties:false}}]});
        if(method!=='tools/call')return fail(-32601,'Method not found');
        if(params?.name!=='git_pull'||Object.keys(params.arguments??{}).length)return fail(-32602,'Invalid tool or arguments');
        const result=(text,isError=false)=>send({content:[{type:'text',text}],isError});
        if(session.used)return result('Pull bereits angefordert.',true);
        session.used=true;
        session.pending=pullProject(session.task,session.signal,session.update);
        try{
          const summary=await session.pending;
          session.update(summary);
          return result(summary);
        }catch(e){
          return result(e.message?.startsWith('Codex Hub:')?e.message:'Pull abgebrochen.',true);
        }
      }
      if(!post&&['/mac-builds.html','/mac-worker.mjs'].includes(url)){
        res.writeHead(302,{Location:lobby+(url==='/mac-worker.mjs'?url:'/builds')});
        return res.end();
      }
      // Older Mac workers reject HTTP redirects. Keep their bearer-only transport working.
      if(post&&['/mac-worker/poll','/mac-worker/report','/mac-worker/prepare-ipa','/mac-worker/confirm-ipa'].includes(url)){
        check(req.headers.authorization?.startsWith('Bearer '),'Worker-Token erforderlich.',401);
        const response=await buildFetch(lobby+url,{method:'POST',redirect:'error',signal:AbortSignal.timeout(35000),
          headers:{Authorization:req.headers.authorization,'Content-Type':'application/json'},body:JSON.stringify(await read(req))});
        return reply(await response.json(),response.status);
      }
      if(sso&&await sso.navigation(req,res,url))return;
      if(!post&&Object.hasOwn(pages,url)){
        const [file,type]=pages[url];
        if(url==='/diagram.html'){
          res.removeHeader('X-Frame-Options');
          res.setHeader('Content-Security-Policy',"sandbox allow-scripts; default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; frame-ancestors 'self'; base-uri 'none'");
        }
        res.setHeader('Content-Type',type+'; charset=utf-8');
        const contents=fs.readFileSync(new URL(file,import.meta.url));
        return res.end(sso&&url==='/'?contents.toString('utf8').replace('<body>','<body data-sso="true">'):contents);
      }
      if(url.startsWith('/v1/')||url==='/api/generate'){
        const token=req.headers.authorization?.match(/^Bearer (cx_[a-f0-9]{64})$/)?.[1];
        const key=token&&one('SELECT id,label,scope FROM tokens WHERE hash=?',hash(token));
        check(key,'API-Token fehlt oder ist ungültig.',401);
        audit=usage.start(key,req.method,url);
        limit(key.id,120);
        if(!post&&/^\/v1\/jobs\/[a-f0-9]{24}$/.test(url)){
          const job=one('SELECT id,status,answer,detail FROM jobs WHERE id=? AND owner=?',url.split('/').at(-1),key.id);
          check(job,'Auftrag nicht gefunden.',404);
          return reply({...job,answer:JSON.parse(job.answer)});
        }
        check(post&&['/v1/jobs','/api/generate'].includes(url),'Unbekannter Pfad.',404);
        check(url!=='/api/generate'||key.scope==='tests','Token hat keine Testberechtigung.',403);
        const b=await read(req);
        check(one('SELECT id FROM tokens WHERE id=?',key.id),'Token widerrufen.',401);
        limit('submit:'+key.id,12);
        const input=key.scope==='tests'?testInput(b):clean(b.prompt,60000);
        usage.describe(audit,key.scope,input);
        if(url==='/api/generate')check(!running,'Hub belegt. Bitte erneut versuchen.',409);
        const job=enqueue(key.id,{kind:key.scope,input,model:API_MODEL},key.scope==='tests'?input.source:input.slice(0,90));
        usage.attach(audit,job.id);
        if(url==='/v1/jobs')return reply({id:job.id},202);
        const result=await job.result;
        check(result,'Codex-Auftrag fehlgeschlagen. Details im Hub prüfen.',502);
        return reply({run:job.id,...result});
      }
      if(post)check(req.headers.origin===(online?'https://':'http://')+host,'Ungültige Herkunft.',403);
      // Cookies are shared across localhost ports. Use an origin-specific session.
      const sid=hash(req.headers['x-hub-session']||'');
      if(sso){
        check(url!=='/login','Anmeldung über bisqwitt.dev.',403);
        check(await sso.authenticated(req),'Anmeldung erforderlich.',401);
        if(post&&url==='/logout'){await read(req);await sso.logout(req,res);return reply({ok:true})}
      }
      if(!sso&&post&&url==='/login'){
        limit('login',12);
        const b=await read(req);
        check(typeof b.code==='string'&&same(b.code.trim(),passcode),'Zugangscode prüfen.',401);
        const s=random();
        for(const [key,expiry] of sessions)if(expiry<=now())sessions.delete(key);
        sessions.delete(sid);
        sessions.set(hash(s),now()+8*3600000);
        return reply({session:s});
      }
      if(!sso)check(sessions.get(sid)>now(),'Anmeldung erforderlich.',401);
      if(!post&&(url==='/api-usage'||url.startsWith('/api-usage?')))
        return reply(usage.report(new URL(url,'http://localhost').searchParams));
      if(!post&&url==='/state'){
        const giteaEnabled=!!gitea&&(!sso||await sso.owner(req));
        return reply({
        githubEnabled:!!github,giteaEnabled,...(giteaEnabled?{iosTeamId:savedTeamId(),iosAutoBuild:!!buildToken}:{}),gitBusy,projects:all('SELECT p.*,r.full_name AS repo,r.branch,r.last_push_sha,r.provider FROM projects p LEFT JOIN repositories r ON r.project_id=p.id ORDER BY p.rowid DESC'),
        folders:all('SELECT id,name,project_id,created FROM conversation_folders ORDER BY created,id'),
        threads:conversationThreads(),
        tokens:all('SELECT id,label,scope,created FROM tokens ORDER BY created DESC'),
        jobs:all('SELECT id,owner,kind,created,status,substr(title,1,100) title,project,thread,mode,detail FROM jobs ORDER BY created DESC LIMIT 100')});
      }
      if(url.startsWith('/gitea/')&&sso)check(await sso.owner(req),'Nur der Owner darf Git verwalten.',403);
      if(!post&&url==='/gitea/repos'){check(gitea,'Git nicht konfiguriert.',503);return reply({repositories:await gitea.repositories()});}
      if(!post&&url==='/github/repos'){
        check(github,'GitHub ist noch nicht konfiguriert.',503);
        return reply({repositories:await github.repositories()});
      }
      if(!post&&url.startsWith('/thread/')){
        const thread=url.slice(8);
        threadInfo(thread);
        const rows=all("SELECT * FROM jobs WHERE owner='browser' AND kind='chat' AND thread=? ORDER BY created DESC,rowid DESC LIMIT 30",thread);
        const {total}=one("SELECT count(*) AS total FROM jobs WHERE owner='browser' AND kind='chat' AND thread=?",thread);
        return reply({total,jobs:rows.reverse().map(job=>({...job,answer:JSON.parse(job.answer)}))});
      }
      if(!post&&url.startsWith('/job/')){
        const job=one('SELECT * FROM jobs WHERE id=?',url.slice(5));
        check(job,'Unbekannter Auftrag.',404);
        return reply({...job,answer:JSON.parse(job.answer)});
      }
      check(post,'Unbekannter Pfad.',404);
      const b=await read(req);
      if(url==='/logout'){sessions.delete(sid);return reply({ok:true})}
      if(url==='/folders/create'){
        const id=random(12),name=clean(b.name,70),project=folderProject(b.project);
        run('INSERT INTO conversation_folders(id,name,project_id,created) VALUES(?,?,?,?)',id,name,project,now());
        return reply({id},201);
      }
      if(url==='/folders/update'){
        const folder=getFolder(b.id),name=clean(b.name,70),project=b.project===undefined?folder.project_id:folderProject(b.project);
        db.exec('BEGIN');
        try{
          setFolderProject(folder,project);
          run('UPDATE conversation_folders SET name=? WHERE id=?',name,folder.id);
          db.exec('COMMIT');
        }catch(error){db.exec('ROLLBACK');throw error}
        return reply({ok:true});
      }
      if(url==='/folders/link'){
        const folder=getFolder(b.id),project=folderProject(b.project);
        check(project,'Arbeitsprojekt auswählen.');
        setFolderProject(folder,project);
        return reply({ok:true});
      }
      if(url==='/folders/delete'){
        const folder=getFolder(b.id);
        check(b.confirm===true,'Entfernen des Ordners bestätigen.');
        db.exec('BEGIN');
        try{
          run('DELETE FROM conversation_folder_threads WHERE folder_id=?',folder.id);
          run('DELETE FROM conversation_folders WHERE id=?',folder.id);
          db.exec('COMMIT');
        }catch(error){db.exec('ROLLBACK');throw error}
        return reply({ok:true});
      }
      if(url==='/folders/move'){
        const thread=threadInfo(b.thread),folder=b.folder?getFolder(b.folder):null;
        if(!folder){
          run('DELETE FROM conversation_folder_threads WHERE thread=?',thread.thread);
          return reply({ok:true});
        }
        check(thread.project,'Gespräch hat kein Arbeitsprojekt.');
        check(!folder.project_id||folder.project_id===thread.project,'Das Gespräch gehört zu einem anderen Arbeitsprojekt.',409);
        db.exec('BEGIN');
        try{
          if(!folder.project_id)setFolderProject(folder,folderProject(thread.project));
          run('INSERT INTO conversation_folder_threads(thread,folder_id) VALUES(?,?) ON CONFLICT(thread) DO UPDATE SET folder_id=excluded.folder_id',thread.thread,folder.id);
          db.exec('COMMIT');
        }catch(error){db.exec('ROLLBACK');throw error}
        return reply({ok:true});
      }
      if(url==='/status'){
        const status=await worker({kind:'status',includeModels:true},AbortSignal.timeout(remoteWorkspace?120000:15000),()=>{});
        return reply(typeof status==='string'?{status}:status);
      }
      if(url==='/tokens'){
        check(['tests','ask'].includes(b.scope),'Bereich auswählen.');
        const secret='cx_'+random();
        run('INSERT INTO tokens VALUES(?,?,?,?,?)',random(12),clean(b.label,70),b.scope,hash(secret),now());
        return reply({token:secret},201);
      }
      if(url==='/revoke'){
        run('DELETE FROM tokens WHERE id=?',b.id);
        for(const j of [...queue,running])if(j&&j.owner===b.id)cancel(j.id);
        return reply({ok:true});
      }
      if(url.startsWith('/github/')||url.startsWith('/gitea/')){
        const provider=url.startsWith('/gitea/')?'gitea':'github',git=provider==='gitea'?gitea:github,token=provider==='gitea'?giteaToken:githubToken;
        check(git,'Git Anbieter nicht konfiguriert.',503);
        const action=url.split('/').at(-1);
        if(action==='import'||action==='create'&&provider==='gitea'){
          let repo;
          try{if(action==='import')repo=repositoryName(b.repo)}catch{check(false,'GitHub Repository ungueltig.')}
          const ios=action==='create'&&b.type==='ios';
          if(action==='create')check(b.type===undefined||['generic','ios'].includes(b.type),'Projekttyp ungueltig.');
          const teamId=ios?appleTeamId(b.teamId||savedTeamId()):null;
          const template=ios?swiftUiTemplate({name:b.name,appName:b.appName,teamId}):null;
          if(ios)check(b.confirm===true,'Automatische Builds bestaetigen.',400);
          return reply(await withGit(async()=>{
            const info=action==='create'?await git.create(b.name):await git.repository(repo);
            check(!info.archived,'Dieses Repository ist archiviert.',400);
            if(template){
              try{await git.createFiles(info.fullName,info.branch,template.files)}catch{check(false,'Repository '+info.fullName+' wurde erstellt, aber die SwiftUI-Vorlage konnte nicht gespeichert werden. Repository pruefen.',502)}
              run('INSERT INTO ios_settings(singleton,team_id) VALUES(1,?) ON CONFLICT(singleton) DO UPDATE SET team_id=excluded.team_id',teamId);
            }
            const existing=one('SELECT project_id FROM repositories WHERE full_name=? COLLATE NOCASE AND provider=?',info.fullName,provider);
            if(existing)return {id:existing.project_id};
            const expected=repositoryFolder(info.fullName,providerRoot(provider));
            check(!one('SELECT id FROM projects WHERE folder=?',expected),'Projektordner bereits vorhanden.');
            const result=await gitTask({full_name:info.fullName,branch:info.branch,provider},'github-import',{githubToken:token});
            check(result?.folder===expected,'GitHub Arbeitsordner stimmt nicht ueberein.',502);
            const id=random(12);
            db.exec('BEGIN');
            try{
              run('INSERT INTO projects VALUES(?,?,?)',id,template?b.appName.trim():info.fullName,expected);
              run('INSERT INTO repositories(project_id,full_name,branch,provider) VALUES(?,?,?,?)',id,info.fullName,info.branch,provider);
              db.exec('COMMIT');
            }catch(error){db.exec('ROLLBACK');throw error}
            if(template){
              let setup=null,warning=null;
              try{
                setup=await buildCall('setup',{repo:info.fullName,branch:info.branch,scheme:template.scheme,container:template.container});
              }catch(error){warning=(error.status?error.message:'Webhook-Einrichtung fehlgeschlagen.')+' Projekt kann in der Lobby unter iOS Builds eingerichtet werden.'}
              return {id,bundleId:template.bundleId,setup,warning};
            }
            return {id};
          }),201);
        }
        const p=githubProject(b.project);check(p.provider===provider,'Git Anbieter stimmt nicht ueberein.',403);
        if(action==='review')return reply(await withGit(()=>gitTask(p,'github-review')));
        if(action==='pull')return reply(await withGit(()=>gitTask(p,'github-pull',{githubToken:token})));
        if(action==='push'){
          check(typeof b.fingerprint==='string'&&/^[a-f0-9]{64}$/.test(b.fingerprint),'Bitte zuerst Aenderungen pruefen.');
          check(b.confirm===true,'Push muss bestaetigt werden.',400);
          const message=b.message===undefined?undefined:clean(b.message,200,true);
          return reply(await withGit(async()=>{
            const author=await git.author();
            const result=await gitTask(p,'github-push',{githubToken:token,fingerprint:b.fingerprint,message,author});
            check(result?.branch===p.branch&&typeof result.head==='string'&&/^[a-f0-9]{40,64}$/.test(result.head),'GitHub Push-Ergebnis ungueltig.',502);
            run('UPDATE repositories SET last_push_sha=? WHERE project_id=?',result.head,p.id);
            if(provider==='gitea'&&buildToken)await buildCall('push',{repo:p.full_name,branch:p.branch,sha:result.head}).catch(()=>console.warn('Build-Meldung fehlgeschlagen. Git-Webhook bleibt aktiv.'));
            return result;
          }));
        }
        if(action==='deployment'){
          if(!p.last_push_sha)return reply({sha:null,reported:[]});
          return reply(provider==='gitea'?{sha:p.last_push_sha,reported:buildToken?await buildCall('status',{repo:p.full_name,sha:p.last_push_sha}):[]}:await git.deployment(p.full_name,p.last_push_sha));
        }
        check(false,'Unbekannter GitHub Pfad.',404);
      }
      if(url==='/project'){
        const folder=clean(b.folder,1000);
        let real;
        if(remoteWorkspace){
          check(paths.isAbsolute(folder)&&allowed(folder),'Absoluten Projektordner auf der Railway-VM eingeben.');
          try{real=await worker({kind:'project',directory:folder},AbortSignal.timeout(120000),()=>{})}
          catch{check(false,'Projektordner auf der Railway-VM nicht verfuegbar.')}
          check(typeof real==='string'&&paths.isAbsolute(real),'Projektordner ungueltig.');
        }else{
          check(path.isAbsolute(folder)&&!folder.startsWith('\\\\')&&fs.existsSync(folder)&&fs.statSync(folder).isDirectory(),'Lokalen absoluten Ordnerpfad eingeben.');
          real=fs.realpathSync(folder);
        }
        check(allowed(real),'Wähle einen Unterordner im Projektverzeichnis.',403);
        check(real!==paths.parse(real).root && !one('SELECT 1 FROM projects WHERE folder=?',real),'Ordner ungültig oder bereits vorhanden.');
        const id=random(12);
        run('INSERT INTO projects VALUES(?,?,?)',id,clean(b.name,70),real);
        return reply({id},201);
      }
      if(url==='/cancel'){cancel(b.id);return reply({ok:true})}
      const p=one('SELECT * FROM projects WHERE id=?',String(b.project||''));
      check(p&&allowed(p.folder)&&(remoteWorkspace||fs.realpathSync(p.folder)===p.folder),'Projektordner prüfen.');
      if(sso&&one("SELECT 1 FROM repositories WHERE project_id=? AND provider='gitea'",p.id))check(await sso.owner(req),'Nur der Owner darf Git verwalten.',403);
      if(url==='/diff'){
        try{
          const repo=one('SELECT full_name,branch,provider FROM repositories WHERE project_id=?',p.id);
          if(repo){const result=await withGit(()=>gitTask(repo,'github-review'));return reply({diff:result.status+'\n'+result.diff})}
          if(remoteWorkspace)return reply({diff:await worker({kind:'diff',directory:p.folder},AbortSignal.timeout(120000),()=>{})});
          const git=(...args)=>execFileSync('git',['-c','core.fsmonitor=false',...args],{cwd:p.folder,encoding:'utf8',windowsHide:true,timeout:8000,stdio:['ignore','pipe','pipe']});
          return reply({diff:git('status','--short')+'\n'+git('diff','--no-ext-diff','--no-textconv','HEAD','--')});
        }catch{check(false,'Git-Diff nicht verfügbar. Prüfe Repository und Grösse.')}
      }
      check(url==='/chat','Unbekannter Pfad.',404);
      let history='',targetFolder=null;
      if(b.thread){
        const thread=threadInfo(b.thread);
        check(thread.project===p.id,'Arbeitsprojekt des Gesprächs darf nicht gewechselt werden.',409);
        const member=one('SELECT folder_id FROM conversation_folder_threads WHERE thread=?',b.thread);
        if(b.folder!==undefined)check((b.folder||null)===(member?.folder_id||null),'Gesprächsordner wurde geändert. Bitte neu laden.',409);
        const rows=all("SELECT title,answer FROM jobs WHERE owner='browser' AND thread=? AND project=? AND status='done' ORDER BY created DESC LIMIT 5",b.thread,p.id);
        check(!one("SELECT 1 FROM jobs WHERE owner='browser' AND kind='chat' AND thread=? AND status IN ('queued','running') LIMIT 1",b.thread),
          'Warte, bis die laufende Antwort abgeschlossen ist.',409);
        history=JSON.stringify(rows.reverse().map(r=>[r.title,JSON.parse(r.answer)])).slice(-24000);
      }
      if(!b.thread&&b.folder){
        targetFolder=getFolder(b.folder);
        check(targetFolder.project_id===p.id,'Verbinde zuerst das richtige Arbeitsprojekt mit diesem Ordner.',409);
      }
      const prompt=clean(b.prompt,30000);
      let input=prompt;
      if(b.thread&&retryPull.test(prompt.trim())){
        const recent=all("SELECT title,status FROM jobs WHERE owner='browser' AND kind='chat' AND thread=? AND project=? ORDER BY created DESC,rowid DESC LIMIT 10",b.thread,p.id);
        const previous=recent.find(row=>!retryPull.test(row.title.trim()));
        // Never repeat a completed editing task or infer a command from an assistant reply.
        if(previous&&afterPull(previous.title)==='')input='/pull';
      }
      check(b.model==null||validModel(b.model),'Ungültiges Modell.');
      const job=enqueue('browser',{kind:'chat',model:b.model,project:p.id,directory:p.folder,write:true,input,history},prompt,b.thread);
      if(targetFolder)run('INSERT INTO conversation_folder_threads(thread,folder_id) VALUES(?,?)',job.id,targetFolder.id);
      reply({id:job.id,thread:b.thread||job.id},202);
    }catch(e){reply({error:e.status?e.message:'Vorgang fehlgeschlagen. Bitte Codex CLI und Projektpfad prüfen.'},e.status||500)}
  });
  server.on('close',()=>{closing=true;for(const j of [...queue])cancel(j.id);if(running)running.controller.abort();else db.close()});
  return server;
}

if(process.argv[1]&&path.resolve(process.argv[1])===import.meta.filename&&process.env.RAILWAY_PROJECT_ID){
  if(process.env.RAILWAY_VOLUME_MOUNT_PATH!=='/data')throw Error('Volume /data erforderlich');
  const passcode=fs.readFileSync(0,'utf8').trim();
  fs.closeSync(0);
  if(!validPassword(passcode))throw Error('Passwort muss 20 bis 256 Zeichen lang sein.');
  const ssoSecret=process.env.BISQWITT_SSO_ENABLED==='1'?process.env.BISQWITT_SSO_SECRET:null;
  if(process.env.BISQWITT_SSO_ENABLED==='1'&&!ssoSecret)throw Error('BISQWITT_SSO_SECRET erforderlich');
  delete process.env.BISQWITT_SSO_SECRET;
  const sandboxId=process.env.CODEX_RAILWAY_SANDBOX_ID;
  const projectToken=process.env.CODEX_RAILWAY_PROJECT_TOKEN;
  const useRemote=!!(sandboxId||projectToken);
  const worker=useRemote?createSandboxWorker({sandboxId,environmentId:process.env.RAILWAY_ENVIRONMENT_ID,projectToken}):execute;
  delete process.env.CODEX_RAILWAY_PROJECT_TOKEN;
  const githubToken=process.env.CODEX_GITHUB_TOKEN||null;
  delete process.env.CODEX_GITHUB_TOKEN;
  const buildToken=process.env.BUILDS_API_TOKEN||null;
  delete process.env.BUILDS_API_TOKEN;
  delete process.env.BUILDS_MIGRATION_TOKEN;
  delete process.env.MAC_DEPLOY_STORAGE_TOKEN;
  const giteaToken=process.env.CODEX_GITEA_TOKEN||null;
  delete process.env.CODEX_GITEA_TOKEN;delete process.env.CODEX_GITEA_WEBHOOK_SECRET;
  const app=createHub({giteaToken,buildToken,passcode,directory:'/data/state',workspace:'/data/projects',remoteWorkspace:useRemote,worker,ssoSecret,githubToken});
  app.listen(Number(process.env.PORT||8080),'0.0.0.0',()=>console.log('Codex Hub bereit'));
}else if(process.argv[1]&&path.resolve(process.argv[1])===import.meta.filename){
  const passcode=randomBytes(18).toString('base64url');
  const port=Number(process.env.HUB_PORT||4321);
  const url='http://127.0.0.1:'+port;
  const buildToken=process.env.BUILDS_API_TOKEN||null;
  delete process.env.BUILDS_API_TOKEN;
  delete process.env.BUILDS_MIGRATION_TOKEN;
  delete process.env.MAC_DEPLOY_STORAGE_TOKEN;
  const app=createHub({buildToken,passcode,directory:path.resolve(import.meta.dirname,'.data')});
  app.listen(port,'127.0.0.1',()=>{
    console.log('Codex Hub · '+url+'\nPersönlicher Zugangscode für diesen Start:\n\n'+passcode+'\n\nFenster offen lassen. Code nicht teilen.');
    if(process.platform==='win32'&&process.argv.includes('--open'))
      execFile('rundll32.exe',['url.dll,FileProtocolHandler',url],{windowsHide:true},()=>{});
  });
}
