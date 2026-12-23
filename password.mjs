import fs from 'node:fs';
import path from 'node:path';
import {createInterface} from 'node:readline/promises';
import {Writable} from 'node:stream';

export function validPassword(value){
  return typeof value==='string' && value.length>=20 && value.length<=256
    && value===value.trim() && !/[\x00-\x1f\x7f-\x9f]/.test(value);
}

export function replacePassword(file,password,confirmation){
  if(!validPassword(password))throw Error('Passwort: 20 bis 256 Zeichen, keine Steuerzeichen oder Leerzeichen am Anfang/Ende.');
  if(password!==confirmation)throw Error('Die Passwoerter stimmen nicht ueberein.');
  const dir=fs.mkdtempSync(path.join(path.dirname(file),'.password-'));
  const temp=path.join(dir,'login-code');
  try{
    fs.writeFileSync(temp,password+'\n',{encoding:'utf8',mode:0o600,flag:'wx'});
    fs.renameSync(temp,file);
  }finally{
    if(fs.existsSync(temp))fs.unlinkSync(temp);
    fs.rmdirSync(dir);
  }
}

if(process.argv[1]&&path.resolve(process.argv[1])===import.meta.filename){
  if(process.getuid?.()!==0||!process.stdin.isTTY||!process.stdout.isTTY){
    console.error('Bitte als root in einem privaten interaktiven Railway-Terminal ausfuehren.');
    process.exitCode=1;
  }else{
    // Readline handles the terminal in raw mode; discard all echoed input.
    const muted=new Writable({write(_chunk,_encoding,done){done()}});
    const rl=createInterface({input:process.stdin,output:muted,terminal:true,historySize:0});
    const abort=new AbortController();
    rl.on('SIGINT',()=>abort.abort());
    rl.on('close',()=>abort.abort());
    try{
      process.stdout.write('Neues Passwort (mindestens 20 Zeichen): ');
      const password=await rl.question('',{signal:abort.signal});
      process.stdout.write('\nPasswort wiederholen: ');
      const confirmation=await rl.question('',{signal:abort.signal});
      replacePassword('/data/private/login-code',password,confirmation);
      console.log('\nPasswort gespeichert. Railway-Service neu starten.');
    }catch(error){
      console.error('\n'+(abort.signal.aborted?'Abgebrochen.':error.message));
      process.exitCode=1;
    }finally{rl.close()}
  }
}
