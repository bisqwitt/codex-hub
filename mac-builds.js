const $=id=>document.getElementById(id);
async function api(route,body){
  const response=await fetch('/mac-builds/'+route,{method:body===undefined?'GET':'POST',credentials:'same-origin',
    headers:{'Content-Type':'application/json','X-Hub-Session':sessionStorage.getItem('hub')||''},body:JSON.stringify(body)});
  if(response.status===401){location.replace('/');throw Error('Anmeldung erforderlich.')}
  const data=await response.json();
  if(!response.ok)throw Error(data.error||'Anfrage fehlgeschlagen.');
  return data;
}
let latest;
let setupBusy=false;
function render(data){
  latest=data;
  $('workerStatus').textContent=data.online?'Mac Worker: Online':data.paired?'Mac Worker: Offline':'Noch kein Mac verbunden';
  $('workerStatus').className=data.online?'mac-online':'';
  const select=$('project'),value=select.value;
  select.replaceChildren(...data.projects.map(p=>new Option(p.name,p.id)));
  if(data.projects.some(p=>p.id===value))select.value=value;
  $('build').disabled=!data.online||!data.projects.length||data.jobs.some(j=>['queued','running'].includes(j.status));
  const setupProjects=(data.gitProjects||[]).filter(p=>!data.projects.some(m=>m.git?.repo.toLowerCase()===p.full_name.toLowerCase()&&m.git.branch===p.branch)&&!(data.links||[]).some(m=>m.repo.toLowerCase()===p.full_name.toLowerCase()&&m.branch===p.branch)&&!data.jobs.some(j=>j.kind==='setup'&&['queued','running'].includes(j.status)&&j.git_repo?.toLowerCase()===p.full_name.toLowerCase()&&j.git_branch===p.branch));
  const setupSelect=$('setupProject'),setupPrevious=setupSelect.value;
  setupSelect.replaceChildren(...setupProjects.map(p=>new Option(p.full_name+' / '+p.branch,p.project_id)));
  if(setupProjects.some(p=>p.project_id===setupPrevious))setupSelect.value=setupPrevious;
  $('setupStatus').textContent=!data.managedSetup?'Mac-Worker einmal aktualisieren, um Projekte automatisch einzurichten.':!data.gitEnabled||!data.distributionEnabled?'Git- und IPA-Verteilung müssen eingerichtet sein.':!setupProjects.length?'Keine neuen Repositories. Importiere ein iOS-Repository im Codex Hub.':!data.online?'Der Auftrag wartet, bis der Mac wieder online ist.':'Wähle ein Repository aus.';
  $('setupButton').disabled=setupBusy||!data.managedSetup||!data.gitEnabled||!data.distributionEnabled||!setupProjects.length;
  $('gitStatus').textContent=data.gitEnabled?'Ein Push auf den verbundenen Branch startet einen Build.':'Bisqwitt Git oder Webhook nicht konfiguriert.';
  for(const [id,items] of [['gitProject',(data.gitProjects||[]).map(p=>[p.project_id,p.full_name+' / '+p.branch])],['gitMacProject',data.projects.filter(p=>p.git&&p.ipa).map(p=>[p.id,p.name+' / '+p.git.repo])]]){
    const select=$(id),previous=select.value;select.replaceChildren(...items.map(([value,label])=>new Option(label,value)));if(items.some(([value])=>value===previous))select.value=previous;
  }
  $('linkButton').disabled=!data.gitEnabled||!$('gitProject').value||!$('gitMacProject').value;
  $('gitLinks').replaceChildren(...(data.links||[]).map(link=>{const row=document.createElement('p'),button=document.createElement('button');row.textContent=link.repo+' / '+link.branch+' → '+link.project+' ';button.textContent='Deaktivieren';button.onclick=async()=>{try{await api('unlink',{macProject:link.project});await refresh()}catch(e){fail(e)}};row.append(button);return row;}));
  const labels={queued:'Wartet',running:'Laeuft',done:'Erfolgreich',error:'Fehlgeschlagen',cancelled:'Abgebrochen'};
  $('jobs').replaceChildren(...data.jobs.map(j=>{
    const row=document.createElement('div');row.className='row';
    const title=document.createElement('strong');title.textContent=(j.kind==='setup'?'Einrichtung: '+j.git_repo:data.projects.find(p=>p.id===j.project)?.name||j.project)+' - '+labels[j.status];
    const meta=document.createElement('p');meta.textContent=new Date(j.created).toLocaleString()+(j.detail?' · '+j.detail:'');
    row.append(title,meta);if(j.git_sha){const git=document.createElement('p');git.textContent='Git-Push: '+j.git_branch+' / '+j.git_sha.slice(0,9);row.append(git)}
    if(j.artifact){
      const detail=document.createElement('p');detail.textContent=j.artifact.title+' / Build '+j.artifact.version;
      const install=document.createElement('button');install.className='primary';install.textContent='Auf iPhone installieren';
      install.disabled=!data.distributionEnabled;
      install.onclick=async()=>{try{const {url}=await api('install',{id:j.id});location.assign(url)}catch(e){fail(e)}};
      row.append(detail,install);
    }
    return row;
  }));
}
async function refresh(){render(await api('state'))}
function fail(e){$('error').textContent=e.message}
$('pair').onclick=async()=>{
  if(latest?.paired&&!confirm('Vorhandenen Worker-Token ersetzen?'))return;
  try{const {token}=await api('pair',{});$('token').textContent=token;$('token').hidden=false;await refresh()}catch(e){fail(e)}
};
$('start').onsubmit=async event=>{
  event.preventDefault();$('build').disabled=true;
  try{await api('start',{project:$('project').value});await refresh()}catch(e){fail(e);await refresh().catch(fail)}
};
$('linkForm').onsubmit=async event=>{event.preventDefault();try{await api('link',{project:$('gitProject').value,macProject:$('gitMacProject').value});await refresh()}catch(e){fail(e)}};
$('setupForm').onsubmit=async event=>{
  event.preventDefault();if(setupBusy)return;setupBusy=true;$('setupButton').disabled=true;$('error').textContent='';
  try{await api('setup',{project:$('setupProject').value,scheme:$('setupScheme').value.trim(),container:$('setupPath').value.trim(),confirm:$('setupConfirm').checked});$('setupForm').reset();await refresh()}
  catch(e){fail(e)}finally{setupBusy=false;if(latest)render(latest)}
};
refresh().catch(fail);setInterval(()=>refresh().catch(fail),5000);
