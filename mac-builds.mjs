import {randomBytes,createHash} from 'node:crypto';
import {requireValue as check} from './validation.mjs';
import {repositoryName,repositoryBranch} from './github-shared.mjs';
import {validateArtifact} from './mac-deploy.mjs';

const digest=value=>createHash('sha256').update(value).digest('hex');
const random=()=>randomBytes(32).toString('hex');
const projectId=/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/;
const leaseMs=90_000;

export function createMacBuilds(db,clock=Date.now){
  db.exec(`CREATE TABLE IF NOT EXISTS mac_build_worker(
    singleton INTEGER PRIMARY KEY CHECK(singleton=1), token_hash TEXT NOT NULL,
    seen INTEGER NOT NULL DEFAULT 0, projects TEXT NOT NULL DEFAULT '[]');
    CREATE TABLE IF NOT EXISTS mac_build_jobs(
      id TEXT PRIMARY KEY, project TEXT NOT NULL, created INTEGER NOT NULL,
      status TEXT NOT NULL, lease TEXT, heartbeat INTEGER, detail TEXT NOT NULL DEFAULT '');
  `);
  const one=(sql,...args)=>db.prepare(sql).get(...args);
  const all=(sql,...args)=>db.prepare(sql).all(...args);
  const run=(sql,...args)=>db.prepare(sql).run(...args);
  if(!all('PRAGMA table_info(mac_build_jobs)').some(c=>c.name==='artifact'))db.exec('ALTER TABLE mac_build_jobs ADD COLUMN artifact TEXT');
  if(!all('PRAGMA table_info(mac_build_jobs)').some(c=>c.name==='artifact_ready'))db.exec('ALTER TABLE mac_build_jobs ADD COLUMN artifact_ready INTEGER NOT NULL DEFAULT 0');
  for(const c of ['git_repo','git_branch','git_sha'])if(!all('PRAGMA table_info(mac_build_jobs)').some(x=>x.name===c))db.exec('ALTER TABLE mac_build_jobs ADD COLUMN '+c+' TEXT');
  db.exec('CREATE TABLE IF NOT EXISTS mac_build_links(project TEXT PRIMARY KEY,repo TEXT NOT NULL COLLATE NOCASE,branch TEXT NOT NULL, UNIQUE(repo,branch))');
  function validateLink(repo,branch,project){
    const p=state().projects.find(p=>p.id===project);
    check(p?.git?.repo.toLowerCase()===repo.toLowerCase()&&p.git.branch===branch&&p.ipa,'Mac-Projekt muss dasselbe Repository, Branch und IPA konfigurieren.',409);
    check(!one('SELECT project FROM mac_build_links WHERE repo=? AND branch=? AND project<>?',repo,branch,project),'Repository bereits verknuepft.',409);
  }
  function unlink(project){
    run('DELETE FROM mac_build_links WHERE project=?',project);
    run("UPDATE mac_build_jobs SET status='cancelled',detail='Verknuepfung entfernt.' WHERE project=? AND git_sha IS NOT NULL AND status='queued'",project);
    return {ok:true};
  }
  function link(repo,branch,project){
    validateLink(repo,branch,project);unlink(project);
    run('INSERT INTO mac_build_links(project,repo,branch) VALUES(?,?,?)',project,repo,branch);
    return {ok:true};
  }
  function enqueueAutomatic({repo,branch,sha}){
    const link=one('SELECT * FROM mac_build_links WHERE repo=? AND branch=?',repo,branch);
    if(!link)return {ignored:true};
    const old=one('SELECT id FROM mac_build_jobs WHERE project=? AND git_repo=? AND git_branch=? AND git_sha=?',link.project,repo,branch,sha);
    if(old)return {id:old.id,duplicate:true};
    const id=random();
    run("INSERT INTO mac_build_jobs(id,project,created,status,git_repo,git_branch,git_sha) VALUES(?,?,?,'queued',?,?,?)",id,link.project,clock(),repo,branch,sha);
    return {id};
  }
  function statusFor(repo,sha){return all('SELECT project AS name,status AS state FROM mac_build_jobs WHERE git_repo=? AND git_sha=?',repo,sha)}
  function activeJob(body){
    expire();
    const job=typeof body.id==='string'&&one("SELECT * FROM mac_build_jobs WHERE id=? AND lease=? AND status='running'",body.id,typeof body.lease==='string'?body.lease:'');
    check(job,'Build nicht mehr aktiv.',409);
    return job;
  }
  function prepareArtifact(body){
    const job=activeJob(body),artifact=validateArtifact(body.artifact);
    check(!job.artifact_ready,'IPA bereits hochgeladen.',409);
    if(job.artifact)check(job.artifact===JSON.stringify(artifact),'IPA-Metadaten wurden geaendert.',409);
    run('UPDATE mac_build_jobs SET artifact=? WHERE id=?',JSON.stringify(artifact),job.id);
    return artifact;
  }
  function pendingArtifact(body){
    const job=activeJob(body);
    check(job.artifact,'Keine IPA vorbereitet.',409);
    return JSON.parse(job.artifact);
  }
  function confirmArtifact(body){
    pendingArtifact(body);
    run('UPDATE mac_build_jobs SET artifact_ready=1 WHERE id=?',body.id);
  }
  function artifact(id){
    const job=typeof id==='string'&&one("SELECT artifact FROM mac_build_jobs WHERE id=? AND status='done' AND artifact_ready=1",id);
    check(job?.artifact,'Kein installierbarer Build.',404);
    return JSON.parse(job.artifact);
  }
  const getWorker=()=>one('SELECT * FROM mac_build_worker WHERE singleton=1');
  const expire=()=>run("UPDATE mac_build_jobs SET status='error',detail='Worker-Verbindung verloren; Ausfuehrung auf dem Mac pruefen.' WHERE status='running' AND heartbeat<?",clock()-leaseMs);
  function authenticate(header){
    const token=typeof header==='string'&&header.match(/^Bearer (mac_[a-f0-9]{64})$/)?.[1];
    check(token&&getWorker()?.token_hash===digest(token),'Mac-Worker nicht autorisiert.',401);
  }
  function pair(){
    expire();
    check(!one("SELECT id FROM mac_build_jobs WHERE status='running'"),'Ein Build laeuft bereits.',409);
    const token='mac_'+random();
    run("UPDATE mac_build_jobs SET status='cancelled',detail='Worker neu verbunden.' WHERE status='queued'");
    run("INSERT INTO mac_build_worker(singleton,token_hash) VALUES(1,?) ON CONFLICT(singleton) DO UPDATE SET token_hash=excluded.token_hash,seen=0,projects='[]'",digest(token));
    return {token};
  }
  function state(){
    expire();
    const worker=getWorker();
    return {paired:!!worker,online:!!worker&&worker.seen>0&&worker.seen>=clock()-leaseMs,projects:worker?JSON.parse(worker.projects):[],
      links:all('SELECT * FROM mac_build_links'),jobs:all('SELECT id,project,created,status,detail,artifact,artifact_ready,git_repo,git_branch,git_sha FROM mac_build_jobs ORDER BY created DESC,rowid DESC LIMIT 25').map(({artifact,artifact_ready,...job})=>({...job,artifact:job.status==='done'&&artifact_ready?JSON.parse(artifact):null}))};
  }
  function enqueue(project){
    const s=state();
    check(s.online,'Mac-Worker ist offline.',409);
    check(s.projects.some(p=>p.id===project),'Projekt auf dem Mac nicht konfiguriert.',404);
    check(!one("SELECT id FROM mac_build_jobs WHERE status IN ('queued','running')"),'Ein Build ist bereits aktiv.',409);
    const id=random();
    run("INSERT INTO mac_build_jobs(id,project,created,status) VALUES(?,?,?,'queued')",id,project,clock());
    return {id};
  }
  function poll(body){
    check(Array.isArray(body.projects)&&body.projects.length<=50,'Ungueltige Projekte.');
    const projects=body.projects.map(p=>{
      check(p&&typeof p.id==='string'&&projectId.test(p.id)&&typeof p.name==='string'&&p.name.length>0&&p.name.length<=100,'Ungueltiges Projekt.');
      let git;if(p.git){try{git={repo:repositoryName(p.git.repo),branch:repositoryBranch(p.git.branch)}}catch{check(false,'Ungueltige Git Konfiguration.')}}
      return {id:p.id,name:p.name,...(git?{git,ipa:p.ipa===true}:{})};
    });
    check(new Set(projects.map(p=>p.id)).size===projects.length,'Doppelte Projekte.');
    expire();
    run('UPDATE mac_build_worker SET seen=?,projects=? WHERE singleton=1',clock(),JSON.stringify(projects));
    const active=one("SELECT id FROM mac_build_jobs WHERE status='running'");
    if(active)return {job:null};
    const job=one("SELECT id,project,git_repo,git_branch,git_sha FROM mac_build_jobs WHERE status='queued' ORDER BY created LIMIT 1");
    if(!job)return {job:null};
    if(!projects.some(p=>p.id===job.project&&(!job.git_sha||(p.git?.repo.toLowerCase()===job.git_repo.toLowerCase()&&p.git.branch===job.git_branch&&p.ipa)))){
      run("UPDATE mac_build_jobs SET status='error',detail='Projekt nicht mehr konfiguriert.' WHERE id=?",job.id);
      return {job:null};
    }
    const lease=random();
    run("UPDATE mac_build_jobs SET status='running',lease=?,heartbeat=? WHERE id=?",lease,clock(),job.id);
    return {job:job.git_sha?{...job,lease}:{id:job.id,project:job.project,lease}};
  }
  function report(body){
    expire();
    const job=typeof body.id==='string'&&one("SELECT id,artifact,artifact_ready,git_sha FROM mac_build_jobs WHERE id=? AND lease=? AND status='running'",body.id,typeof body.lease==='string'?body.lease:'');
    check(job,'Build nicht mehr aktiv.',409);
    check(['running','done','error'].includes(body.status),'Ungueltiger Status.');
    check(body.status!=='done'||(!job.git_sha&&!job.artifact)||job.artifact_ready,'IPA noch nicht verifiziert.',409);
    const detail=typeof body.detail==='string'?body.detail.slice(0,400):'';
    run('UPDATE mac_build_jobs SET status=?,heartbeat=?,detail=? WHERE id=?',body.status,clock(),detail,job.id);
    run('UPDATE mac_build_worker SET seen=? WHERE singleton=1',clock());
    return {ok:true};
  }
  return {authenticate,pair,state,enqueue,poll,report,validateLink,link,unlink,enqueueAutomatic,statusFor,prepareArtifact,pendingArtifact,confirmArtifact,artifact};
}
