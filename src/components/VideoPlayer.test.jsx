import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { Simulate } from 'react-dom/test-utils';
import HLS from 'hls.js';
import mpegts from 'mpegts.js';
import VideoPlayer from './VideoPlayer';

jest.mock('hls.js', () => {
  const instances = [];
  const Mock = jest.fn(function () {
    this.handlers = {};
    this.on = (event, callback) => { this.handlers[event] = callback; };
    this.loadSource = jest.fn(); this.attachMedia = jest.fn(); this.destroy = jest.fn();
    this.startLoad = jest.fn(); this.stopLoad = jest.fn(); this.recoverMediaError = jest.fn();
    instances.push(this);
  });
  Mock.create = Mock.getMockImplementation();
  Mock.instances = instances;
  Mock.isSupported = () => true;
  Mock.Events = { MANIFEST_PARSED: 'manifest', AUDIO_TRACKS_UPDATED: 'audio', AUDIO_TRACK_SWITCHED: 'switched', SUBTITLE_TRACKS_UPDATED: 'subtitles', ERROR: 'error' };
  Mock.ErrorTypes = { NETWORK_ERROR: 'network', MEDIA_ERROR: 'media' };
  return Mock;
});
jest.mock('mpegts.js', () => ({
  isSupported: () => true,
  LoggingControl: {},
  Events: { ERROR: 'error' },
  createPlayer: jest.fn(),
}));
global.IS_REACT_ACT_ENVIRONMENT = true;
let container, root;
const channel = { name: 'News', group: 'News', url: 'https://example.test/live.m3u8' };
const render = props => act(() => root.render(<VideoPlayer channel={channel} {...props} />));
beforeEach(() => {
  HLS.mockImplementation(HLS.create); HLS.mockClear(); HLS.instances.length = 0;
  jest.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
  jest.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
  jest.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {});
  container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container);
});
afterEach(() => { act(() => root.unmount()); container.remove(); jest.restoreAllMocks(); delete window.electronAPI; });
test('metadata refresh keeps playback alive; changing URL tears down the old stream', () => {
  render(); const first = HLS.instances[0];
  render({ channel: { ...channel, logo: 'new.png' } });
  expect(HLS).toHaveBeenCalledTimes(1); expect(first.destroy).not.toHaveBeenCalled();
  render({ channel: { ...channel, url: 'https://example.test/other.m3u8' } });
  expect(first.destroy).toHaveBeenCalledTimes(1); expect(HLS).toHaveBeenCalledTimes(2);
});
test('records history only on actual playback, once per session', () => {
  const onPlaybackStarted = jest.fn(); render({ onPlaybackStarted });
  const video = container.querySelector('video');
  act(() => video.dispatchEvent(new Event('canplay')));
  expect(onPlaybackStarted).not.toHaveBeenCalled();
  act(() => { video.dispatchEvent(new Event('playing')); video.dispatchEvent(new Event('playing')); });
  expect(onPlaybackStarted).toHaveBeenCalledTimes(1); expect(onPlaybackStarted).toHaveBeenCalledWith(channel);
});
test('fatal errors have a recovery limit and retry creates a fresh stream', () => {
  render(); const hls = HLS.instances[0];
  act(() => { for (let i = 0; i < 4; i++) hls.handlers.error(null, { fatal: true, type: 'network' }); });
  expect(hls.startLoad).toHaveBeenCalledTimes(3); expect(hls.stopLoad).toHaveBeenCalledTimes(1);
  expect(container.textContent).toContain('could not recover');
  act(() => [...container.querySelectorAll('button')].find(button => button.textContent === 'Retry playback').click());
  expect(HLS).toHaveBeenCalledTimes(2);
});
test('stop destroys the stream and ignores late playing events', () => {
  const onPlaybackStarted = jest.fn(); render({ onPlaybackStarted }); const hls = HLS.instances[0];
  act(() => container.querySelector('[aria-label="Stop stream"]').click());
  act(() => container.querySelector('video').dispatchEvent(new Event('playing')));
  expect(hls.destroy).toHaveBeenCalledTimes(1); expect(onPlaybackStarted).not.toHaveBeenCalled();
});

