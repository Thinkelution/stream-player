import { recordWatchProgress, readWatchProgress, progressKeyFor, sourceKeyFor, WATCH_STORAGE_KEY } from './watchProgress';
const movie = { name: 'Movie', contentType: 'movie', streamId: 1, url: 'https://example.test/movie.mp4' };
afterEach(() => localStorage.clear());
test('saves and restores movie progress, marks finished titles, and keeps accounts separate', () => {
  let entries = recordWatchProgress([], 'source-a', movie, 60, 600);
  entries = recordWatchProgress(entries, 'source-b', movie, 90, 600);
  entries = recordWatchProgress(entries, 'source-a', movie, 595, 600);
  expect(entries).toHaveLength(2); expect(entries[0].completed).toBe(true);
  expect(entries[1].position).toBe(90);
  localStorage.setItem(WATCH_STORAGE_KEY, JSON.stringify(entries)); expect(readWatchProgress()).toEqual(entries);
});
test('episodes have independent keys and live playback is excluded', () => {
  const one = { ...movie, contentType: 'series', seriesId: 3, episodeId: 10 };
  const two = { ...one, episodeId: 11 };
  expect(progressKeyFor(one)).not.toBe(progressKeyFor(two));
  expect(recordWatchProgress([], 'source', { ...movie, contentType: 'live' }, 60, 600)).toEqual([]);
});
test('bounded history and malformed data are safe', () => {
  let entries = [];
  for (let i = 0; i < 110; i++) entries = recordWatchProgress(entries, 'source', { ...movie, streamId: i }, 20, 600);
  expect(entries).toHaveLength(100);
  localStorage.setItem(WATCH_STORAGE_KEY, '{}'); expect(readWatchProgress()).toEqual([]);
  localStorage.setItem(WATCH_STORAGE_KEY, '[null]'); expect(readWatchProgress()).toEqual([]);
});
test('source identity survives stream-format changes', () => {
  expect(sourceKeyFor({ configMode: 'xtream', xtreamServer: 'https://example.test/', xtreamUser: 'one', liveStreamFormat: 'ts' })).toBe(sourceKeyFor({ configMode: 'xtream', xtreamServer: 'https://example.test', xtreamUser: 'one', liveStreamFormat: 'm3u8' }));
});
