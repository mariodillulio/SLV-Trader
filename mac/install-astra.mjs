// Stage, verify and publish locally. All renames stay on the same filesystem.
import * as fs from 'node:fs';
import { randomUUID } from 'node:crypto';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { createServer } from 'node:net';

process.umask(0o077);
const root = resolve(process.env.ASTRA_INSTALL_ROOT || homedir());
const source = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const base = join(root,'Documents/Codex');
const project = join(base,'SLV-Trader-Astra');
const legacy = join(base,'SLV-Trader-V2');
const desktop = join(root,'Desktop');
const shortcut = join(desktop,'Astra.command');
const stamp = new Date().toISOString().slice(0,19).replace(/:/g,'-') + '-' + randomUUID().slice(0,8);
const backup = project + '-backup-' + stamp;
const tempShortcut = join(desktop,'.Astra-' + stamp + '.command');
const stat = path => fs.lstatSync(path,{throwIfNoEntry:false});
const same = (a,b) => stat(a)?.isFile() && stat(b)?.isFile() && fs.readFileSync(a).equals(fs.readFileSync(b));
const fail = message => { throw new Error(message); };

function copy(from,to,mode=0o600) {
  if (!stat(from)?.isFile()) fail('A required file is missing or is a link. Check the extracted package and local settings.');
  fs.mkdirSync(dirname(to),{recursive:true});
  fs.copyFileSync(from,to,fs.constants.COPYFILE_EXCL);
  fs.chmodSync(to,mode);
}
function files(root,rel,regularOnly=false) {
  const dir = join(root,rel);
  if (!stat(dir)?.isDirectory()) fail('Expected a local directory at ' + dir);
  return fs.readdirSync(dir,{withFileTypes:true}).flatMap(entry => {
    const path = join(rel,entry.name);
    if (entry.isDirectory()) return files(root,path,regularOnly);
    if (!entry.isFile() && regularOnly) return [];
    if (!entry.isFile()) fail('Astra cannot safely copy a link or special file in ' + dir);
    return [path];
  });
}
function validateProject(manifestPath) {
  try {
    const pkg=JSON.parse(fs.readFileSync(manifestPath,'utf8'));
    if (pkg.name === 'silver-slv-trading-terminal' && /^\d+\.\d+\.\d+$/.test(pkg.version)) return pkg.version;
  } catch {}
  fail('Cannot verify this Astra project. Check the package and installation folder.');
}
function previousInstall() {
  if (!stat(project)) return false;
  if (!['','mac','local_app','local_app/data'].every(p=>stat(join(project,p))?.isDirectory()) ||
      !['package.json','mac/Astra.command','mac/start-astra.mjs','local_app/server.mjs'].every(p=>stat(join(project,p))?.isFile()) ||
      !fs.readFileSync(join(project,'mac/Astra.command'),'utf8').includes('SLV-Trader-Astra')) {
    fail('The Astra installation folder is in use by another project. No files changed.');
  }
  return validateProject(join(project,'package.json'));
}

// V2.2 imported only the state file. Keep any additional V2 journal files
// alongside that installation's own history without merging or overwriting it.
function importLegacy(stage,previousVersion) {
  if (!stat(legacy)) return;
  if (!stat(legacy).isDirectory()) fail('Cannot safely read the V2 installation.');
  if (!previousVersion && stat(join(legacy,'.env'))) copy(join(legacy,'.env'),join(stage,'.env'));
  const sourceData = join(legacy,'local_app/data');
  if (!stat(join(legacy,'local_app'))?.isDirectory() || !stat(sourceData)?.isDirectory()) return;
  const target = join(stage,'local_app/data',previousVersion ? 'legacy-v2' : '');
  if (previousVersion && stat(target)) return;
  for (const path of files(sourceData,'',true)) {
    if (path==='state.json') continue;
    copy(join(sourceData,path),join(target,path));
  }
}

