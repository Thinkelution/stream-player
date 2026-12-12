import { useCallback, useEffect, useRef } from 'react';
import { mediaPosition, mediaDuration, seekMedia } from './mediaClock';

export default function useWatchProgress(videoRef, channel, onProgress, reloadNonce, clockRef) {
  const lastPosition = useRef(null);
  const flush = useRef(() => {});
  const callback = useRef(onProgress);
  const latestChannel = useRef(channel);
  callback.current = onProgress;
  latestChannel.current = channel;
  const url = channel?.url;
  const type = channel?.contentType;
  const token = channel?.playbackToken;
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !['movie', 'series'].includes(type)) return undefined;
    const item = latestChannel.current;
    const resumeAt = lastPosition.current?.url === url && lastPosition.current?.token === token ? lastPosition.current.position : item.resumeAt;
    let resumed = false;
    let lastSave = 0;
    const restore = () => {
      const duration = mediaDuration(video, clockRef?.current);
      if (resumed || duration <= 0) return;
      const position = Number(resumeAt) || 0;
      if (position > 0 && position < duration - 1 && Math.abs(mediaPosition(video, clockRef?.current) - position) > 1) {
        try { seekMedia(video, clockRef?.current, position); } catch { return; }
      }
      resumed = true;
    };
    const save = () => {
      if (!resumed || video.readyState < 1 || clockRef?.current?.loading) return;
      const position = mediaPosition(video, clockRef?.current);
      const duration = mediaDuration(video, clockRef?.current);
      const finished = video.ended || (position / duration >= .95 && duration - position <= 30);
      if (duration > 0) lastPosition.current = { url, token, position: finished ? 0 : position };
      callback.current?.(item, position, duration, video.ended);
      lastSave = Date.now();
    };
    flush.current = save;
    const tick = () => { if (Date.now() - lastSave >= 5000) save(); };
    const visibility = () => { if (document.visibilityState === 'hidden') save(); };
    video.addEventListener('loadedmetadata', restore);
    video.addEventListener('canplay', restore);
    video.addEventListener('timeupdate', tick);
    video.addEventListener('pause', save);
    video.addEventListener('seeked', save);
    video.addEventListener('ended', save);
    window.addEventListener('pagehide', save);
    window.addEventListener('beforeunload', save);
    document.addEventListener('visibilitychange', visibility);
    return () => {
      save();
      flush.current = () => {};
      video.removeEventListener('loadedmetadata', restore);
      video.removeEventListener('canplay', restore);
      video.removeEventListener('timeupdate', tick);
      video.removeEventListener('pause', save);
      video.removeEventListener('seeked', save);
      video.removeEventListener('ended', save);
      window.removeEventListener('pagehide', save);
      window.removeEventListener('beforeunload', save);
      document.removeEventListener('visibilitychange', visibility);
    };
  }, [videoRef, url, type, token, reloadNonce, clockRef]);
  return useCallback(() => flush.current(), []);
}
