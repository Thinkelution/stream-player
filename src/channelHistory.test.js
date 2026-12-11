import { recordHistory, readHistory, getHistoryKey, HISTORY_STORAGE_KEY } from './channelHistory';
const channel = n => ({ name: `Channel ${n}`, group: 'News', url: `https://example.test/${n}.m3u8` });
afterEach(() => localStorage.clear());
test('deduplicates and moves watched channels to the front with a bounded history', () => {
  let history = [];
  for (let i = 0; i < 35; i++) history = recordHistory(history, channel(i));
  expect(history).toHaveLength(30);
  history = recordHistory(history, channel(10));
  expect(history[0]).toBe(getHistoryKey(channel(10))); expect(new Set(history).size).toBe(30);
  localStorage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(history)); expect(readHistory()).toEqual(history);
});
test('ignores VOD and tolerates corrupt saved history', () => {
  expect(recordHistory([], { ...channel(1), contentType: 'movie' })).toEqual([]);
  for (const value of ['broken', '{}', 'null']) {
    localStorage.setItem(HISTORY_STORAGE_KEY, value); expect(readHistory()).toEqual([]);
  }
});
