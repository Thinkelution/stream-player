import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { sourceKeyFor, progressKeyFor, WATCH_STORAGE_KEY } from './watchProgress';
jest.mock('axios', () => ({ get: jest.fn() }));
jest.mock('./components/VideoPlayer', () => function TestPlayer({ channel, onPlaybackStarted, onWatchProgress }) {
  return <div data-testid="persistent-player" data-resume={channel.resumeAt}><button onClick={() => onWatchProgress(channel, 70, 600, false)}>Save progress</button><button onClick={() => onPlaybackStarted(channel)}>Start test playback</button></div>;
});
jest.mock('./components/EPGGuide', () => () => null);
global.IS_REACT_ACT_ENVIRONMENT = true;
let root, container;
const channel = { name: 'Example News', group: 'News', url: 'https://example.test/live.m3u8', contentType: 'live' };
beforeEach(() => {
  localStorage.clear();
  localStorage.setItem('streamPlayerConfig', JSON.stringify({ configMode: 'm3u', m3uUrl: 'https://example.test/list.m3u' }));
  window.electronAPI = { getPlaylistCache: async () => ({ savedAt: Date.now(), channels: [channel], cacheKey: JSON.stringify({mode:'m3u',m3uUrl:'https://example.test/list.m3u',xtreamServer:'',xtreamUser:'',liveStreamFormat:'auto'}) }) };
  container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container);
});
afterEach(() => { act(() => root.unmount()); container.remove(); delete window.electronAPI; });
const click = text => act(() => [...container.querySelectorAll('button')].find(b => b.textContent.includes(text)).click());
test('starts in browsing, keeps the mounted player on back/movies, and closes the mini player', async () => {
  await act(async () => root.render(<App />));
  expect(container.querySelector('.home-dashboard')).not.toBeNull();
  act(() => container.querySelector('.library-nav [aria-label="Live TV"]').click());
  expect(container.querySelector('.view-library')).not.toBeNull();
  expect(container.querySelector('[data-testid="persistent-player"]')).toBeNull();
  act(() => container.querySelector('.channel-item').click());
  const player = container.querySelector('[data-testid="persistent-player"]');
  expect(container.querySelector('.view-player')).not.toBeNull();
  click('Start test playback'); click('Back to browsing');
  expect(container.querySelector('.mini-player [data-testid="persistent-player"]')).toBe(player);
  click('Movies'); expect(container.querySelector('.mini-player [data-testid="persistent-player"]')).toBe(player);
  act(() => container.querySelector('[aria-label="Expand mini player"]').click());
  expect(container.querySelector('.view-player')).not.toBeNull();
  click('Back to browsing'); act(() => container.querySelector('[aria-label="Close mini player"]').click());
  expect(container.querySelector('[data-testid="persistent-player"]')).toBeNull();
});

test('offers resume or restart and removed active progress stays removed', async () => {
  const movie = { name: 'Test movie', contentType: 'movie', url: 'test.mp4' };
  localStorage.setItem(WATCH_STORAGE_KEY, JSON.stringify([{source:sourceKeyFor({configMode:'m3u',m3uUrl:'https://example.test/list.m3u'}),key:progressKeyFor(movie),channel:movie,position:60,duration:600,completed:false}]));
  await act(async () => root.render(<App />));
  act(() => container.querySelector('.home-watch-card').click());
  expect(container.querySelector('.resume-dialog').textContent).toContain('Start from beginning');
  act(() => [...container.querySelectorAll('.resume-dialog button')].find(b=>b.textContent==='Resume').click());
  expect(container.querySelector('[data-testid="persistent-player"]').dataset.resume).toBe('60');
  click('Back to browsing'); act(() => container.querySelector('.home-watch-card').click());
  act(() => [...container.querySelectorAll('.resume-dialog button')].find(b=>b.textContent==='Start from beginning').click());
  expect(container.querySelector('[data-testid="persistent-player"]').dataset.resume).toBe('0');
  click('Save progress'); click('Back to browsing');
  act(() => container.querySelector('[aria-label="Remove Test movie from watch history"]').click());
  click('Save progress');
  expect(container.querySelector('.home-watch-card')).toBeNull();
  expect(JSON.parse(localStorage.getItem(WATCH_STORAGE_KEY))).toEqual([]);
});
