import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
export function executable() {
  if (process.env.CODEX_BIN) return [process.env.CODEX_BIN];
  if (process.platform !== 'win32') return ['codex'];
  for (const dir of (process.env.PATH || '').split(';').filter(path.isAbsolute)) {
    const exe = path.join(dir, 'codex.exe');
    if (fs.existsSync(exe)) return [exe];
    const js = path.join(dir, 'node_modules/@openai/codex/bin/codex.js');
    if (fs.existsSync(js)) return [process.execPath, js];
  }
  const extensions = path.join(os.homedir(), '.vscode/extensions');
  const arch = process.arch === 'arm64' ? 'windows-aarch64' : 'windows-x86_64';
  if (fs.existsSync(extensions)) {
    const names = fs.readdirSync(extensions).filter(n => /^openai\.chatgpt-\d/.test(n));
    for (const name of names.sort((a,b) => b.localeCompare(a, 'en', {numeric:true}))) {
      const exe = path.join(extensions, name, 'bin', arch, 'codex.exe');
      if (fs.existsSync(exe)) return [exe];
    }
  }
  return ['codex.exe'];
}

