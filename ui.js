const $=id=>document.getElementById(id);
const sso=document.body?.dataset?.sso==='true';
if(sso)$('lobbyLink').hidden=false;
if(globalThis.location?.protocol==='https:'){
 $('loginHint').textContent='Gib deinen persönlichen Zugangscode ein.';
 $('folder').placeholder='/data/projects/start';
 $('folder').parentElement.firstChild.textContent='Projektordner auf dem Server';
}
const esc=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
const compact=globalThis.matchMedia?.('(max-width: 900px)');
if(compact){
 const drawer=$('drawer');
 const sidebar=$('sidebar'),tools=$('tools');
 function layout(){
   drawer.close();
   if(compact.matches)drawer.append(sidebar,tools);
   else{
     sidebar.hidden=false;tools.hidden=true;
     $('app').prepend(sidebar);
     drawer.append(tools);
   }
 }
 function openDrawer(nav){
   sidebar.hidden=compact.matches&&!nav;
   tools.hidden=nav;
   $('drawerTitle').textContent=nav?'Navigation':'Projektaktionen';
   drawer.className=nav?'navigation-drawer':'actions-drawer';
   drawer.showModal();
 }
 $('openNav').onclick=()=>openDrawer(true);
 $('openTools').onclick=()=>openDrawer(false);
 drawer.addEventListener('click',event=>{
   const button=event.target.closest('button');
   if(event.target===drawer||button&&!button.dataset.toggle&&button.id!=='status')drawer.close();
 },true);
 compact.addEventListener('change',layout);
 layout();
}
const busy=j=>['running','queued'].includes(j.status);
const labels={running:'Läuft',queued:'Wartet',done:'Fertig',error:'Fehler',cancelled:'Gestoppt'};
let current='',currentThread='',activeFolder='',state,timeout,version=0,last='',poll,repoChoices=[],pushPending=false;
let view='chat',sending=false,projectsSignature='',apiJobsSignature='';
let folderDialog=null,moveDialog=null,sidebarSignature='';
let usagePage=0,usageVersion=0,usageSignature='';
const collapsed=new Set();
const folders=s=>s?.folders||[];
const threads=s=>s?.threads||[];
const folderById=(id,s=state)=>folders(s).find(f=>f.id===id);
const currentJob=(s=state)=>threads(s).find(j=>currentThread&&j.thread===currentThread)||s?.jobs.find(j=>j.id===current);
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
 folderDialog=moveDialog=null;
 $('giteaCreateForm').hidden=$('githubForm').hidden=$('folderForm').hidden=$('moveForm').hidden=true;
 $('projectForm').hidden=text!==undefined;
 $('copy').hidden=$('output').hidden=text===undefined;
 $('output').textContent=text||'';$('modal').showModal();
}
function setView(next){
 view=next;
 $('chat').hidden=next!=='chat';$('api').hidden=next!=='api';$('projectView').hidden=next!=='projects';
 $('chatHeader').hidden=$('chatActions').hidden=next!=='chat';
 $('pageTitle').hidden=next==='chat';$('pageTitle').textContent=next==='projects'?'Projekte':next==='api'?'API & Nutzung':'';
 for(const [id,tab] of [['chatNav','chat'],['projectNav','projects'],['keys','api']])$(id).className='nav-link'+(next===tab?' active':'');
}
function resetChat(keys=false){
 last='';setView(keys?'api':'chat');$('prompt').value='';
}
function startConversation(folderId='',projectId){
 current=currentThread='';activeFolder=folderId;
 if(folderId)collapsed.delete(folderId);
 if(projectId!==undefined)$('projects').value=projectId;
 resetChat();
 return refresh();
}
function select(id='',keys=false){
 if(keys){
   setView('api');
   return refresh();
 }
 if(!id)return startConversation();
 const j=threads(state).find(j=>j.id===id)||state.jobs.find(j=>j.id===id);
 if(!j)return;
 current=j.id;currentThread=j.kind==='chat'?j.thread:'';
 activeFolder=j.folder_id||'';
 if(activeFolder)collapsed.delete(activeFolder);
 if(j.project)$('projects').value=j.project;
 resetChat();
 return refresh();
}
function renderSidebar(s){
 const query=($('conversationSearch').value||'').trim().toLowerCase();
 const matches=j=>!query||j.title.toLowerCase().includes(query)||(folderById(j.folder_id,s)?.name||'').toLowerCase().includes(query);
 const signature=JSON.stringify([folders(s),threads(s),activeFolder,current,currentThread,[...collapsed],query]);
 if(sidebarSignature===signature)return;
 sidebarSignature=signature;
 const threadRow=j=>'<div class="tree-row thread-row"><button class="thread-title'+(currentThread===j.thread?' active':'')+'" data-thread="'+j.id+'">'+(busy(j)?'<span class="activity-dot" aria-label="Läuft"></span>':'')+esc(j.title)+'</button><button type="button" class="tree-icon" data-move="'+j.thread+'" title="Gespräch verschieben" aria-label="Gespräch verschieben">⋯</button></div>';
 let html='';
 const shownFolders=folders(s).filter(f=>!query||f.name.toLowerCase().includes(query)||threads(s).some(j=>j.folder_id===f.id&&matches(j)));
 if(shownFolders.length){
   html+='<div class="nav-label">ORDNER</div>';
   for(const f of shownFolders){
     const closed=!query&&collapsed.has(f.id);
     html+='<section class="folder-group"><div class="tree-row folder-row'+(activeFolder===f.id&&!currentThread?' active':'')+'"><button class="tree-icon" data-toggle="'+f.id+'" aria-expanded="'+(!closed)+'" aria-label="Ordner auf- oder zuklappen">'+(closed?'▸':'▾')+'</button><button class="folder-title" data-folder="'+f.id+'"><span class="folder-glyph" aria-hidden="true">▰</span>'+esc(f.name)+'</button><button class="tree-icon" data-edit="'+f.id+'" aria-label="Ordner bearbeiten" title="Ordner bearbeiten">⋯</button></div>';
     if(!closed){
       html+='<div class="folder-children">'+threads(s).filter(j=>j.folder_id===f.id&&matches(j)).map(threadRow).join('')+(!query?'<button class="folder-new" data-folder="'+f.id+'">+ Neues Gespräch</button>':'')+'</div>';
     }
     html+='</section>';
   }
 }
 const unfiled=threads(s).filter(j=>!j.folder_id&&matches(j));
 if(unfiled.length)html+='<div class="nav-label">VERLAUF</div>'+unfiled.map(threadRow).join('');
 if(!html&&query)html='<p class="nav-empty">Keine passenden Gespräche.</p>';
 $('recent').innerHTML=html;
}
function renderProjectList(s){
 const query=($('projectSearch').value||'').trim().toLowerCase();
 const signature=JSON.stringify([s.projects,query,s.giteaEnabled,s.githubEnabled,s.gitBusy]);
 if(signature===projectsSignature)return;projectsSignature=signature;
 $('importGitProject').hidden=!s.giteaEnabled;$('importGithubProject').hidden=!s.githubEnabled;
 $('newProject').disabled=$('importGitProject').disabled=$('importGithubProject').disabled=!!s.gitBusy;
 const list=s.projects.filter(p=>(p.name+' '+(p.repo||'')).toLowerCase().includes(query));
 $('projectList').innerHTML=list.map(p=>{
   const provider=p.provider==='gitea'?'Bisqwitt Git':p.repo?'GitHub':'Lokaler Ordner';
   const repo=p.repo||p.folder||'';
   return '<button type="button" class="project-card" data-project="'+p.id+'"><span class="project-icon" aria-hidden="true">'+(p.repo?'⌘':'▤')+'</span><span class="project-card-body"><strong>'+esc(p.name)+'</strong><small>'+esc(repo)+'</small><span class="project-card-meta">'+esc(provider)+(p.branch?' · '+esc(p.branch):'')+'</span></span><span class="card-arrow" aria-hidden="true">→</span></button>';
 }).join('')||'<div class="empty-panel">'+(query?'Keine passenden Projekte.':'Erstelle ein Projekt oder importiere ein Repository.')+'</div>';
}
function renderApiJobs(s){
 const jobs=s.jobs.filter(j=>j.kind!=='chat'),signature=JSON.stringify(jobs);
 if(signature===apiJobsSignature)return;apiJobsSignature=signature;
 $('apiJobs').innerHTML=jobs.map(j=>'<button class="api-job" data-job="'+j.id+'"><span><b>'+esc(j.title)+'</b><small>'+esc(new Date(j.created).toLocaleString('de-CH'))+'</small></span><span class="job-state '+(busy(j)?'running':'')+'">'+esc(labels[j.status]||j.status)+'</span></button>').join('')||'<p class="subtle">Noch keine API-Aufträge.</p>';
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
   $('projects').innerHTML='<option value="">Kein Arbeitsprojekt</option>'+s.projects.map(p=>'<option value="'+p.id+'">'+esc(p.name)+'</option>').join('');
 }
 state=s;
 const job=currentJob(s);
 if(job?.kind==='chat'){
   current=job.id;currentThread=job.thread;activeFolder=job.folder_id||'';
 }
 const folder=folderById(activeFolder,s);
 if(!folder)activeFolder='';
 if(job?.project)$('projects').value=job.project;
 else if(folder)$('projects').value=folder.project_id||'';
 else if(s.projects.some(p=>p.id===previous))$('projects').value=previous;
 else $('projects').value=s.projects[0]?.id||'';
 $('projects').disabled=!!folder||job?.kind==='chat';
 $('folderContext').hidden=!folder;
 $('folderContext').textContent=folder?.name||'';
 renderSidebar(s);
 renderProjectList(s);renderApiJobs(s);
 $('tokenCount').textContent=s.tokens.length+' aktiv';
 $('tokens').innerHTML=s.tokens.map(t=>'<div class="row"><button class="right" data-id="'+t.id+'">Widerrufen</button><b>'+esc(t.label)+'</b><br>'+ (t.scope==='tests'?'Testvorschläge':'Textanfragen')+' · '+new Date(t.created).toLocaleDateString('de-CH')+'</div>').join('');
 if(!$('api').hidden)await refreshUsage();
 if(v!==version)return;
 if(view!=='chat')return;
 const project=s.projects.find(p=>p.id===$('projects').value);
 const feed=$('feed');
 $('composer').hidden=!project||!!job&&job.kind!=='chat';
 $('composerHint').hidden=$('composer').hidden;
 const gitLocked=s.gitBusy||s.jobs.some(busy);
 const linked=!!(project?.repo&&(project.provider==='gitea'?s.giteaEnabled:s.githubEnabled));
 $('giteaImport').hidden=!s.giteaEnabled||!!folder?.project_id;
 $('giteaImport').disabled=!!gitLocked;
 $('add').hidden=!!folder?.project_id;
 $('githubImport').hidden=!s.githubEnabled||!!folder?.project_id;
 $('githubImport').textContent=folder?'Repository verbinden':'GitHub importieren';
 $('githubImport').disabled=!!gitLocked;
 $('repoBranch').hidden=!linked;
 $('repoBranch').textContent=linked?(project.provider==='gitea'?'Bisqwitt Git / ':'')+project.branch:'';
 for(const id of ['githubPull','githubPush','githubDeployment']){
   $(id).hidden=!linked;$(id).disabled=!!gitLocked||(id==='githubPush'&&pushPending);
 }
 $('diff').disabled=!project||!!(linked&&gitLocked);
 $('composerStatus').textContent=job&&busy(job)?'Codex arbeitet …':s.gitBusy?'Git-Aktion läuft …':'';
 $('composer').querySelector?.('button')&&($('composer').querySelector('button').disabled=!!(s.gitBusy||sending||job&&busy(job)));
 const signature=JSON.stringify([folder,project,job]);
 if(last===signature)return;
 if(!job){
   feed.innerHTML='<div class="welcome"><span class="welcome-mark" aria-hidden="true">⌘</span><h1>'+esc(folder?.name||project?.name||'Dein Arbeitsbereich')+'</h1>'+(project?'<p>Was möchtest du umsetzen?</p><span class="welcome-repo">'+esc(project.repo||project.folder)+'</span><div class="welcome-actions"><button data-action="diff">Änderungen ansehen</button><button data-action="projects">Projekt wechseln</button></div>':'<p>Erstelle ein Projekt oder verbinde ein vorhandenes Repository.</p><div class="welcome-actions"><button class="primary" data-action="add">Projekt erstellen</button><button data-action="projects">Projekte ansehen</button></div>')+'</div>';
 }else{
   const result=job.kind==='chat'?await api('/thread/'+job.thread):{jobs:[await api('/job/'+job.id)],total:1};
   if(v!==version)return;
   const follow=feed.dataset?.job!==job.id||feed.scrollHeight-feed.clientHeight-feed.scrollTop<60;
   const position=feed.scrollTop;
   if(feed.dataset)feed.dataset.job=job.id;
   const omitted=result.total>result.jobs.length;
   if(!feed.querySelectorAll){
     feed.innerHTML=result.jobs.map(turn).join('');
   }else{
     // Keep completed messages mounted so progress updates preserve diagrams and selections.
     const nodes=Array.from(feed.querySelectorAll('.turn'));
     if(!nodes.length||nodes[0].dataset.key!==result.jobs[0]?.id||!!feed.querySelector('.omitted')!==omitted){
       feed.innerHTML=omitted?'<p class="omitted">Die letzten '+result.jobs.length+' von '+result.total+' Aufträgen werden angezeigt.</p>':'';
       nodes.length=0;
     }
     result.jobs.forEach((item,i)=>{
       const old=nodes[i];
       if(old?.dataset.key===item.id&&old.dataset.done==='true')return;
       const template=document.createElement('template');
       template.innerHTML=turn(item);
       const node=template.content.firstElementChild;
       node.dataset.key=item.id;
       node.dataset.done=String(!busy(item));
       if(old)old.replaceWith(node);
       else feed.append(node);
       if(item.answer)renderAnswer(node.querySelector('.answer'),item.answer);
     });
     nodes.slice(result.jobs.length).forEach(node=>node.remove());
   }
   feed.scrollTop=follow?feed.scrollHeight:position;
 }
 last=signature;
 }finally{if(v===version&&!$('app').hidden)poll=setTimeout(()=>refresh().catch(e=>message(e.message)),2500)}
}

