const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { execFileSync } = require('node:child_process');
const ffmpeg = require('ffmpeg-static');
const { createVodAudio, parseProbe } = require('../public/vod-audio.cjs');

test('reads duration and audio stream indices including language and stream IDs', () => {
  assert.deepEqual(parseProbe('Duration: 01:02:03.50\nStream #0:1[0x2](eng): Audio: ac3, 48000 Hz\nStream #0:2: Audio: aac\nOutput #0, null\nStream #0:0: Audio: pcm_s16le'),
    { subtitles: [], duration: 3723.5, audio: [{ index: 1, codec: 'ac3', lang: 'eng' }, { index: 2, codec: 'aac', lang: '' }] });
});

test('converts AC3, bypasses supported audio, seeks, and closes its endpoint', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'osp-audio-test-'));
  const media = path.join(dir, 'fixture.mp4');
  execFileSync(ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=160x90:rate=24',
    '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000', '-t', '4',
    '-c:v', 'libx264', '-g', '24', '-c:a', 'ac3', '-movflags', '+faststart', media], { windowsHide: true });
  const source = http.createServer((req, res) => {
    const total = fs.statSync(media).size;
    const start = Number(req.headers.range?.match(/bytes=(\d+)-/)?.[1] || 0);
    res.writeHead(req.headers.range ? 206 : 200, {
      'Content-Type': 'video/mp4', 'Accept-Ranges': 'bytes', 'Content-Length': total - start,
      ...(req.headers.range ? { 'Content-Range': `bytes ${start}-${total - 1}/${total}` } : {}),
    });
    fs.createReadStream(media, { start }).pipe(res);
  });
  await new Promise(resolve => source.listen(0, '127.0.0.1', resolve));
  const service = createVodAudio(ffmpeg);
  try {
    const url = `http://127.0.0.1:${source.address().port}/fixture.mp4`;
    await assert.rejects(service.prepare('invalid', 'file:///private.mp4'));
    assert.equal(await service.prepare('supported', url, ['ac3']), null);
    const info = await service.prepare('convert', url);
    assert.equal(info.codec, 'ac3');
    assert.equal(info.duration, 4);
    for (const offset of [0, 2]) {
      const response = await fetch(info.url + '?start=' + offset);
      assert.equal(response.status, 200);
      const output = path.join(dir, `output-${offset}.mp4`);
      fs.writeFileSync(output, Buffer.from(await response.arrayBuffer()));
      // Decoding to PCM verifies actual audio output, not just the container label.
      const pcm = execFileSync(ffmpeg, ['-v', 'error', '-i', output, '-map', '0:a:0', '-f', 's16le', '-'], { windowsHide: true });
      assert.ok(pcm.length > 48000);
      assert.ok(pcm.some(byte => byte !== 0));
    }
    service.stop('convert');
    assert.equal((await fetch(info.url)).status, 404);
    const live = await service.prepare('live', url, [], true);
    const liveResponse = await fetch(live.url);
    assert.equal(liveResponse.headers.get('content-type'), 'video/mp2t');
    const ts = Buffer.from(await liveResponse.arrayBuffer());
    const decoded = execFileSync(ffmpeg, ['-v', 'error', '-c:a', 'aac', '-i', 'pipe:0',
      '-map', '0:a:0', '-f', 's16le', '-'], { input: ts, windowsHide: true });
    assert.ok(decoded.some(byte => byte !== 0));
    service.stop('live');
    assert.equal((await fetch(live.url)).status, 404);
    // Two supported AAC tracks, one silent, so we can verify selection by decoding.
    execFileSync(ffmpeg, ['-v', 'error', '-y', '-i', path.join(dir, 'output-0.mp4'),
      '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo', '-map', '0:v', '-map', '1:a', '-map', '0:a',
      '-metadata:s:a:0', 'language=fra', '-metadata:s:a:1', 'language=eng', '-t', '3',
      '-c:v', 'copy', '-c:a', 'aac', '-movflags', '+faststart', media], { windowsHide: true });
    for (const isLive of [false, true]) {
      const multi = await service.prepare('multi', url + '?multi', [], isLive);
      assert.deepEqual(multi.tracks.map(t => t.lang), ['fra', 'eng']);
      assert.equal((await fetch(multi.url + '?audio=2')).status, 400);
      for (const track of [0, 1]) {
        const response = await fetch(multi.url + '?audio=' + track);
        const pcm = execFileSync(ffmpeg, ['-v', 'error', '-i', 'pipe:0', '-map', '0:a:0', '-f', 's16le', '-'],
          { input: Buffer.from(await response.arrayBuffer()), windowsHide: true });
        assert.ok(pcm.length > 48000);
        assert.equal(pcm.some(byte => byte !== 0), track === 1);
      }
      await service.stop('multi');
    }
    const cancelled = service.prepare('cancelled', url);
    service.stop('cancelled');
    assert.equal(await cancelled, null);
  } finally {
    service.close();
    source.closeAllConnections();
    await new Promise(resolve => source.close(resolve));
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