test('advancing video suppresses late errors and clears a stale retry overlay', () => {
  render();
  const video = container.querySelector('video');
  Object.defineProperty(video, 'paused', { configurable: true, value: false });
  const fail = () => HLS.instances[0].handlers.error(null, { fatal: true, type: 'other' });
  act(fail);
  expect(container.querySelector('.error-overlay')).toBeTruthy();
  act(() => { video.currentTime = 1; video.dispatchEvent(new Event('timeupdate')); });
  expect(container.querySelector('.error-overlay')).toBeNull();
  act(fail);
  expect(container.querySelector('.error-overlay')).toBeNull();
});

test('live reconnect waits for a sustained stall and does not interrupt a pause', () => {
  jest.useFakeTimers();
  try {
    render();
    const video = container.querySelector('video');
    Object.defineProperty(video, 'paused', { configurable: true, value: false });
    act(() => { video.currentTime = 2; video.dispatchEvent(new Event('timeupdate')); });
    Object.defineProperty(video, 'paused', { configurable: true, value: true });
    act(() => jest.advanceTimersByTime(10000));
    expect(HLS).toHaveBeenCalledTimes(1);
    Object.defineProperty(video, 'paused', { configurable: true, value: false });
    act(() => { video.currentTime = 3; video.dispatchEvent(new Event('timeupdate')); });
    act(() => jest.advanceTimersByTime(9000));
    expect(HLS).toHaveBeenCalledTimes(2);
    expect(HLS.instances[0].destroy).toHaveBeenCalledTimes(1);
  } finally { jest.useRealTimers(); }
});

test('mini-player navigation preserves the media element and stream engine', () => {
  render(); const video = container.querySelector('video');
  render({ mini: true }); expect(container.querySelector('video')).toBe(video);
  render({ mini: false }); expect(HLS).toHaveBeenCalledTimes(1);
});
test('TS uses a transport engine and releases it on source change', async () => {
  const transport = { on: jest.fn(), attachMediaElement: jest.fn(), load: jest.fn(), play: jest.fn().mockResolvedValue(), destroy: jest.fn() };
  mpegts.createPlayer.mockReturnValue(transport);
  await act(async () => { root.render(<VideoPlayer channel={{ ...channel, url: 'https://example.test/live.ts' }} />); });
  expect(HLS).not.toHaveBeenCalled();
  expect(transport.load).toHaveBeenCalledTimes(1);
  render(); expect(transport.destroy).toHaveBeenCalledTimes(1);
});

test('live audio fallback releases the original stream and closes on channel change', async () => {
  const handlers = {};
  const original = { on: (event, fn) => { handlers[event] = fn; }, attachMediaElement: jest.fn(), load: jest.fn(), play: jest.fn(), destroy: jest.fn() };
  const converted = { ...original, destroy: jest.fn() };
  mpegts.createPlayer.mockReturnValueOnce(original).mockReturnValueOnce(converted);
  const url = 'https://example.test/channel.ts';
  const local = 'http://127.0.0.1:1234/token/live.ts';
  window.electronAPI = { prepareLiveAudio: jest.fn(async () => {
    expect(original.destroy).toHaveBeenCalled();
    return { url: local };
  }), stopVodAudio: jest.fn() };
  await act(async () => root.render(<VideoPlayer channel={{ ...channel, contentType: 'live', url }} />));
  expect(window.electronAPI.prepareLiveAudio).not.toHaveBeenCalled();
  await act(async () => handlers.error());
  expect(mpegts.createPlayer).toHaveBeenLastCalledWith({ type: 'mpegts', url: local, isLive: true }, expect.any(Object));
  render();
  expect(converted.destroy).toHaveBeenCalledTimes(1);
  expect(window.electronAPI.stopVodAudio).toHaveBeenCalledWith(window.electronAPI.prepareLiveAudio.mock.calls[0][0]);
});

