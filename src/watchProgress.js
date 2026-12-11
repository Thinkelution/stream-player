export const WATCH_STORAGE_KEY = 'openStreamPlayerWatchProgress';
export const sourceKeyFor = (config) => JSON.stringify([config?.configMode || 'm3u', config?.configMode === 'xtream' ? (config.xtreamServer || '').replace(/\/+$/, '') : config?.m3uUrl || '', config?.xtreamUser || '']);
export const progressKeyFor = channel => `${channel.contentType}|${channel.contentType === 'series' ? `${channel.seriesId || ''}|${channel.episodeId || channel.url}` : channel.streamId || channel.url}`;
export function readWatchProgress() {
  try {
    const data = JSON.parse(localStorage.getItem(WATCH_STORAGE_KEY) || '[]');
    return Array.isArray(data) ? data.filter(item => item && typeof item.source === 'string' && typeof item.key === 'string' && item.channel?.url && Number.isFinite(item.position) && Number.isFinite(item.duration) && item.duration > 0).slice(0, 100) : [];
  } catch { return []; }
}
export function recordWatchProgress(entries, source, channel, position, duration, ended = false) {
  if (!['movie', 'series'].includes(channel?.contentType) || !channel.url || !Number.isFinite(position) || !Number.isFinite(duration) || duration <= 0 || position < 1) return entries;
  const key = progressKeyFor(channel);
  const { resumeAt, ...savedChannel } = channel;
  const completed = ended || (position / duration >= .95 && duration - position <= 30);
  const entry = { key, source, channel: savedChannel, position: Math.min(position, duration), duration, completed, updatedAt: Date.now() };
  return [entry, ...entries.filter(item => item.key !== key || item.source !== source)].slice(0, 100);
}
