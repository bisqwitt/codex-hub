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
let current='',state,timeout,version=0,last='',poll;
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
 if(JSON.stringify(state?.projects)!==JSON.stringify(s.projects)){
   $('projects').innerHTML=s.projects.map(p=>'<option value="'+p.id+'">'+esc(p.name)+'</option>').join('')||'<option value="">Kein Projekt</option>';
 }
 state=s;
 $('recent').innerHTML=s.jobs.map(j=>'<button data-id="'+j.id+'" class="'+(j.id===current?'active':'')+'">'+(busy(j)?'◷ ':j.kind==='chat'?'› ':'API · ')+esc(j.title)+'</button>').join('');
 $('tokens').innerHTML=s.tokens.map(t=>'<div class="row"><button class="right" data-id="'+t.id+'">Widerrufen</button><b>'+esc(t.label)+'</b><br>'+ (t.scope==='tests'?'Testvorschläge':'Textanfragen')+' · '+new Date(t.created).toLocaleDateString('de-CH')+'</div>').join('');
 const project=s.projects.find(p=>p.id===$('projects').value);
 const job=s.jobs.find(j=>j.id===current);
 const feed=$('feed');
 $('composer').hidden=!project||!!job&&(job.kind!=='chat'||busy(job));
 $('diff').disabled=!project;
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
$('modal').onclose=()=>{$('output').textContent=''};
bind('copy',async()=>{await navigator.clipboard.writeText($('output').textContent);$('warning').textContent='Kopiert'});
bind('projectForm',async()=>{
 const {id}=await api('/project',{name:$('name').value,folder:$('folder').value});
 $('projectForm').reset();$('modal').close();await select();$('projects').value=id;
});
bind('diff',async()=>show('Git-Diff',(await api('/diff',{project:$('projects').value})).diff.trim()||'Keine Änderungen.'));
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
