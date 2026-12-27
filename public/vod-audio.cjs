const http = require('node:http');
const { spawn } = require('node:child_process');
const { randomBytes } = require('node:crypto');

const unsupportedAudio = new Set(['ac3', 'eac3', 'dts', 'truehd']);
function parseProbe(text) {
  const time = text.match(/Duration: (\d+):(\d+):(\d+(?:\.\d+)?)/);
  // Exclude FFmpeg's output listing, which repeats stream #0 with new indices.
  const input = text.split(/^Output #/m, 1)[0];
  const matches = input.matchAll(/Stream #0:(\d+)(?:\[[^\]]+\])?(?:\(([^)]*)\))?: Audio: (\w+)/g);
  const audio = Array.from(matches, ([, id, lang, codec]) => ({
    index: Number(id), codec, lang: lang || '',
  }));
  const subtitles = Array.from(input.matchAll(/Stream #0:(\d+)(?:\[[^\]]+\])?(?:\(([^)]*)\))?: Subtitle: (\w+)/g),
    ([, id, lang, codec]) => ({ index: Number(id), lang: lang || '', codec }))
    .filter(track => ['mov_text', 'subrip', 'ass', 'ssa', 'webvtt', 'text'].includes(track.codec));
  return { subtitles, duration: time ? Number(time[1]) * 3600 + Number(time[2]) * 60 + Number(time[3]) : 0, audio };
}

// A loopback-only, unguessable endpoint; URLs/credentials never reach logs.
// Copy video, convert audio, and stream immediately without downloading the VOD.
function createVodAudio(ffmpegPath, onSubtitle) {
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
    server = http.createServer(async (req, res) => {
      let request;
      try { request = new URL(req.url, 'http://127.0.0.1'); }
      catch { res.writeHead(400); res.end(); return; }
      const session = [...sessions.values()].find(item => request.pathname === item.path);
      if (!session || req.method !== 'GET') { res.writeHead(404); res.end(); return; }
      const start = Number(request.searchParams.get('start') || 0);
      if (!Number.isFinite(start) || start < 0 || (session.live ? start !== 0 : start >= session.duration)) { res.writeHead(400); res.end(); return; }
      const track = Number(request.searchParams.get('audio') || 0);
      if (!Number.isInteger(track) || !session.audio[track]) { res.writeHead(400); res.end(); return; }
      const subtitle = Number(request.searchParams.get('sub') ?? -1);
      if (subtitle !== -1 && (session.live || !session.subtitles[subtitle])) { res.writeHead(400); res.end(); return; }
      const previous = session.child;
      terminate(previous);
      session.response?.destroy();
      session.response = res;
      if (closing.has(previous)) await closing.get(previous);
      if (session.response !== res || res.destroyed || sessions.get(session.id) !== session) return;
      const args = inputArgs(session.url);
      // Input seeking avoids reading the entire file when resuming or skipping.
      if (start > 0) args.splice(args.indexOf('-i'), 0, '-ss', String(start));
      args.push('-map', '0:v:0', '-map', '0:a:' + track, '-c:v', 'copy',
        '-c:a', 'aac', '-b:a', '192k', '-ac', '2', '-sn', '-dn');
      if (session.live) args.push('-f', 'mpegts', 'pipe:1');
      else args.push('-movflags', 'frag_keyframe+empty_moov+default_base_moof', '-f', 'mp4', 'pipe:1');
      // Send only the selected text stream over stderr, separate from MP4 stdout.
      // Using the same input keeps single-connection subscriptions working.
      if (subtitle >= 0) {
        args.unshift('-loglevel', 'quiet');
        args.push('-map', '0:' + session.subtitles[subtitle].index, '-c:s', 'webvtt', '-flush_packets', '1', '-f', 'webvtt', 'pipe:2');
      }
      const child = spawn(ffmpegPath, args, { windowsHide: true });
      session.child = child;
      res.writeHead(200, { 'Content-Type': session.live ? 'video/mp2t' : 'video/mp4',
        ...(session.live ? { 'Access-Control-Allow-Origin': '*' } : {}),
        'Cache-Control': 'no-store', 'Accept-Ranges': 'none' });
      if (subtitle >= 0) {
        const seq = Number(request.searchParams.get('seq'));
        child.stderr.setEncoding('utf8');
        child.stderr.on('data', text => {
          if (session.child === child) onSubtitle?.(session.id, seq, text);
        });
      } else child.stderr.resume();
      child.stdout.pipe(res);
      child.on('error', () => res.destroy());
      child.on('close', code => { if (code && !res.destroyed) res.destroy(); });
      res.on('close', () => {
        terminate(child);
        if (session.child === child) session.child = null;
        if (session.response === res) session.response = null;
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
      const needsConversion = first && unsupportedAudio.has(first.codec) && !supported.includes(first.codec);
      const hasSelection = info.audio.length > 1 || (!live && info.subtitles.length > 0);
      if (!first || (!needsConversion && (!hasSelection || (!live && !info.duration)))) {
        pending.delete(id);
        return null;
      }
      if (!live && !(info.duration > 0)) throw new Error('Could not read movie duration');
      const port = await listen();
      if (pending.get(id) !== request) return null;
      pending.delete(id);
      const token = randomBytes(24).toString('hex');
      const path = '/' + token + (live ? '/live.ts' : '/video.mp4');
      sessions.set(id, { id, url: url.href, path, live, ...info });
      return { url: `http://127.0.0.1:${port}${path}`, duration: info.duration, codec: first.codec, tracks: info.audio, subtitles: info.subtitles };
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
