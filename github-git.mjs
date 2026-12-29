import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {repositoryName,repositoryBranch,repositoryFolder,gitTaskKinds} from './github-shared.mjs';

const maxDiff=450000;
const digest=s=>createHash('sha256').update(s).digest('hex');
const envPath='/opt/codex-worker/bin:/usr/bin:/bin';
function ensureDirectory(folder){
  const stat=fs.lstatSync(folder);
  if(!stat.isDirectory()||stat.isSymbolicLink()||fs.realpathSync(folder)!==path.resolve(folder))
    throw Error('GitHub Arbeitsverzeichnis ungueltig.');
}
function share(folder){
  const stat=fs.lstatSync(folder);
  if(stat.isSymbolicLink())return;
  if(stat.isDirectory()){
    if(process.platform!=='win32'&&stat.uid===process.getuid())fs.chmodSync(folder,0o2770);
    for(const child of fs.readdirSync(folder)){
      if(child==='.git')continue;
      share(path.join(folder,child));
    }
  }else if(stat.isFile()&&process.platform!=='win32'&&stat.uid===process.getuid()){
    fs.chmodSync(folder,stat.mode&0o111?0o770:0o660);
  }
}
function suspicious(file){
  const base=path.posix.basename(file).toLowerCase();
  return !['.env.example','.env.sample','.env.template'].includes(base)&&
    (/^\.env(?:[.-]|$)/.test(base)||/\.(?:pem|p12|pfx|key|kdbx)$/.test(base)||/^(?:id_rsa|id_ed25519|id_ecdsa|auth\.json|credentials\.json)$/.test(base));
}
const splitZero=value=>value.split('\0').filter(Boolean);
export function createGitManager({
  workRoot='/data/projects/github',metadataRoot='/home/codex-git/repositories',
  remoteUrl=repo=>'https://github.com/'+repo+'.git',allowFile=false,
  gitHome='/home/codex-git',askpass='/opt/codex-worker/hub/github-askpass.sh'
}={}){
  function git(args,{cwd,token,accepted=[0],maxBuffer=1000000}={}){
    const env={PATH:process.platform==='win32'?process.env.PATH:envPath,HOME:gitHome,
      LANG:'C.UTF-8',LC_ALL:'C',GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:process.platform==='win32'?'NUL':'/dev/null',
      GIT_TERMINAL_PROMPT:'0',GIT_CONFIG_COUNT:'0',GIT_OPTIONAL_LOCKS:'0'};
    if(process.platform==='win32'){
      for(const k of ['SystemRoot','WINDIR','TEMP','TMP','USERPROFILE'])if(process.env[k])env[k]=process.env[k];
    }
    if(token){env.GIT_ASKPASS=askpass;env.CODEX_GITHUB_GIT_TOKEN=token}
    const result=spawnSync('git',[
      '-c','core.hooksPath='+ (process.platform==='win32'?'NUL':'/dev/null'),
      '-c','core.longpaths=true','-c','core.fsmonitor=false','-c','credential.helper=','-c','http.followRedirects=false',
      '-c','protocol.allow=never','-c','protocol.https.allow=always',
      ...(allowFile?['-c','protocol.file.allow=always']:[]),'-c','submodule.recurse=false',
      ...args],{cwd,env,encoding:'utf8',timeout:120000,maxBuffer,windowsHide:true});
    if(result.error||!accepted.includes(result.status)){
      const error=String(result.stderr??'').trim().slice(0,700);
      const safe=token?error.split(token).join('[TOKEN]'):error;
      throw Error('GitHub Git-Befehl fehlgeschlagen. '+(safe||'Zeitlimit, Berechtigung oder Ausgabe pruefen.'));
    }
    return result.stdout;
  }
  function location(repo){
    const name=repositoryName(repo),folder=repositoryFolder(name,workRoot,path);
    const meta=path.join(metadataRoot,digest(name.toLowerCase()));
    ensureDirectory(workRoot);ensureDirectory(metadataRoot);
    return {name,folder,meta,url:remoteUrl(name)};
  }
  function command(loc,args,opts={}){
    return git(['--git-dir='+loc.meta,'--work-tree='+loc.folder,...args],{cwd:loc.folder,...opts});
  }
  function validate(loc,branch){
    ensureDirectory(path.dirname(loc.folder));ensureDirectory(loc.folder);ensureDirectory(loc.meta);
    if(command(loc,['config','--local','--get','remote.origin.url']).trim()!==loc.url)
      throw Error('GitHub Remote stimmt nicht mit dem importierten Repository ueberein.');
    if(command(loc,['symbolic-ref','--short','HEAD']).trim()!==branch)
      throw Error('GitHub Arbeitsbranch wurde geaendert. Bitte den importierten Branch verwenden.');
  }
  function review(loc,branch){
    validate(loc,branch);
    const index=command(loc,['ls-files','--stage','-z']);
    if(splitZero(index).some(line=>line.startsWith('160000 ')))
      throw Error('GitHub Submodule werden in diesem Workflow noch nicht unterstuetzt.');
    const head=command(loc,['rev-parse','HEAD']).trim();
    const status=command(loc,['status','--short','--untracked-files=all']);
    const dirty=!!status.trim();
    const [behind,ahead]=command(loc,['rev-list','--left-right','--count','refs/remotes/origin/'+branch+'...HEAD']).trim().split(/\s+/).map(Number);
    const tracked=splitZero(command(loc,['diff','--name-only','-z','HEAD','--']));
    const untracked=splitZero(command(loc,['ls-files','--others','--exclude-standard','-z']));
    if(untracked.length>200)throw Error('GitHub Zu viele neue Dateien. Bitte ignorieren oder aufraeumen.');
    let diff=command(loc,['diff','--binary','--no-ext-diff','--no-textconv','HEAD','--']);
    for(const file of untracked){
      const absolute=path.resolve(loc.folder,file);
      const relative=path.relative(loc.folder,absolute);
      if(!relative||relative==='..'||relative.startsWith('..'+path.sep)||path.isAbsolute(relative))
        throw Error('GitHub Ungueltiger Dateipfad.');
      const stat=fs.lstatSync(absolute);
      if(stat.isSymbolicLink()){
        diff+='\nNeue symbolische Verknuepfung: '+file+' -> '+fs.readlinkSync(absolute)+'\n';
      }else if(stat.isFile()&&fs.realpathSync(absolute)===absolute){
        diff+='\n'+command(loc,['diff','--no-index','--binary','--no-ext-diff','--no-textconv','--',process.platform==='win32'?'NUL':'/dev/null',file],{cwd:loc.folder,accepted:[0,1]});
      }else throw Error('GitHub Unbekannter Dateityp. Bitte Projekt pruefen.');
      if(diff.length>maxDiff)throw Error('GitHub Diff zu gross. Bitte kleinere Aenderungen committen.');
    }
    if(diff.length>maxDiff||status.length>100000)throw Error('GitHub Diff zu gross. Bitte kleinere Aenderungen committen.');
    const blockedFiles=[...new Set([...tracked,...untracked].filter(suspicious))];
    return {head,branch,status,diff,dirty,ahead,behind,blockedFiles,fingerprint:digest(JSON.stringify([head,status,diff]))};
  }
  return function run(task){
    if(!task||!gitTaskKinds.has(task.kind))throw Error('GitHub Auftrag ungueltig.');
    const branch=repositoryBranch(task.branch),loc=location(task.repo);
    git(['check-ref-format','--branch',branch],{cwd:workRoot});
    const token=task.githubToken;
    if(['github-import','github-pull','github-push'].includes(task.kind)&&!allowFile&&
       (typeof token!=='string'||!token.trim()||/[\r\n]/.test(token)))throw Error('GitHub Token fehlt.');
    if(task.kind==='github-import'){
      if(fs.existsSync(loc.folder)||fs.existsSync(loc.meta)){
        validate(loc,branch);
        return {folder:loc.folder};
      }
      const owner=path.dirname(loc.folder);
      if(!fs.existsSync(owner)){fs.mkdirSync(owner,{mode:0o2750});if(process.platform!=='win32')fs.chmodSync(owner,0o2750)}
      ensureDirectory(owner);
      git(['clone','--no-local','--no-recurse-submodules','--single-branch','--branch',branch,
        '--separate-git-dir',loc.meta,'--',loc.url,loc.folder],{cwd:owner,token});
      validate(loc,branch);
      if(process.platform!=='win32')fs.chmodSync(loc.meta,0o700);
      share(loc.folder);
      return {folder:loc.folder};
    }
    const current=review(loc,branch);
    if(task.kind==='github-review')return current;
    if(task.kind==='github-pull'){
      if(current.dirty)throw Error('GitHub Pull blockiert: Es gibt ungesicherte Aenderungen.');
      command(loc,['fetch','--no-tags','--no-recurse-submodules','origin','refs/heads/'+branch],{token});
      command(loc,['merge','--ff-only','FETCH_HEAD']);
      share(loc.folder);
      return review(loc,branch);
    }
    if(task.fingerprint!==current.fingerprint)throw Error('GitHub Aenderungen haben sich seit der Vorschau geaendert. Bitte Diff neu laden.');
    if(current.blockedFiles.length)throw Error('GitHub Moegliche Geheimdateien erkannt. Bitte aus dem Commit entfernen.');
    if(current.behind>0)throw Error('GitHub Remote-Branch ist voraus. Bitte zuerst synchronisieren.');
    if(!current.dirty&&current.ahead===0)throw Error('GitHub Keine Aenderungen zum Pushen.');
    let message;
    if(current.dirty){
      const fileCount=current.status.trimEnd().split('\n').length;
      message=task.message===undefined
        ?(fileCount===1?'1 Datei aktualisieren':fileCount+' Dateien aktualisieren')
        :typeof task.message==='string'?task.message.trim():'';
      const author=task.author;
      if(!message||message.length>200||/[\x00-\x1f]/.test(message)||
         typeof author?.name!=='string'||!(/^[A-Za-z0-9-]{1,100}$/.test(author.name))||
         typeof author?.email!=='string'||!(/^\d+\+[A-Za-z0-9-]{1,100}@users\.noreply\.(?:github\.com|git\.bisqwitt\.dev)$/.test(author.email)))
        throw Error('GitHub Commit-Nachricht oder Autor ungueltig.');
      command(loc,['add','-A','--','.']);
      command(loc,['-c','user.name='+author.name,'-c','user.email='+author.email,'commit','--no-gpg-sign','-m',message]);
    }
    command(loc,['push','--no-verify','origin','HEAD:refs/heads/'+branch],{token});
    const after=review(loc,branch);
    return {head:after.head,branch,repo:loc.name,...(message&&{message})};
  };
}
if(process.argv[1]&&path.resolve(process.argv[1])===import.meta.filename){
  const emit=value=>process.stdout.write(JSON.stringify(value)+'\n');
  try{
    if(process.platform==='linux'&&(process.getuid()===0||process.env.HOME!=='/home/codex-git'))
      throw Error('GitHub Git-Worker muss unter seinem separaten Benutzer laufen.');
    let input='';process.stdin.setEncoding('utf8');
    for await(const chunk of process.stdin){input+=chunk;if(input.length>300000)throw Error('GitHub Auftrag zu gross.')}
    const task=JSON.parse(input);
    let options={};
    if(task.provider==='gitea'){
      const username=task.gitUsername;
      if(typeof username!=='string'||!(/^[A-Za-z0-9-]{1,100}$/).test(username))throw Error('GitHub Git Benutzer ungueltig.');
      const workRoot='/data/projects/gitea',metadataRoot='/home/codex-git/repositories/gitea';
      if(!fs.existsSync(workRoot)){fs.mkdirSync(workRoot,{mode:0o2750});fs.chmodSync(workRoot,0o2750)}
      if(!fs.existsSync(metadataRoot))fs.mkdirSync(metadataRoot,{mode:0o700});
      options={workRoot,metadataRoot,remoteUrl:repo=>'https://'+username+'@git.bisqwitt.dev/'+repo+'.git'};
    }
    const value=createGitManager(options)(task);
    emit({type:'result',ok:true,value});
  }catch(error){
    emit({type:'result',ok:false,error:String(error.message).startsWith('GitHub ')?error.message:'GitHub Git-Auftrag fehlgeschlagen.'});process.exitCode=1;
  }
}
