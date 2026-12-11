import React, { act, useRef } from 'react';
import { createRoot } from 'react-dom/client';
import useWatchProgress from './useWatchProgress';
global.IS_REACT_ACT_ENVIRONMENT = true;
let root, container, flush;
const movie = { contentType: 'movie', name: 'Movie', url: 'one.mp4', resumeAt: 50 };
function Harness({ channel = movie, onProgress }) { const ref = useRef(null); flush = useWatchProgress(ref, channel, onProgress, 0); return <video ref={ref} />; }
beforeEach(() => { container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container); });
afterEach(() => { act(() => root.unmount()); container.remove(); });
const ready = video => { Object.defineProperty(video, 'duration', { configurable: true, value: 600 }); Object.defineProperty(video, 'readyState', { configurable: true, value: 4 }); act(() => video.dispatchEvent(new Event('loadedmetadata'))); };
test('restores only once and saves the actual paused/stopped time', () => {
  const onProgress = jest.fn(); act(() => root.render(<Harness onProgress={onProgress} />));
  const video = container.querySelector('video'); ready(video); expect(video.currentTime).toBe(50);
  video.currentTime = 90; act(() => video.dispatchEvent(new Event('canplay'))); expect(video.currentTime).toBe(90);
  act(() => video.dispatchEvent(new Event('pause'))); expect(onProgress).toHaveBeenLastCalledWith(movie, 90, 600, false);
  video.currentTime = 93; act(() => flush()); expect(onProgress).toHaveBeenLastCalledWith(movie, 93, 600, false);
});
test('saves the previous episode on switch without attributing its time to the next', () => {
  const onProgress = jest.fn(); act(() => root.render(<Harness onProgress={onProgress} />));
  const video = container.querySelector('video'); ready(video); video.currentTime = 72;
  const next = { ...movie, url: 'two.mp4', resumeAt: 10 };
  act(() => root.render(<Harness channel={next} onProgress={onProgress} />));
  expect(onProgress).toHaveBeenLastCalledWith(movie, 72, 600, false);
  ready(video); expect(video.currentTime).toBe(10);
});
