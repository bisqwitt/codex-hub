import fs from 'node:fs';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {execute} from './worker.mjs';

export function sandboxProject(directory,workspace='/data/projects'){
  if(typeof directory!=='string'||!path.isAbsolute(directory)||directory.length>1000)
    throw Error('Codex Projektordner ungueltig.');
  const root=fs.realpathSync(workspace);
  const real=fs.realpathSync(directory);
  const rel=path.relative(root,real);
  if(!rel||path.isAbsolute(rel)||rel==='..'||rel.startsWith('..'+path.sep)||!fs.statSync(real).isDirectory())
    throw Error('Codex Projektordner liegt ausserhalb des Arbeitsbereichs.');
  return real;
}
export async function runSandboxTask(task,signal,notify,workspace='/data/projects',executor=execute){
  if(!task||!['status','project','diff','chat','ask','tests'].includes(task.kind))
    throw Error('Codex Auftrag ungueltig.');
  if(['project','diff','chat'].includes(task.kind)){
    const real=sandboxProject(task.directory,workspace);
    if(task.kind==='project')return real;
    if(real!==task.directory)throw Error('Codex Projektordner wurde veraendert.');
    if(task.kind==='diff'){
      const git=(...args)=>execFileSync('git',['-c','core.fsmonitor=false',...args],{
        cwd:real,encoding:'utf8',timeout:8000,maxBuffer:500000,stdio:['ignore','pipe','pipe']});
      return git('status','--short')+'\n'+git('diff','--no-ext-diff','--no-textconv','HEAD','--');
    }
    return executor({...task,directory:real},signal,notify);
  }
  return executor(task,signal,notify);
}
if(process.argv[1]&&path.resolve(process.argv[1])===import.meta.filename){
  const controller=new AbortController();
  for(const name of ['SIGTERM','SIGINT','SIGHUP'])process.on(name,()=>controller.abort());
  const emit=value=>process.stdout.write(JSON.stringify(value)+'\n');
  try{
    if(process.getuid?.()===0)throw Error('Codex Worker darf nicht als root laufen.');
    process.umask(0o002);
    let input='';
    process.stdin.setEncoding('utf8');
    for await(const chunk of process.stdin){
      input+=chunk;
      if(input.length>300000)throw Error('Codex Auftrag zu gross.');
    }
    const value=await runSandboxTask(JSON.parse(input),controller.signal,
      (message,usage)=>emit(usage?{type:'usage',usage}:{type:'progress',message}));
    controller.signal.throwIfAborted();
    if(JSON.stringify(value).length>1000000)throw Error('Codex Ausgabe zu gross.');
    emit({type:'result',ok:true,value});
  }catch(error){
    emit({type:'result',ok:false,error:/^(Codex|Bitte in der Codex|Keine verwendbare|Unvollst)/.test(error.message)?error.message:'Codex Worker konnte den Auftrag nicht abschliessen.'});
    process.exitCode=1;
  }
}