function setModels(models=[]){
 const select=$('model');
 if(!select.add)return;
 let previous=select.value||localStorage.getItem('hub.model')||'';
 if(!select.onchange)$('modelId').value=localStorage.getItem('hub.modelId')||'';
 if(previous==='custom'){
   const id=$('modelId').value.trim();
   if(!id||models.some(model=>model.id===id))previous=id;
 }
 select.length=1;
 for(const {id,label} of models)select.add(new Option(label,id));
 select.add(new Option('Eigene Modell-ID …','custom'));
 select.value=previous;
 if(select.selectedIndex<0)select.value='';
 select.onchange=()=>{
   $('modelId').hidden=$('modelId').disabled=select.value!=='custom';
   localStorage.setItem('hub.model',select.value);
 };
 $('modelId').onchange=()=>localStorage.setItem('hub.modelId',$('modelId').value);
 select.onchange();
}
const selectedModel=()=>$('model').value==='custom'?$('modelId').value:$('model').value;
$('prompt').onkeydown=e=>{
 if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing&&!e.repeat){
   e.preventDefault();
   const send=$('composer').querySelector('button');
   if(!send.disabled)$('composer').requestSubmit(send);
 }
};

function copyButton(source){
 const button=document.createElement('button');
 button.textContent='Kopieren';
 button.onclick=async()=>{
   try{
     await navigator.clipboard.writeText(source);
     button.textContent='Kopiert';
     setTimeout(()=>button.textContent='Kopieren',1600);
   }catch{message('Kopieren nicht möglich. Bitte Text markieren.')}
 };
 return button;
}
function addDiagram(pre,source){
 const frame=document.createElement('iframe');
 frame.setAttribute('sandbox','allow-scripts');
 frame.title='Mermaid-Diagramm';
 frame.src='/diagram.html';
 frame.loading='lazy';
 const details=document.createElement('details');
 const summary=document.createElement('summary');
 summary.textContent='Diagrammcode';
 details.append(summary);
 pre.before(frame,details);
 details.append(pre);
 frame.onload=()=>{
   const {port1,port2}=new MessageChannel();
   port1.onmessage=({data})=>{
     if(!Number.isFinite(data)||data<=0){
       frame.remove();
       details.open=true;
       summary.textContent='Diagramm nicht lesbar · Quelltext';
     }else frame.height=Math.min(data+8,900);
   };
   frame.contentWindow.postMessage(source,'*',[port2]);
 };
}
function renderAnswer(container,value){
 const source=typeof value==='string'?value:JSON.stringify(value,null,2);
 if(typeof value!=='string'){
   const pre=document.createElement('pre');
   pre.textContent=source;
   container.append(pre);
 }else{
   try{
     const renderer=new marked.Renderer();
     renderer.html=({text})=>esc(text);
     renderer.image=({text})=>esc(text);
     container.innerHTML=DOMPurify.sanitize(marked.parse(source,{renderer}),{
       ALLOWED_TAGS:'p br strong em del ul ol li h1 h2 h3 h4 h5 h6 hr blockquote pre code a table thead tbody tr th td'.split(' '),
       ALLOWED_ATTR:['class','href','start'],ALLOW_DATA_ATTR:false,ALLOWED_URI_REGEXP:/^https?:\/\//i
     });
     for(const link of container.querySelectorAll('a[href]')){
       link.target='_blank';link.rel='noopener noreferrer';
     }
     for(const code of container.querySelectorAll('pre > code')){
       const pre=code.parentNode, raw=code.textContent;
       const lang=code.className.replace(/^language-/,'');
       const bar=document.createElement('div');
       bar.className='codebar';
       bar.append(lang||'Text',copyButton(raw));
       pre.before(bar);
       if(lang==='mermaid'&&raw.length<40000)addDiagram(pre,raw);
       else if(lang&&hljs.getLanguage(lang)&&raw.length<60000)hljs.highlightElement(code);
     }
   }catch{container.textContent=source}
 }
 container.append(copyButton(source));
}
function turn(j){
 const info=[new Date(j.created).toLocaleString('de-CH'),j.kind!=='chat'?'API · '+j.kind:'',j.model].filter(Boolean);
 const progress=j.status==='done'?'':'<span class="job-state '+(busy(j)?'running':j.status==='error'?'failed':'')+'">'+esc(labels[j.status]||j.status)+'</span>';
 return '<section class="turn"><div class="user-message"><div class="question">'+esc(j.title)+'</div><small>'+esc(info.join(' · '))+'</small></div>'+
   '<div class="assistant-message"><div class="author"><span class="assistant-avatar" aria-hidden="true">⌘</span><b>Codex</b>'+progress+
   (busy(j)?' <button class="stop-button" data-id="'+j.id+'">Stoppen</button>':'')+'</div>'+(j.status!=='done'&&j.detail?'<p class="job-detail">'+esc(j.detail)+'</p>':'')+'<div class="answer"></div></div></section>';
}

