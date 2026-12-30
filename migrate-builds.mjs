// Run once on the old volume with the worker stopped. Only build tables leave the hub.
import {DatabaseSync} from 'node:sqlite';
const token=process.env.BUILDS_MIGRATION_TOKEN;
if(!/^[a-f0-9]{64}$/.test(token))throw Error('Set BUILDS_MIGRATION_TOKEN for this command.');
const db=new DatabaseSync('/data/state/hub.sqlite',{readOnly:true});
db.exec('BEGIN');
const snapshot={};
for(const table of ['mac_build_worker','mac_build_jobs','mac_build_links']){
  snapshot[table]=db.prepare('SELECT * FROM '+table+' ORDER BY rowid').all();
}
db.close();
if(snapshot.mac_build_jobs.some(j=>j.status==='running'))throw Error('Wait for active jobs to finish.');
const response=await fetch('https://bisqwitt.dev/internal/builds/import',{
  method:'POST',redirect:'error',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
  body:JSON.stringify(snapshot)
});
if(!response.ok)throw Error('Build migration failed: HTTP '+response.status);
console.log('Transferred builds:',snapshot.mac_build_jobs.length);