test('unsupported VOD audio uses local conversion and seeks on the original timeline', async () => {
  window.electronAPI = {
    prepareVodAudio: jest.fn().mockResolvedValue({ url: 'http://127.0.0.1:1234/token/video.mp4', duration: 600 }),
    stopVodAudio: jest.fn(),
  };
  const onWatchProgress = jest.fn();
  await act(async () => root.render(<VideoPlayer channel={{ ...channel, url: 'https://example.test/movie.mp4', contentType: 'movie', resumeAt: 120 }} onWatchProgress={onWatchProgress} />));
  const video = container.querySelector('video');
  expect(video.src).toContain('start=120');
  Object.defineProperty(video, 'duration', { configurable: true, value: Infinity });
  Object.defineProperty(video, 'readyState', { configurable: true, value: 4 });
  act(() => { video.dispatchEvent(new Event('loadedmetadata')); video.dispatchEvent(new Event('canplay')); });
  video.currentTime = 5;
  act(() => video.dispatchEvent(new Event('pause')));
  expect(onWatchProgress).toHaveBeenLastCalledWith(expect.any(Object), 125, 600, false);
  act(() => Simulate.change(container.querySelector('[aria-label="Seek video"]'), { target: { value: '300' } }));
  expect(video.src).toContain('start=300');
  expect(container.querySelector('[aria-label="Seek video"]').max).toBe('600');
  act(() => container.querySelector('[aria-label="Stop stream"]').click());
  expect(window.electronAPI.stopVodAudio).toHaveBeenCalled();
});

test('a late VOD preparation cannot restart a stopped stream', async () => {
  let resolve;
  window.electronAPI = { prepareVodAudio: jest.fn(() => new Promise(done => { resolve = done; })), stopVodAudio: jest.fn() };
  await act(async () => root.render(<VideoPlayer channel={{ ...channel, url: 'https://example.test/movie.mp4', contentType: 'movie' }} />));
  act(() => container.querySelector('[aria-label="Stop stream"]').click());
  await act(async () => resolve({ url: 'http://127.0.0.1:1234/token/video.mp4', duration: 600 }));
  expect(container.querySelector('video').getAttribute('src')).toBeNull();
});

test('VOD timeline expands, supports keyboard changes, and clamps skip controls', () => {
  render({ channel: { ...channel, contentType: 'movie' } });
  const video = container.querySelector('video');
  Object.defineProperty(video, 'duration', { configurable: true, value: 120 });
  act(() => video.dispatchEvent(new Event('loadedmetadata')));
  act(() => container.querySelector('[aria-label="Expand timeline"]').click());
  expect(container.querySelector('[aria-label="Collapse timeline"]').getAttribute('aria-expanded')).toBe('true');
  act(() => Simulate.change(container.querySelector('[aria-label="Seek video"]'), { target: { value: '115' } }));
  expect(video.currentTime).toBe(115);
  act(() => container.querySelector('[aria-label="Forward 10 seconds"]').click());
  expect(video.currentTime).toBe(120);
  act(() => container.querySelector('[aria-label="Rewind 10 seconds"]').click());
  expect(video.currentTime).toBe(110);
});

test('quality and captions appear only when the stream offers useful choices', async () => {
  render(); const hls = HLS.instances[0]; hls.levels = [{ height: 720 }]; hls.subtitleTracks = [];
  await act(async () => hls.handlers.manifest());
  expect(container.querySelector('[aria-label="Bitrate / quality"]')).toBeNull();
  expect(container.querySelector('[aria-label="Closed captions"]')).toBeNull();
  hls.levels = [{ height: 720 }, { height: 1080 }]; hls.subtitleTracks = [{ name: 'English' }];
  await act(async () => hls.handlers.manifest());
  expect(container.querySelector('[aria-label="Bitrate / quality"]').options).toHaveLength(3);
  expect(container.querySelector('[aria-label="Closed captions"]').options).toHaveLength(2);
});
test('an explicit restart resets the engine even for the same URL', () => {
  render({ channel: { ...channel, playbackToken: 1 } });
  render({ channel: { ...channel, playbackToken: 2, resumeAt: 0 } });
  expect(HLS).toHaveBeenCalledTimes(2);
});

test('browser handoff releases playback before opening the HLS URL', async () => {
  window.electronAPI = { openStreamInBrowser: jest.fn(async () => { expect(HLS.instances[0].destroy).toHaveBeenCalled(); return true; }) };
  render();
  await act(async () => container.querySelector('[aria-label="Open in browser"]').click());
  expect(window.electronAPI.openStreamInBrowser).toHaveBeenCalledWith(channel.url);
  delete window.electronAPI;
});
test('failed browser handoff shows a recoverable error without exposing the URL', async () => {
  window.electronAPI = { openStreamInBrowser: jest.fn().mockResolvedValue(false) };
  render();
  await act(async () => container.querySelector('[aria-label="Open in browser"]').click());
  expect(container.textContent).toContain('Could not open the system browser');
  expect(container.textContent).not.toContain(channel.url);
  delete window.electronAPI;
});

