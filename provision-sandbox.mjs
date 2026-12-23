import fs from 'node:fs';
import {createHash} from 'node:crypto';
import {Sandbox} from 'railway';

const token=process.env.RAILWAY_TOKEN;
if(!token)throw Error('Setze einen Railway Project-Token fuer genau das Ziel-Environment.');
const args=process.argv.slice(2);
const create=args.length===1&&args[0]==='--create';
const resume=args.length===2&&args[0]==='--resume'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(args[1]);
if(!create&&!resume)throw Error('Nutze --create (neue kostenpflichtige VM) oder --resume <Sandbox-ID> (bestehende VM).');
const redact=value=>String(value??'').split(token).join('[TOKEN]').slice(0,4000);

let sandbox,stage='VM verbinden';
try{
  sandbox=resume?await Sandbox.connect(args[1]):await Sandbox.create({
    destroyAfterIdleMinutes:0,
    sleepAfterIdleMinutes:5,
    networkIsolation:'ISOLATED'
  });
  console.log('Sandbox-ID:',sandbox.id);
  console.log('Idle-Loeschung:',sandbox.destroyAfterIdleMinutes,'/ Schlaf nach Minuten:',sandbox.sleepAfterIdleMinutes);
  async function command(text,timeoutSec){
    // HTTP rather than WebSocket: this setup consists of bounded commands,
    // no streaming or interactive input is required.
    const result=await sandbox.execHttp(text,{timeoutSec});
    if(result.exitCode!==0){
      console.error('Exit:',result.exitCode);
      if(result.stdout)console.error(redact(result.stdout));
      if(result.stderr)console.error(redact(result.stderr));
      throw Error(result.timedOut?'Zeitlimit erreicht.':'Remote-Befehl fehlgeschlagen.');
    }
    return result;
  }
  stage='Worker-Dateien uebertragen';
  const files=['codex.mjs','worker.mjs','validation.mjs','sandbox-runner.mjs','github-shared.mjs','github-git.mjs','github-askpass.sh','setup-sandbox.sh'];
  console.log(stage+' ...');
  const bootstrap='/root/codex-worker-bootstrap';
  await command('set -eu; umask 077; install -d -m 700 '+bootstrap,60);
  for(const file of files){
    stage='Worker-Dateien uebertragen: '+file;
    const bytes=fs.readFileSync(new URL(file,import.meta.url));
    const encoded=bytes.toString('base64');
    const sha=createHash('sha256').update(bytes).digest('hex');
    const destination=bootstrap+'/'+file;
    const part=destination+'.part';
    // Send bounded requests rather than one large shell command.
    // Start each file fresh so a failed transfer can safely be resumed.
    await command('set -eu; umask 077; : > '+part,60);
    for(let i=0;i<encoded.length;i+=3072){
      const chunk=encoded.slice(i,i+3072);
      await command("set -eu; umask 077; printf '%s' '"+chunk+"' | base64 -d >> "+part,60);
    }
    await command("set -eu; printf '%s  %s\\n' '"+sha+"' '"+part+"' | sha256sum -c -; mv -f "+part+' '+destination,60);
    console.log('  '+file+' OK ('+bytes.length+' Bytes)');
  }
  stage='Worker installieren';
  console.log(stage+' ...');
  const result=await command('export HOME=/root; export PATH=/root/.local/share/mise/shims:$PATH; sh /root/codex-worker-bootstrap/setup-sandbox.sh',300);
  if(result.stdout)console.log(redact(result.stdout));
  console.log('Worker eingerichtet. VM-Disk bleibt bei inaktivem Schlaf erhalten.');
}catch(error){
  console.error('Einrichtung fehlgeschlagen bei: '+stage);
  console.error(redact(error?.message??error));
  if(sandbox)console.error('Bestehende Sandbox-ID beibehalten: '+sandbox.id);
  process.exitCode=1;
}
