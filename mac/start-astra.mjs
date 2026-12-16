// Preload in the server process. An existing dashboard must never pass our health check.
import { createServer } from 'node:net';
import { existsSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';

const host = '127.0.0.1', port = 8798;
const url = 'http://' + host + ':' + port;
const state = 'local_app/data/state.local.json';
const {version} = JSON.parse(readFileSync('package.json','utf8'));
try {
  const data = JSON.parse(readFileSync(existsSync(state) ? state : 'local_app/data/state.json', 'utf8'));
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error();
} catch {
  console.error('Astra cannot read the local settings. Check the state JSON file in local_app/data.');
  process.exit(1);
}
if (!existsSync('.env')) console.warn('No local .env found. The dashboard can open but live feeds need credentials.');

await new Promise(resolve => {
  const probe = createServer();
  probe.once('error', error => {
    console.error(error.code === 'EADDRINUSE'
      ? 'Port 8798 is busy. Press Control+C in the Terminal window running V2 or Astra, then double-click Desktop/Astra.command.'
      : 'Cannot open local port 8798. Check your Mac permissions.');
    process.exit(1);
  });
  probe.listen(port, host, () => probe.close(resolve));
});

const deadline = Date.now() + 30000;
async function checkHealth() {
  try {
    const response = await fetch(url + '/api/health', { signal:AbortSignal.timeout(1500), redirect:'error' });
    const data = await response.json();
    if (response.ok && data.ok === true && data.version === version && data.pid === process.pid) {
      console.log('Astra is ready. Keep this window open. Press Control+C here to stop.');
      const opened = spawnSync(process.platform === 'darwin' ? '/usr/bin/open' : 'open', [url], {stdio:'ignore',timeout:5000});
      if (opened.status !== 0) console.warn('Open ' + url + ' in your browser.');
      return;
    }
  } catch {
    // The HTTP server may still be starting.
  }
  if (Date.now() < deadline) setTimeout(checkHealth, 300).unref();
  else console.error('Astra could not verify startup. Press Control+C and check the log before retrying.');
}
setTimeout(checkHealth, 200).unref();