test('live HLS audio menu follows current renditions and resets on channel change', () => {
  render();
  const hls = HLS.instances[0];
  const menu = () => container.querySelector('[aria-label="Audio track"]');
  hls.audioTracks = [{ lang: 'fr' }];
  act(() => hls.handlers.manifest());
  expect(menu()).toBeNull();
  hls.audioTracks = [...hls.audioTracks, { lang: 'en' }];
  act(() => hls.handlers.audio());
  expect(menu().textContent).toContain('English');
  act(() => Simulate.change(menu(), { target: { value: '1' } }));
  expect(hls.audioTrack).toBe(1);
  render({ channel: { ...channel, url: 'https://example.test/next.m3u8' } });
  act(() => hls.handlers.switched());
  expect(menu()).toBeNull();
});

test('series preserves its clock on audio and subtitle changes and ignores stale subtitle data', async () => {
  let callback;
  const unsubscribe = jest.fn();
  window.electronAPI = {
    prepareVodAudio: jest.fn().mockResolvedValue({ url: 'http://127.0.0.1:1234/video.mp4', duration: 900,
      tracks: [{ lang: 'fra' }, { lang: 'eng' }], subtitles: [{ lang: 'eng' }] }),
    onSubtitle: fn => { callback = fn; return unsubscribe; },
  };
  await act(async () => root.render(<VideoPlayer channel={{ ...channel, url: 'https://example.test/show.mp4', contentType: 'series', resumeAt: 110 }}/>));
  const video = container.querySelector('video');
  video.currentTime = 5;
  const choose = (label, value) => act(() => Simulate.change(container.querySelector('[aria-label="' + label + '"]'), { target: { value } }));
  choose('Audio track', '1');
  expect(video.src).toContain('start=115&audio=1');
  video.currentTime = 2;
  choose('Closed captions', '0');
  expect(video.src).toContain('start=117&audio=1&sub=0&seq=3');
  const id = window.electronAPI.prepareVodAudio.mock.calls[0][0];
  act(() => {
    callback(id, 2, '00:00.000 --> 00:04.500\nold\n\n');
    callback(id, 3, '00:00.000 --> 00:04.500\nnew');
    callback(id, 3, ' caption\n\n');
  });
  expect(container.querySelector('.subtitle-text').textContent).toBe('new caption');
  choose('Closed captions', '-1');
  expect(container.querySelector('.subtitle-text')).toBeNull();
  render();
  expect(unsubscribe).toHaveBeenCalled();
});

test('OpenSubtitles searches by episode without sending the provider URL and loads the selected file', async () => {
  const openSubtitles = jest.fn().mockResolvedValueOnce({ results: [{ name: 'English.srt', id: 42 }] })
    .mockResolvedValueOnce({ text: '1\n00:00:00,000 --> 00:01:00,000\n<i>English</i>\n' });
  window.electronAPI = { openSubtitles };
  await act(async () => root.render(<VideoPlayer channel={{ name: 'EN| Marianne', season: 1, episodeNumber: 2,
    url: 'https://example.test/private/show.mp4', contentType: 'series' }} />));
  act(() => container.querySelector('[aria-label="Add subtitles"]').click());
  expect(openSubtitles).not.toHaveBeenCalled();
  await act(async () => Simulate.submit(container.querySelector('.subtitle-panel form')));
  expect(openSubtitles).toHaveBeenCalledWith({ key: '', query: 'Marianne', language: 'en', series: true, season: 1, episode: 2 });
  await act(async () => container.querySelector('.subtitle-panel .btn-secondary').click());
  expect(openSubtitles).toHaveBeenLastCalledWith({ key: '', fileId: 42 });
  expect(container.querySelector('.subtitle-text').textContent).toBe('English');
  expect(container.querySelector('.subtitle-panel')).toBeNull();
});
