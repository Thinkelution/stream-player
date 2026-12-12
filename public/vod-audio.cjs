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
  let server;
  let listening;
  const inputArgs = url => ['-nostdin', '-hide_banner', '-rw_timeout', '15000000',
    '-user_agent', 'IPTVSmartersPro', '-protocol_whitelist', 'http,https,tcp,tls,crypto', '-i', url];
  function stop(id) {
    pending.delete(id);
    const probe = probes.get(id);
    if (probe) { probe.kill(); probes.delete(id); }
    const session = sessions.get(id);
    if (session) { session.child?.kill(); session.response?.destroy(); sessions.delete(id); }
  }
  function probe(id, url) {
    if (cache.has(url)) return Promise.resolve(cache.get(url));
    return new Promise(resolve => {
      const child = spawn(ffmpegPath, [...inputArgs(url), '-t', '0', '-map', '0:a:0?', '-f', 'null', '-'], { windowsHide: true });
      probes.set(id, child);
      let stderr = '';
      const timer = setTimeout(() => child.kill(), 20000);
      child.stderr.on('data', chunk => { if (stderr.length < 65536) stderr += chunk.toString(); });
      child.on('error', () => {});
      child.on('close', () => {
        clearTimeout(timer);
        const cancelled = probes.get(id) !== child;
        probes.delete(id);
        const result = parseProbe(stderr);
        if (!cancelled && result.duration > 0 && result.audio.length) {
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
      const request = new URL(req.url, 'http://127.0.0.1');
      const session = [...sessions.values()].find(item => request.pathname === '/' + item.token + '/video.mp4');
      if (!session || req.method !== 'GET') { res.writeHead(404); res.end(); return; }
      const start = Number(request.searchParams.get('start') || 0);
      if (!Number.isFinite(start) || start < 0 || start >= session.duration) { res.writeHead(400); res.end(); return; }
      session.child?.kill();
      session.response?.destroy();
      const args = inputArgs(session.url);
      // Input seeking avoids reading the entire file when resuming or skipping.
      if (start > 0) args.splice(args.indexOf('-i'), 0, '-ss', String(start));
      args.push('-map', '0:v:0', '-map', `0:${session.audioIndex}`, '-c:v', 'copy',
        '-c:a', 'aac', '-b:a', '192k', '-ac', '2', '-sn', '-dn',
        '-movflags', 'frag_keyframe+empty_moov+default_base_moof', '-f', 'mp4', 'pipe:1');
      const child = spawn(ffmpegPath, args, { windowsHide: true });
      session.child = child;
      session.response = res;
      res.writeHead(200, { 'Content-Type': 'video/mp4', 'Cache-Control': 'no-store', 'Accept-Ranges': 'none' });
      child.stderr.resume();
      child.stdout.pipe(res);
      child.on('error', () => res.destroy());
      child.on('close', code => { if (code && !res.destroyed) res.destroy(); });
      res.on('close', () => {
        child.kill();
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
    async prepare(id, value, supported = []) {
      if (!/^[a-zA-Z0-9-]{1,80}$/.test(id)) throw new Error('Invalid playback session');
      const url = new URL(value);
      if (!['http:', 'https:'].includes(url.protocol)) throw new Error('Invalid playback URL');
      stop(id);
      const request = {};
      pending.set(id, request);
      const info = await probe(id, url.href);
      if (!info || pending.get(id) !== request) return null;
      const first = info.audio[0];
      if (!first || !unsupportedAudio.has(first.codec) || supported.includes(first.codec)) { pending.delete(id); return null; }
      if (!(info.duration > 0)) throw new Error('Could not read movie duration');
      const port = await listen();
      if (pending.get(id) !== request) return null;
      pending.delete(id);
      const token = randomBytes(24).toString('hex');
      sessions.set(id, { url: url.href, token, duration: info.duration, audioIndex: first.index });
      return { url: `http://127.0.0.1:${port}/${token}/video.mp4`, duration: info.duration, codec: first.codec };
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
