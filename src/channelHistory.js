export const getChannelKey = (channel) => `${channel.name}|${channel.group}|${channel.contentType || 'live'}|${channel.streamId || channel.seriesId || channel.url}`;

export const getFavoriteKeys = (channel) => [...new Set([
  getChannelKey(channel), `${channel.name}|${channel.group}|${channel.url}`,
])];

export const HISTORY_STORAGE_KEY = 'openStreamPlayerRecentChannels';
export const HISTORY_LIMIT = 30;

export function readHistory() {
  try {
    const saved = JSON.parse(localStorage.getItem(HISTORY_STORAGE_KEY) || '[]');
    return Array.isArray(saved) ? saved.filter(item => typeof item === 'string').slice(0, HISTORY_LIMIT) : [];
  } catch {
    return [];
  }
}

// Include the stream URL so identical provider IDs from different sources do not collide.
export const getHistoryKey = (channel) => `${getChannelKey(channel)}|${channel.url}`;
export const recordHistory = (history, channel) => {
  if (!channel?.url || (channel.contentType || 'live') !== 'live') return history;
  const key = getHistoryKey(channel);
  if (history[0] === key) return history;
  return [key, ...history.filter(item => item !== key)].slice(0, HISTORY_LIMIT);
};
