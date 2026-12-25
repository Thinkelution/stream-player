const http = require('node:http');
const { spawn } = require('node:child_process');
const { randomBytes } = require('node:crypto');

const unsupportedAudio = new Set(['ac3', 'eac3', 'dts', 'truehd']);
function parseProbe(text) {
  const time = text.match(/Duration: (\d+):(\d+):(\d+(?:\.\d+)?)/);
  const audio = [...text.matchAll(/Stream #\d+:(\d+)(?:\[[^\]]+\])?(?:\([^)]*\))?: Audio: (\w+)/g)]
    .map(match => ({ index: Number(match[1]), codec: match[2] }));
  return { duration: time ? Number(time[1]) * 3600 + Number(time[2]) * 60 + Number(time[3]) : 0, audio };
}

// A loopback-only, unguessable endpoint; URLs/credentials never reach logs.
// Copy video, convert audio, and stream immediately without downloading the VOD.
function createVodAudio(ffmpegPath) {
  const sessions = new Map();
  const probes = new Map();
  const cache = new Map();
  const pending = new Map();
  const closing = new Map();
  function terminate(child) {
    if (!child || child.exitCode !== null || child.signalCode !== null) return;
    if (closing.has(child)) return;
    const done = new Promise(resolve => child.once('close', () => {
      closing.delete(child);
      resolve();
    }));
    closing.set(child, done);
    child.kill();
  }
  let server;
  let listening;
  const inputArgs = url => ['-nostdin', '-hide_banner', '-rw_timeout', '15000000',
    '-user_agent', 'IPTVSmartersPro', '-protocol_whitelist', 'http,https,tcp,tls,crypto', '-i', url];
  function stop(id) {
    pending.delete(id);
    const probe = probes.get(id);
    if (probe) { terminate(probe); probes.delete(id); }
    const session = sessions.get(id);
    if (session) { terminate(session.child); session.response?.destroy(); sessions.delete(id); }
    return Promise.all([...closing.values()]);
  }
  function probe(id, url, live) {
    if (!live && cache.has(url)) return Promise.resolve(cache.get(url));
    return new Promise(resolve => {
      const args = inputArgs(url);
      if (live) args.unshift('-analyzeduration', '1000000', '-probesize', '2000000');
      const child = spawn(ffmpegPath, [...args, '-t', '0', '-map', '0:a:0?', '-f', 'null', '-'], { windowsHide: true });
      probes.set(id, child);
      let stderr = '';
      const timer = setTimeout(() => child.kill(), 20000);
      child.stderr.on('data', chunk => { if (stderr.length < 65536) stderr += chunk.toString(); });
      child.on('error', () => {});
      child.on('close', () => {
        clearTimeout(timer);
        const cancelled = probes.get(id) !== child;
        if (!cancelled) probes.delete(id);
        const result = parseProbe(stderr);
        if (!live && !cancelled && result.duration > 0 && result.audio.length) {
          if (cache.size >= 100) cache.delete(cache.keys().next().value);
          cache.set(url, result);
        }
        resolve(cancelled ? null : result);
      });
    });
  }
  async function listen() {
    if (listening) return listening;
    server = http.createServer((req, res) => {
      let request;
      try { request = new URL(req.url, 'http://127.0.0.1'); }
      catch { res.writeHead(400); res.end(); return; }
      const session = [...sessions.values()].find(item => request.pathname === item.path);
      if (!session || req.method !== 'GET') { res.writeHead(404); res.end(); return; }
      const start = Number(request.searchParams.get('start') || 0);
      if (!Number.isFinite(start) || start < 0 || (session.live ? start !== 0 : start >= session.duration)) { res.writeHead(400); res.end(); return; }
      terminate(session.child);
      session.response?.destroy();
      const args = inputArgs(session.url);
      // Input seeking avoids reading the entire file when resuming or skipping.
      if (start > 0) args.splice(args.indexOf('-i'), 0, '-ss', String(start));
      args.push('-map', '0:v:0', '-map', session.live ? '0:a:0' : `0:${session.audioIndex}`, '-c:v', 'copy',
        '-c:a', 'aac', '-b:a', '192k', '-ac', '2', '-sn', '-dn');
      if (session.live) args.push('-f', 'mpegts', 'pipe:1');
      else args.push('-movflags', 'frag_keyframe+empty_moov+default_base_moof', '-f', 'mp4', 'pipe:1');
      const child = spawn(ffmpegPath, args, { windowsHide: true });
      session.child = child;
      session.response = res;
      res.writeHead(200, { 'Content-Type': session.live ? 'video/mp2t' : 'video/mp4',
        ...(session.live ? { 'Access-Control-Allow-Origin': '*' } : {}),
        'Cache-Control': 'no-store', 'Accept-Ranges': 'none' });
      child.stderr.resume();
      child.stdout.pipe(res);
      child.on('error', () => res.destroy());
      child.on('close', code => { if (code && !res.destroyed) res.destroy(); });
      res.on('close', () => {
        terminate(child);
        if (session.child === child) { session.child = null; session.response = null; }
      });
    });
    listening = new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', () => resolve(server.address().port));
    });
    return listening;
  }
  return {
    async prepare(id, value, supported = [], live = false) {
      if (!/^[a-zA-Z0-9-]{1,80}$/.test(id)) throw new Error('Invalid playback session');
      const url = new URL(value);
      if (!['http:', 'https:'].includes(url.protocol)) throw new Error('Invalid playback URL');
      stop(id);
      const request = {};
      pending.set(id, request);
      const info = await probe(id, url.href, live);
      if (!info || pending.get(id) !== request) return null;
      const first = info.audio[0];
      if (!first || !unsupportedAudio.has(first.codec) || supported.includes(first.codec)) { pending.delete(id); return null; }
      if (!live && !(info.duration > 0)) throw new Error('Could not read movie duration');
      const port = await listen();
      if (pending.get(id) !== request) return null;
      pending.delete(id);
      const token = randomBytes(24).toString('hex');
      const path = '/' + token + (live ? '/live.ts' : '/video.mp4');
      sessions.set(id, { url: url.href, path, live, duration: info.duration, audioIndex: first.index });
      return { url: `http://127.0.0.1:${port}${path}`, duration: info.duration, codec: first.codec };
    },
    stop,
    close() {
      for (const id of new Set([...pending.keys(), ...probes.keys(), ...sessions.keys()])) stop(id);
      server?.close();
      server?.closeAllConnections?.();
      listening = null;
      server = null;
    },
  };
}
module.exports = { createVodAudio, parseProbe };
