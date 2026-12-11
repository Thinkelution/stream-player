import { useCallback, useEffect, useRef, useState } from 'react';
import { parseGuideDate, validProgram } from './epgTime';

export function pruneEpg(data, now = new Date()) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return {};
  const result = {};
  for (const [key, programs] of Object.entries(data)) {
    if (!Array.isArray(programs)) continue;
    const valid = programs.filter(program => program && validProgram({ ...program,
      startDate: parseGuideDate(program.start, program.startTimestamp, program.timeZone),
      stopDate: parseGuideDate(program.stop, program.stopTimestamp, program.timeZone),
    }, now));
    if (valid.length) result[key] = valid;
  }
  return result;
}
const readCache = async source => window.electronAPI?.getEpgCache
  ? window.electronAPI.getEpgCache(source)
  : JSON.parse(localStorage.getItem('epgCache:' + source) || 'null');
const writeCache = async (source, data) => {
  const cache = { version: 1, savedAt: Date.now(), data: pruneEpg(data) };
  if (window.electronAPI?.setEpgCache) await window.electronAPI.setEpgCache(source, cache);
  else localStorage.setItem('epgCache:' + source, JSON.stringify(cache));
};
export default function useCachedEpg(source) {
  const [snapshot, setSnapshot] = useState({ source, data: {}, ready: false });
  const latest = useRef(snapshot);
  const dirty = useRef(false);
  useEffect(() => {
    let cancelled = false;
    const initial = { source, data: {}, ready: false };
    latest.current = initial; dirty.current = false; setSnapshot(initial);
    readCache(source).catch(() => null).then(cache => {
      if (cancelled) return;
      const next = { source, data: { ...pruneEpg(cache?.version === 1 ? cache.data : {}), ...latest.current.data }, ready: true };
      latest.current = next; setSnapshot(next);
    });
    const flush = () => {
      if (!dirty.current || latest.current.source !== source) return;
      dirty.current = false;
      writeCache(source, latest.current.data).catch(() => { if (!cancelled) dirty.current = true; });
    };
    const timer = setInterval(flush, 2000);
    window.addEventListener('pagehide', flush);
    window.addEventListener('beforeunload', flush);
    return () => { flush(); cancelled = true; clearInterval(timer); window.removeEventListener('pagehide', flush); window.removeEventListener('beforeunload', flush); };
  }, [source]);
  const setData = useCallback(update => {
    if (latest.current.source !== source) return;
    const data = typeof update === 'function' ? update(latest.current.data) : update;
    const next = { ...latest.current, data };
    latest.current = next; dirty.current = true; setSnapshot(next);
  }, [source]);
  return [snapshot.source === source ? snapshot.data : {}, setData, snapshot.source === source && snapshot.ready];
}