function transferData(stage,previousVersion) {
  if (previousVersion) {
    const paths=['.env','slv-terminal.log',...files(project,'local_app/data')];
    for (const path of paths) {
      if (path!=='local_app/data/state.json' && stat(join(project,path))) copy(join(project,path),join(stage,path));
    }
  }
  if (!previousVersion || previousVersion.startsWith('2.2.')) importLegacy(stage,previousVersion);
  const state = join(stage,'local_app/data/state.local.json');
  if (stat(state)) {
    try {
      const data=JSON.parse(fs.readFileSync(state,'utf8'));
      if (!data || typeof data!=='object' || Array.isArray(data)) throw new Error();
    } catch {
      fail('Saved state could not be read. The installation and settings have been left in place.');
    }
  }
}
function verify(stage,payload) {
  const tests=payload.filter(p=>p.endsWith('.test.mjs'));
  if (!tests.length) fail('The offline checks are missing. Extract the full package.');
  for (const args of [['--check','local_app/server.mjs'],['--test',...tests]]) {
    if (spawnSync(process.execPath,args,{cwd:stage,stdio:'ignore',timeout:60000}).status!==0) {
      fail('The new app failed its offline checks. Your current installation is unchanged.');
    }
  }
}

function install() {
  const version = validateProject(join(source,'package.json'));
  const previousVersion = previousInstall();
  const launcher = 'mac/Astra.command';
  if (stat(shortcut) && !same(shortcut,join(source,launcher)) && !(previousVersion && same(shortcut,join(project,launcher)))) {
    fail('Another file uses Desktop/Astra.command. Move it aside before trying again.');
  }
  const payload = [
    'package.json',launcher,'mac/start-astra.mjs','mac/install-astra.mjs','local_app/data/state.json',
    ...fs.readdirSync(join(source,'local_app')).filter(f=>f.endsWith('.mjs')).map(f=>join('local_app',f)),
    ...files(source,'providers').filter(f=>/\.m?js$/.test(f)),
    ...files(source,'local_app/public').filter(f=>!f.endsWith('/.DS_Store'))
  ];
  fs.mkdirSync(base,{recursive:true});
  fs.mkdirSync(desktop,{recursive:true});
  const stage = fs.mkdtempSync(join(base,'.Astra-install-'));
  let saved=false, published=false, pendingShortcut=false;
  try {
    console.log('Checking SLV Command Center Astra ' + version + '...');
    for (const file of payload) copy(join(source,file),join(stage,file),file===launcher?0o700:0o600);
    verify(stage,payload);
    const unchanged = previousVersion && payload.every(file=>same(join(stage,file),join(project,file)));
    if (!unchanged) transferData(stage,previousVersion);
    copy(join(stage,launcher),tempShortcut,0o700);
    pendingShortcut=true;
    if (!unchanged) {
      if (previousVersion) {
        fs.renameSync(project,backup);
        saved=true;
      }
      fs.renameSync(stage,project);
      published=true;
    }
    // Commit the launcher last. Until this rename, the old shortcut is intact.
    fs.renameSync(tempShortcut,shortcut);
    pendingShortcut=false;
  } catch(error) {
    try {
      if (published) fs.renameSync(project,stage);
      if (saved) fs.renameSync(backup,project);
    } catch {
      fail('Recovery needs attention. Keep all copies in Documents/Codex, including ' + backup);
    }
    throw error;
  } finally {
    if (pendingShortcut) fs.rmSync(tempShortcut,{force:true});
    fs.rmSync(stage,{recursive:true,force:true});
  }
  if (saved) console.log('Previous Astra saved in ' + backup);
  console.log('Astra ' + version + ' is installed. Next time double-click Astra.command on your Desktop.');
}

// Hold the dashboard port while switching files. A running copy may still be writing data.
const lock=createServer(socket=>socket.end());
try {
  await new Promise((resolve,reject)=>lock.once('error',reject).listen(8798,'127.0.0.1',resolve));
  install();
} catch (error) {
  if (error.code==='EADDRINUSE') console.error('Press Control+C in the Terminal running V2 or Astra. Then reopen Install-Astra.command.');
  else if (error.code) console.error('Check access to Documents and Desktop and available storage. System error ' + error.code + '.');
  else console.error(error.message);
  process.exitCode=1;
} finally {
  lock.close();
}
