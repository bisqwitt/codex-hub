const $=id=>document.getElementById(id);
const sso=document.body?.dataset?.sso==='true';
if(sso)$('lobbyLink').hidden=false;
if(globalThis.location?.protocol==='https:'){
 $('loginHint').textContent='Gib deinen persönlichen Zugangscode ein.';
 $('folder').placeholder='/data/projects/start';
 $('folder').parentElement.firstChild.textContent='Projektordner auf dem Server';
 $('api').querySelector('h3').nextElementSibling.textContent='Für die gehostete Verbindung muss Testwerk diese Serveradresse unterstützen. Bewahre den Token im Backend auf.';
}
const esc=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
const busy=j=>['running','queued'].includes(j.status);
const labels={running:'Läuft',queued:'Wartet',done:'Fertig',error:'Fehler',cancelled:'Gestoppt'};
let current='',state,timeout,version=0,last='',poll,repoChoices=[],reviewContext=null;
function message(text){
 if($('modal').open){$('warning').textContent=text;return}
 $('notice').textContent=text;$('notice').hidden=false;
 clearTimeout(timeout);timeout=setTimeout(()=>$('notice').hidden=true,5000);
}
async function api(path,body){
 const headers={'Content-Type':'application/json'};
 if(!sso)headers['X-Hub-Session']=sessionStorage.getItem('hub')||'';
 const r=await fetch(path,{method:body===undefined?'GET':'POST',headers,credentials:sso?'same-origin':'omit',body:JSON.stringify(body)});
 const data=await r.json();
 if(r.status===401&&path!=='/login'){
   if(sso){location.replace('/');throw Error(data.error)}
   sessionStorage.removeItem('hub');
   if(!$('app').hidden)location.reload();
   $('login').hidden=false;
 }
 if(!r.ok)throw Error(data.error);
 return data;
}
function bind(id,fn){
 const el=$(id);
 el[el.tagName==='FORM'?'onsubmit':'onclick']=async e=>{
   e.preventDefault();
   try{await fn(e)}catch(error){message(error.message)}
 };
}
function show(title,text){
 $('heading').textContent=title;$('warning').textContent='';
 reviewContext=null;
 $('githubForm').hidden=$('commitForm').hidden=true;
 $('projectForm').hidden=text!==undefined;
 $('copy').hidden=$('output').hidden=text===undefined;
 $('output').textContent=text||'';$('modal').showModal();
}
function select(id='',keys=false){
 current=id;last='';$('api').hidden=!keys;$('chat').hidden=keys;
 const j=state.jobs.find(j=>j.id===id);
 if(j?.project)$('projects').value=j.project;
 $('mode').value='read';$('prompt').value='';
 return refresh();
}
async function refresh(){
 const v=++version;
 clearTimeout(poll);
 try{
 const s=await api('/state');
 if(v!==version)return;
 $('login').hidden=true;$('app').hidden=false;
 const previous=$('projects').value;
 if(JSON.stringify(state?.projects)!==JSON.stringify(s.projects)){
   $('projects').innerHTML=s.projects.map(p=>'<option value="'+p.id+'">'+esc(p.name)+'</option>').join('')||'<option value="">Kein Projekt</option>';
 }
 if(s.projects.some(p=>p.id===previous))$('projects').value=previous;
 state=s;
 $('recent').innerHTML=s.jobs.map(j=>'<button data-id="'+j.id+'" class="'+(j.id===current?'active':'')+'">'+(busy(j)?'◷ ':j.kind==='chat'?'› ':'API · ')+esc(j.title)+'</button>').join('');
 $('tokens').innerHTML=s.tokens.map(t=>'<div class="row"><button class="right" data-id="'+t.id+'">Widerrufen</button><b>'+esc(t.label)+'</b><br>'+ (t.scope==='tests'?'Testvorschläge':'Textanfragen')+' · '+new Date(t.created).toLocaleDateString('de-CH')+'</div>').join('');
 const project=s.projects.find(p=>p.id===$('projects').value);
 const job=s.jobs.find(j=>j.id===current);
 const feed=$('feed');
 $('composer').hidden=!project||!!job&&(job.kind!=='chat'||busy(job));
 const gitLocked=s.gitBusy||s.jobs.some(busy);
 const linked=!!(s.githubEnabled&&project?.repo);
 $('githubImport').hidden=!s.githubEnabled;
 $('githubImport').disabled=!!gitLocked;
 $('repoBranch').hidden=!linked;
 $('repoBranch').textContent=linked?project.branch:'';
 for(const id of ['githubPull','githubPushReview','githubDeployment']){
   $(id).hidden=!linked;$(id).disabled=!!gitLocked;
 }
 $('diff').disabled=!project||!!(linked&&gitLocked);
 $('composer').querySelector?.('button')&&($('composer').querySelector('button').disabled=!!s.gitBusy);
 const signature=JSON.stringify([project,job]);
 if(last===signature)return;
 if(!job){
   feed.innerHTML=project?'<small>ARBEITSBEREICH</small><h1>'+esc(project.name)+'</h1><pre>'+esc(project.folder)+'</pre><p>Stelle eine Frage zum Code. Wähle «Projekt bearbeiten», wenn Codex Dateien ändern und Tests ausführen soll.</p>':'<h1>Dein erstes Projekt</h1><p>Klicke oben auf «＋ Projekt» und gib den Pfad zu einem lokalen Ordner ein. Für reine API-Aufträge reicht ein API-Zugang.</p>';
 }else{
   const rows=s.jobs.filter(j=>j.thread===job.thread&&j.created<=job.created).slice(0,6).reverse();
   const jobs=await Promise.all(rows.map(j=>api('/job/'+j.id)));
   if(v!==version)return;
   feed.innerHTML=jobs.map(j=>'<small>'+new Date(j.created).toLocaleString('de-CH')+' · '+(j.kind==='chat'?(j.mode==='write'?'Projekt bearbeiten':'Nur lesen'):'API · '+j.kind)+'</small><pre class="question">'+esc(j.title)+'</pre><b>Codex · '+labels[j.status]+'</b> '+esc(j.detail)+(busy(j)?' <button data-id="'+j.id+'">Stoppen</button>':'')+(j.answer?'<pre>'+esc(typeof j.answer==='string'?j.answer:JSON.stringify(j.answer,null,2))+'</pre>':'')).join('');
   feed.scrollTop=feed.scrollHeight;
 }
 last=signature;
 }finally{if(v===version&&!$('app').hidden)poll=setTimeout(()=>refresh().catch(e=>message(e.message)),2500)}
}
async function status(){
 try{$('status').textContent='● '+(await api('/status',{})).status}
 catch{$('status').textContent='○ CLI prüfen';message('Codex CLI prüfen und mit ChatGPT anmelden.')}
}
bind('login',async()=>{const {session}=await api('/login',{code:$('code').value});sessionStorage.setItem('hub',session);$('code').value='';await refresh();status()});
bind('logout',async()=>{await api('/logout',{});if(sso){location.replace('https://bisqwitt.dev/');return}sessionStorage.removeItem('hub');location.reload()});
bind('status',status);bind('fresh',()=>select());bind('keys',()=>select('',true));
$('projects').onchange=()=>select().catch(e=>message(e.message));
bind('recent',e=>e.target.dataset.id&&select(e.target.dataset.id));
bind('add',()=>show('Projekt hinzufügen'));
bind('close',()=>$('modal').close());
$('modal').onclose=()=>{reviewContext=null;$('output').textContent=''};
bind('copy',async()=>{await navigator.clipboard.writeText($('output').textContent);$('warning').textContent='Kopiert'});
bind('projectForm',async()=>{
 const {id}=await api('/project',{name:$('name').value,folder:$('folder').value});
 $('projectForm').reset();$('modal').close();await select();$('projects').value=id;
});
function selectedProject(){return state?.projects.find(p=>p.id===$('projects').value)}
function renderRepos(){
 const q=$('repoSearch').value.trim().toLowerCase();
 const repos=repoChoices.filter(r=>!r.archived&&r.fullName.toLowerCase().includes(q));
 $('repoList').innerHTML=repos.map(r=>'<option value="'+r.fullName+'">'+esc(r.fullName+' · '+r.branch+(r.private?' · privat':''))+'</option>').join('');
 $('repoCount').textContent=repos.length+' verfügbare Repositories';
 $('importSubmit').disabled=!repos.length;
}
bind('githubImport',async()=>{
 const result=await api('/github/repos');
 repoChoices=result.repositories;
 show('GitHub-Repository importieren','');
 $('output').hidden=$('copy').hidden=true;
 $('githubForm').hidden=false;$('repoSearch').value='';renderRepos();
});
$('repoSearch').oninput=renderRepos;
bind('githubForm',async()=>{
 const repo=$('repoList').value;
 if(!repo)return;
 $('importSubmit').disabled=true;
 $('warning').textContent='Repository wird in die Sandbox geklont …';
 try{
   const {id}=await api('/github/import',{repo});
   $('modal').close();await select();$('projects').value=id;await select();
   message('Repository importiert.');
 }finally{$('importSubmit').disabled=false}
});
async function gitReview(){
 const p=selectedProject(),result=await api('/github/review',{project:p.id});
 const content=(result.status+'\n'+result.diff).trim();
 show('Git-Diff · '+p.repo,content||'Keine Änderungen.');
 reviewContext={project:p.id,branch:p.branch,repo:p.repo,...result};
 const blockers=result.blockedFiles?.length?' Mögliche Geheimdateien: '+result.blockedFiles.join(', '):'';
 $('gitMeta').textContent='Branch: '+p.branch+' · '+result.ahead+' lokale / '+result.behind+' fehlende Commits.'+blockers+' Ein Push kann ein automatisches Deployment auslösen.';
 $('commitForm').hidden=!(result.dirty||result.ahead);
 $('commitMessageLabel').hidden=!result.dirty;
 $('commitMessage').required=!!result.dirty;
 $('commitMessage').value='';
 $('pushSubmit').textContent=(result.dirty?'Commit & Push':'Push')+' → '+p.branch;
 $('pushSubmit').disabled=!!(blockers||result.behind);
}
bind('diff',async()=>{
 if(selectedProject()?.repo&&state.githubEnabled)return gitReview();
 show('Git-Diff',(await api('/diff',{project:$('projects').value})).diff.trim()||'Keine Änderungen.');
});
bind('githubPushReview',gitReview);
bind('githubPull',async()=>{
 const p=selectedProject();
 if(!p)return;
 show('Pull · '+p.repo,'Repository wird synchronisiert …');
 try{
   const result=await api('/github/pull',{project:p.id});
   $('output').textContent='Synchronisiert: '+p.branch+'\nCommit: '+result.head+'\n'+result.status;
 }catch(e){$('output').textContent='Pull nicht abgeschlossen.';throw e}
 await refresh();
});
bind('commitForm',async()=>{
 const review=reviewContext;
 if(!review||$('pushSubmit').disabled)return;
 if(!confirm('Änderungen auf '+review.repo+' ('+review.branch+') pushen? Dies kann ein Deployment auslösen.'))return;
 $('pushSubmit').disabled=true;
 $('warning').textContent='Commit und Push laufen …';
 try{
   const result=await api('/github/push',{project:review.project,fingerprint:review.fingerprint,message:$('commitMessage').value,confirm:true});
   show('Push erfolgreich',result.repo+' · '+result.branch+'\nCommit: '+result.head+'\n\nDas Deployment erfolgt durch die verbundene Hosting-Plattform. Unter „Deployment“ kannst du die von GitHub gemeldeten Checks prüfen.');
   await refresh();
 }finally{if(reviewContext)$('pushSubmit').disabled=false}
});
bind('githubDeployment',async()=>{
 const p=selectedProject();
 const result=await api('/github/deployment',{project:p.id});
 show('Deployment · '+p.repo,!result.sha?'Noch kein Push über Codex Hub.':
   'Commit: '+result.sha+'\n\n'+(result.reported.length?result.reported.map(row=>row.name+': '+row.state).join('\n'):'GitHub meldet noch keinen Status. Prüfe das Deployment direkt in Railway.'));
});
bind('composer',async()=>{
 const j=state.jobs.find(j=>j.id===current);
 const {id}=await api('/chat',{project:$('projects').value,prompt:$('prompt').value,write:$('mode').value==='write',thread:j?.status==='done'?j.thread:undefined});
 current=id;$('prompt').value='';await refresh();
});
bind('feed',async e=>{if(e.target.dataset.id){await api('/cancel',{id:e.target.dataset.id});await refresh()}});
bind('issue',async()=>{
 const data=await api('/tokens',{label:$('label').value,scope:$('scope').value});
 show('Token jetzt kopieren – nur einmal sichtbar',data.token);$('label').value='';await refresh();
});
bind('tokens',async e=>{
 const id=e.target.dataset.id;
 if(id&&confirm('Zugang widerrufen und laufende Aufträge dieses Tokens stoppen?')){await api('/revoke',{id});await refresh()}
});
refresh().then(status).catch(e=>{if($('login').hidden)message(e.message)});
