import { browserHlsUrl } from './streamFormat';
import { knownStreamFormat, sniffStreamFormat, chooseLiveFormat } from './streamFormat';
import { TextDecoder, TextEncoder } from 'util';
global.TextDecoder = TextDecoder;
const bytes = text => new TextEncoder().encode(text);
test.each([
  ['https://example.test/live.m3u8?token=abc', 'hls'],
  ['https://example.test/live.TS', 'mpegts'],
  ['https://example.test/stream?output=mpegts', 'mpegts'],
  ['https://example.test/stream?format=m3u8', 'hls'],
  ['https://example.test/movie.mp4', 'native'],
  ['https://example.test/live.flv', 'flv'],
  ['https://example.test/stream/1234', null],
])('detects explicit format %s', (url, format) => expect(knownStreamFormat(url)).toBe(format));
test('sniffs extensionless HLS and transport streams', () => {
  expect(sniffStreamFormat('', bytes('#EXTM3U\n#EXT-X-TARGETDURATION:6'))).toBe('hls');
  expect(sniffStreamFormat('video/mp2t')).toBe('mpegts');
  const ts = new Uint8Array(376); ts[0] = ts[188] = 0x47;
  expect(sniffStreamFormat('application/octet-stream', ts)).toBe('mpegts');
  expect(sniffStreamFormat('', bytes('FLV'))).toBe('flv');
  expect(sniffStreamFormat('video/mp4')).toBe('native');
});

test('automatic Xtream playback uses an advertised format and respects explicit choices', () => {
  expect(chooseLiveFormat('auto', ['m3u8', 'ts'])).toBe('ts');
  expect(chooseLiveFormat('auto', ['m3u8'])).toBe('m3u8');
  expect(chooseLiveFormat('m3u8', ['m3u8', 'ts'])).toBe('m3u8');
  expect(chooseLiveFormat(undefined, undefined)).toBe('m3u8');
});

test('browser handoff converts Xtream live TS to HLS and preserves query parameters', () => {
  expect(browserHlsUrl({streamId:7,url:'https://example.test/live/user/pass/7.ts?token=example'})).toBe('https://example.test/live/user/pass/7.m3u8?token=example');
  expect(browserHlsUrl({url:'https://example.test/live.m3u8'})).toBe('https://example.test/live.m3u8');
  expect(browserHlsUrl({url:'https://example.test/unknown.ts'})).toBeNull();
  expect(browserHlsUrl({streamId:7,contentType:'movie',url:'https://example.test/movie/user/pass/7.mp4'})).toBeNull();
  expect(browserHlsUrl({url:'file:///private.m3u8'})).toBeNull();
});