const number=n=>n==null?'–':Number(n).toLocaleString('de-CH');
const totalTokens=u=>u.input_tokens==null||u.output_tokens==null?null:u.input_tokens+u.output_tokens;
const dateTime=n=>new Date(n).toLocaleString('de-CH');
function tokenMetrics(u){
 if(u.input_tokens==null)return u.job_id?'Nicht gemessen':'–';
 return '<b>'+number(totalTokens(u))+'</b><small>Input '+number(u.input_tokens)+' · Output '+number(u.output_tokens)+'</small>'+
   (u.cached_input_tokens==null?'':'<small>Cache '+number(u.cached_input_tokens)+'</small>')+
   (u.reasoning_output_tokens==null?'':'<small>Reasoning '+number(u.reasoning_output_tokens)+'</small>');
}
async function refreshUsage(){
 const v=++usageVersion;
 const params='?days='+encodeURIComponent($('usageDays').value||'30')+'&token='+encodeURIComponent($('usageToken').value||'')+'&page='+usagePage;
 const data=await api('/api-usage'+params);
 if(v!==usageVersion||!data.totals||$('api').hidden)return;
 const signature=JSON.stringify(data);
 if(signature===usageSignature)return;
 usageSignature=signature;
 const t=data.totals;
 const cards=[
   ['HTTP-Anfragen',number(t.requests),number(t.polls)+' Statusabfragen'],
   ['KI-Aufträge',number(t.jobs),number(t.measured)+' mit Tokenmessung'],
   ['Gemeldete Tokens',number(totalTokens(t)),'Input '+number(t.input_tokens)+' / Output '+number(t.output_tokens)],
   ['HTTP-Fehler',number(t.errors),'Status 400 oder höher']
 ];
 $('usageSummary').innerHTML=cards.map(([label,value,detail])=>'<div class="usage-card"><small>'+label+'</small><strong>'+value+'</strong><small>'+detail+'</small></div>').join('');
 const chosen=$('usageToken').value||'';
 $('usageToken').innerHTML='<option value="">Alle Zugänge</option>'+data.keys.map(k=>'<option value="'+k.id+'">'+esc(k.label+(k.active?'':' (widerrufen)'))+'</option>').join('');
 $('usageToken').value=chosen;
 $('usageByToken').innerHTML=data.byToken.map(k=>'<tr><td><b>'+esc(k.label)+'</b><small>'+esc(k.scope)+' · '+esc(k.token_id.slice(0,8))+'</small></td><td>'+number(k.requests)+'</td><td>'+number(k.jobs)+'<small>'+number(k.measured)+' gemessen</small></td><td>'+number(k.input_tokens)+'</td><td>'+number(k.output_tokens)+'</td><td>'+dateTime(k.last_seen)+'</td></tr>').join('')||'<tr><td colspan="6">Keine Anfragen im gewählten Zeitraum.</td></tr>';
 $('usageRows').innerHTML=data.rows.map(r=>{
   let description=r.description;
   if(description&&r.scope==='tests'){try{description=JSON.stringify(JSON.parse(description),null,2)}catch{}}
   const request='<b>'+esc(r.method+' '+r.endpoint)+'</b>'+
     (description?'<details><summary>'+esc(r.endpoint==='/v1/jobs/:id'?'Statusabfrage ansehen':r.scope==='tests'?'Testanfrage ansehen':'Textanfrage ansehen')+'</summary><pre>'+esc(description)+'</pre></details>':'')+
     (r.job_id?'<small>Auftrag '+esc(r.job_id)+'</small>':'');
   return '<tr><td>'+dateTime(r.created)+'<small>'+esc(r.label)+' · '+esc(r.token_id.slice(0,8))+'</small></td><td>'+request+'</td><td><span class="usage-status '+(r.status>=400?'bad':'')+'">'+(r.status??(r.elapsed_ms==null?'Offen':'Verbindung beendet'))+'</span>'+
     (r.job_status?'<small>'+esc(labels[r.job_status]||r.job_status)+'</small>':'')+
     (r.elapsed_ms==null?'':'<small>'+number(r.elapsed_ms)+' ms</small>')+'</td><td>'+tokenMetrics(r)+'</td></tr>';
 }).join('')||'<tr><td colspan="4">Keine Anfragen vorhanden.</td></tr>';
 $('usagePage').textContent=t.requests?number(data.page*data.pageSize+1)+'–'+number(Math.min(t.requests,(data.page+1)*data.pageSize))+' von '+number(t.requests):'0 Anfragen';
 $('usagePrev').disabled=data.page===0;
 $('usageNext').disabled=(data.page+1)*data.pageSize>=t.requests;
}
function resetUsage(){usagePage=0;return refreshUsage()}
$('usageDays').onchange=()=>resetUsage().catch(e=>message(e.message));
$('usageToken').onchange=()=>resetUsage().catch(e=>message(e.message));
bind('usageRefresh',refreshUsage);
bind('usagePrev',()=>{usagePage=Math.max(0,usagePage-1);return refreshUsage()});
bind('usageNext',()=>{usagePage++;return refreshUsage()});

