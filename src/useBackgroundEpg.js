import { useEffect, useRef, useState } from 'react';

// Owned by App so discovery continues when the guide is closed or filtered.
export default function useBackgroundEpg({ channels, enabled, sourceKey, priorityChannels = [], loadGuide }) {
  const [pending, setPending] = useState(0);
  const callbacks = useRef({ priorityChannels, loadGuide });
  callbacks.current = { priorityChannels, loadGuide };
  useEffect(() => {
    let cancelled = false;
    const timers = new Map();
    const pause = () => new Promise(resolve => {
      const timer = setTimeout(() => { timers.delete(timer); resolve(); }, 150);
      timers.set(timer, resolve);
    });
    const queue = enabled ? channels.filter(channel => channel.streamId) : [];
    let cursor = 0;
    let previousPriority;
    const prioritize = () => {
      const priority = callbacks.current.priorityChannels;
      if (priority === previousPriority) return;
      previousPriority = priority;
      const rank = new Map(priority.map((channel, index) => [channel.url, index]));
      const rest = queue.slice(cursor).sort((a, b) => (rank.get(a.url) ?? Infinity) - (rank.get(b.url) ?? Infinity));
      queue.splice(cursor, rest.length, ...rest);
    };
    setPending(queue.length);
    const isCurrent = () => !cancelled;
    const worker = async () => {
      while (!cancelled && cursor < queue.length) {
        prioritize();
        const channel = queue[cursor++];
        try {
          await callbacks.current.loadGuide(channel, isCurrent);
        } catch { /* Continue discovering after a provider error. */ }
        if (cancelled) return;
        setPending(count => Math.max(0, count - 1));
        await pause();
      }
    };
    // Keep provider traffic bounded and leave time for playback/UI work.
    for (let i = 0; i < Math.min(3, queue.length); i++) worker();
    return () => {
      cancelled = true;
      timers.forEach((resolve, timer) => { clearTimeout(timer); resolve(); });
      timers.clear();
    };
  }, [channels, enabled, sourceKey]);
  return pending > 0;
}