async function status(){
 try{
   const result=await api('/status',{});
   $('status').textContent='● '+result.status;
   setModels(result.models);
   if(!result.models?.length)$('status').textContent='Modellliste fehlt · Erneut laden';
 }
 catch{$('status').textContent='○ CLI prüfen';message('Codex CLI prüfen und mit ChatGPT anmelden.')}
}
bind('login',async()=>{const {session}=await api('/login',{code:$('code').value});sessionStorage.setItem('hub',session);$('code').value='';await refresh();status()});
bind('logout',async()=>{await api('/logout',{});if(sso){location.replace('https://bisqwitt.dev/');return}sessionStorage.removeItem('hub');location.reload()});
bind('status',status);bind('fresh',()=>select());bind('keys',()=>select('',true));
bind('chatNav',()=>{setView('chat');return refresh()});
bind('projectNav',()=>{setView('projects');return refresh()});
$('conversationSearch').oninput=()=>{if(state)renderSidebar(state)};
$('projectSearch').oninput=()=>{if(state)renderProjectList(state)};
bind('projectList',e=>{const id=(e.target.closest?.('button')||e.target).dataset.project;if(id)return startConversation('',id)});
bind('apiJobs',e=>{const id=(e.target.closest?.('button')||e.target).dataset.job;if(id)return select(id)});
for(const [id,target] of [['newProject','add'],['importGitProject','giteaImport'],['importGithubProject','githubImport']])bind(id,e=>{current=currentThread=activeFolder='';return $(target).onclick(e)});
$('projects').onchange=()=>startConversation(activeFolder,$('projects').value).catch(e=>message(e.message));
function showFolderForm(folder=null){
 show(folder?'Projektordner bearbeiten':'Neuer Projektordner','');
 folderDialog=folder?.id||'';
 $('output').hidden=$('copy').hidden=true;$('folderForm').hidden=false;
 $('folderName').value=folder?.name||'';
 $('folderProject').innerHTML='<option value="">Noch nicht verbunden</option>'+state.projects.map(p=>'<option value="'+p.id+'">'+esc(p.name)+'</option>').join('');
 $('folderProject').value=folder?.project_id||'';
 const hasThreads=!!folder&&threads(state).some(j=>j.folder_id===folder.id);
 $('folderProject').disabled=hasThreads;
 $('folderHint').textContent=hasThreads?'Verschiebe die Gespräche zuerst, wenn du das Repository wechseln möchtest.':'Du kannst das Repository auch später im Ordner verbinden.';
 $('folderDelete').hidden=!folder;
 $('folderSave').textContent=folder?'Speichern':'Erstellen';
}
function showMoveForm(thread){
 const j=threads(state).find(t=>t.thread===thread);
 if(!j)return;
 show('Gespräch verschieben','');moveDialog=thread;
 $('output').hidden=$('copy').hidden=true;$('moveForm').hidden=false;
 $('moveTarget').innerHTML='<option value="">Ohne Ordner</option>'+folders(state).filter(f=>!f.project_id||f.project_id===j.project).map(f=>'<option value="'+f.id+'">'+esc(f.name+(f.project_id?'':' (Arbeitsprojekt wird verbunden)'))+'</option>').join('');
 $('moveTarget').value=j.folder_id||'';
 $('moveHint').textContent='Es stehen nur Ordner mit demselben oder noch keinem Arbeitsprojekt zur Auswahl.';
}
bind('folderCreate',()=>showFolderForm());
bind('folderForm',async()=>{
 const id=folderDialog,name=$('folderName').value,project=$('folderProject').value;
 if(id){
   await api('/folders/update',{id,name,project});
   $('modal').close();await refresh();
 }else{
   const created=await api('/folders/create',{name,project});
   $('modal').close();await startConversation(created.id);
 }
});
bind('folderDelete',async()=>{
 const id=folderDialog;if(!id)return;
 if(!confirm('Diesen Ordner entfernen? Gespräche bleiben ohne Ordner erhalten. Repository und Dateien werden nicht gelöscht.'))return;
 await api('/folders/delete',{id,confirm:true});
 $('modal').close();
 if(activeFolder===id&&!currentThread)await startConversation();
 else await refresh();
});
bind('moveForm',async()=>{
 if(!moveDialog)return;
 const folder=$('moveTarget').value;
 await api('/folders/move',{thread:moveDialog,folder});
 if(folder)collapsed.delete(folder);
 $('modal').close();await refresh();
});
bind('recent',e=>{
 const data=(e.target.closest?.('button')||e.target).dataset;
 if(data.toggle){
   if(collapsed.has(data.toggle))collapsed.delete(data.toggle);else collapsed.add(data.toggle);
   renderSidebar(state);return;
 }
 if(data.folder)return startConversation(data.folder);
 if(data.edit)return showFolderForm(folderById(data.edit));
 if(data.move)return showMoveForm(data.move);
 if(data.thread||data.job)return select(data.thread||data.job);
});
bind('add',()=>{if(!state?.giteaEnabled)return show('Projekt hinzufuegen');show('Neues Bisqwitt Git Projekt','');$('output').hidden=$('copy').hidden=true;$('giteaCreateForm').hidden=false;$('giteaTeamId').value=state.iosTeamId||'';renderCreateType();});
bind('close',()=>$('modal').close());
$('modal').onclose=()=>{folderDialog=moveDialog=null;$('output').textContent=''};
bind('copy',async()=>{await navigator.clipboard.writeText($('output').textContent);$('warning').textContent='Kopiert'});
bind('projectForm',async()=>{
 const {id}=await api('/project',{name:$('name').value,folder:$('folder').value});
 if(activeFolder)await api('/folders/link',{id:activeFolder,project:id});
 $('projectForm').reset();$('modal').close();
 await startConversation(activeFolder,id);
 if(!activeFolder){$('projects').value=id;await refresh()}
});
let lastAutoRepo='';
function renderCreateType(){
 const ios=$('giteaType').value==='ios';
 $('giteaIosFields').hidden=$('giteaBundle').hidden=!ios;
 $('giteaAppName').required=$('giteaTeamId').required=ios;
 $('giteaName').pattern=ios?'[a-z0-9][a-z0-9-]{0,62}':'[A-Za-z0-9][A-Za-z0-9_.-]*';
 $('giteaCreateHint').textContent=ios?'Erstellt ein privates Repository mit SwiftUI-Projekt und richtet automatische Mac-Builds ein.':'Erstellt ein privates Repository in Bisqwitt Git.';
 $('giteaIosHint').textContent=state?.iosAutoBuild?'Der Mac-Worker richtet das Projekt ein und startet den ersten Build.':'Das iOS-Projekt wird erstellt; Mac-Worker bzw. IPA-Verteilung muss noch eingerichtet sein.';
 $('giteaBundle').textContent='Bundle Identifier: dev.bisqwitt.'+($('giteaName').value||'…');
}
$('giteaType').onchange=renderCreateType;
$('giteaName').oninput=renderCreateType;
$('giteaAppName').oninput=()=>{
 const slug=$('giteaAppName').value.normalize('NFKD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-+|-+$/g,'').slice(0,63).replace(/-+$/,'');
 if(!$('giteaName').value||$('giteaName').value===lastAutoRepo)$('giteaName').value=slug;
 lastAutoRepo=slug;renderCreateType();
};
bind('giteaCreateForm',async()=>{
 const button=$('giteaCreateForm').querySelector('button');button.disabled=true;
 try{
   const type=$('giteaType').value,ios=type==='ios';
   $('warning').textContent=ios?'SwiftUI-Projekt und Mac-Build werden eingerichtet ...':'Repository wird erstellt ...';
   const {id,setup,warning}=await api('/gitea/create',{name:$('giteaName').value,type,...(ios?{appName:$('giteaAppName').value,teamId:$('giteaTeamId').value.trim().toUpperCase(),confirm:true}:{})});
   if(activeFolder)await api('/folders/link',{id:activeFolder,project:id});$('giteaCreateForm').reset();lastAutoRepo='';$('modal').close();await startConversation(activeFolder,id);if(!activeFolder){$('projects').value=id;await refresh()}
   if(ios)message(setup?'iOS-Projekt erstellt. Erster Build wartet unter Mac Builds.':warning||'iOS-Projekt erstellt. Mac Builds einrichten.');
 }finally{button.disabled=false}
});
let importProvider='github';
const repoRoute=(p,action)=>'/'+(p?.provider==='gitea'?'gitea':'github')+'/'+action;
function selectedProject(){return state?.projects.find(p=>p.id===$('projects').value)}
function renderRepos(){
 const q=$('repoSearch').value.trim().toLowerCase();
 const repos=repoChoices.filter(r=>!r.archived&&r.fullName.toLowerCase().includes(q));
 $('repoList').innerHTML=repos.map(r=>'<option value="'+r.fullName+'">'+esc(r.fullName+' · '+r.branch+(r.private?' · privat':''))+'</option>').join('');
 $('repoCount').textContent=repos.length+' verfügbare Repositories';
 $('importSubmit').disabled=!repos.length;
}
async function openRepoImport(provider){
 importProvider=provider;const result=await api('/'+provider+'/repos');
 repoChoices=result.repositories;
 show(activeFolder?'Repository mit Projektordner verbinden':(provider==='gitea'?'Bisqwitt Git Repository importieren':'GitHub-Repository importieren'),'');
 $('output').hidden=$('copy').hidden=true;
 $('githubForm').hidden=false;$('repoSearch').value='';renderRepos();
}
bind('githubImport',()=>openRepoImport('github'));
bind('giteaImport',()=>openRepoImport('gitea'));
$('repoSearch').oninput=renderRepos;
bind('githubForm',async()=>{
 const repo=$('repoList').value;
 if(!repo)return;
 $('importSubmit').disabled=true;
 $('warning').textContent='Repository wird in die Sandbox geklont …';
 try{
   const {id}=await api('/'+importProvider+'/import',{repo});
   if(activeFolder)await api('/folders/link',{id:activeFolder,project:id});
   $('modal').close();await startConversation(activeFolder,id);
   if(!activeFolder){$('projects').value=id;await refresh()}
   message('Repository importiert.');
 }finally{$('importSubmit').disabled=false}
});
async function gitReview(){
 const p=selectedProject(),result=await api(repoRoute(p,'review'),{project:p.id});
 const content=(result.status+'\n'+result.diff).trim();
 show('Git-Diff · '+p.repo,content||'Keine Änderungen.');
 const blockers=result.blockedFiles?.length?'\nMögliche Geheimdateien: '+result.blockedFiles.join(', '):'';
 const summary=result.ahead+' lokale / '+result.behind+' fehlende Commits.'+blockers;
 $('output').textContent=summary+'\n\n'+(content||'Keine Änderungen.');
}
bind('diff',async()=>{
 if(selectedProject()?.repo&&(selectedProject().provider==='gitea'?state.giteaEnabled:state.githubEnabled))return gitReview();
 show('Git-Diff',(await api('/diff',{project:$('projects').value})).diff.trim()||'Keine Änderungen.');
});
bind('githubPull',async()=>{
 const p=selectedProject();
 if(!p)return;
 show('Pull · '+p.repo,'Repository wird synchronisiert …');
 try{
   const result=await api(repoRoute(p,'pull'),{project:p.id});
   $('output').textContent='Synchronisiert: '+p.branch+'\nCommit: '+result.head+'\n'+result.status;
 }catch(e){$('output').textContent='Pull nicht abgeschlossen.';throw e}
 await refresh();
});
bind('githubPush',async()=>{
 const p=selectedProject(),button=$('githubPush');
 if(!p||pushPending)return;
 pushPending=button.disabled=true;
 button.textContent='Commit & Push läuft …';
 try{
   const review=await api(repoRoute(p,'review'),{project:p.id});
   if(review.blockedFiles?.length)throw Error('Mögliche Geheimdateien erkannt. Details findest du unter „Git-Diff“.');
   if(review.behind)throw Error('Der Remote-Branch ist voraus. Bitte zuerst Pull ausführen.');
   if(!review.dirty&&!review.ahead){message('Keine Änderungen zum Pushen.');return}
   const result=await api(repoRoute(p,'push'),{project:p.id,fingerprint:review.fingerprint,confirm:true});
   message(result.message?'Gepusht: '+result.message:'Commits nach '+result.branch+' gepusht.');
   await refresh();
 }finally{
   pushPending=false;
   button.textContent='Commit & Push';
   button.disabled=!!(state?.gitBusy||state?.jobs.some(busy));
 }
});
bind('githubDeployment',async()=>{
 const p=selectedProject();
 const result=await api(repoRoute(p,'deployment'),{project:p.id});
 show('Deployment · '+p.repo,!result.sha?'Noch kein Push über Codex Hub.':
   'Commit: '+result.sha+'\n\n'+(result.reported.length?result.reported.map(row=>row.name+': '+row.state).join('\n'):'Noch kein Build- oder Deployment-Status. Prüfe das Deployment direkt in Railway.'));
});
bind('composer',async()=>{
 if(sending||state?.gitBusy||currentJob()&&busy(currentJob()))return;
 sending=true;const button=$('composer').querySelector?.('button');if(button)button.disabled=true;
 try{
   const {id,thread}=await api('/chat',{project:$('projects').value,prompt:$('prompt').value,model:selectedModel()||undefined,write:true,thread:currentThread||undefined,folder:activeFolder||null});
   current=id;currentThread=thread||id;$('prompt').value='';await refresh();
 }finally{sending=false;if(button)button.disabled=!!(state?.gitBusy||currentJob()&&busy(currentJob()))}
});
$('feed').onclick=async e=>{
 const data=(e.target.closest?.('button')||e.target).dataset;
 if(data.action){const target={projects:'projectNav',add:'add',diff:'diff'}[data.action];if(target)return $(target).onclick(e)}
 if(!data.id)return;
 try{await api('/cancel',{id:data.id});await refresh()}
 catch(error){message(error.message)}
};
bind('issue',async()=>{
 const data=await api('/tokens',{label:$('label').value,scope:$('scope').value});
 show('Token jetzt kopieren – nur einmal sichtbar',data.token);$('label').value='';await refresh();
});
bind('tokens',async e=>{
 const id=e.target.dataset.id;
 if(id&&confirm('Zugang widerrufen und laufende Aufträge dieses Tokens stoppen?')){await api('/revoke',{id});await refresh()}
});
refresh().then(status).catch(e=>{if($('login').hidden)message(e.message)});
