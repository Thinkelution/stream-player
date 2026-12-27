const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electronAPI', {
  onSubtitle: callback => {
    const listener = (_event, id, seq, text) => callback(id, seq, text);
    ipcRenderer.on('subtitle-data', listener);
    return () => ipcRenderer.removeListener('subtitle-data', listener);
  },
  openSubtitles: request => ipcRenderer.invoke('open-subtitles', request),
  platform: process.platform,
  prepareLiveAudio: (id, url) => ipcRenderer.invoke('prepare-live-audio', id, url),
  prepareVodAudio: (id, url, supported) => ipcRenderer.invoke('prepare-vod-audio', id, url, supported),
  stopVodAudio: id => ipcRenderer.invoke('stop-vod-audio', id),
  openStreamInBrowser: url => ipcRenderer.invoke('open-stream-in-browser', url),
  probeStream: (url) => ipcRenderer.invoke('probe-stream', url),
  cancelStreamProbe: () => ipcRenderer.send('cancel-stream-probe'),
  windowAction: (action) => ipcRenderer.invoke('window-action', action),
  setFullscreen: (enabled) => ipcRenderer.invoke('set-fullscreen', enabled),
  getFullscreen: () => ipcRenderer.invoke('get-fullscreen'),
  onFullscreenChange: (callback) => {
    const listener = (_event, enabled) => callback(enabled);
    ipcRenderer.on('fullscreen-changed', listener);
    return () => ipcRenderer.removeListener('fullscreen-changed', listener);
  },
  fetchM3U: (url) => ipcRenderer.invoke('fetch-m3u', url),
  fetchEPG: (url) => ipcRenderer.invoke('fetch-epg', url),
  fetchJSON: (url, options = {}) => ipcRenderer.invoke('fetch-json', url, options),
  getEpgCache: (source) => ipcRenderer.invoke('get-epg-cache', source),
  setEpgCache: (source, cache) => ipcRenderer.invoke('set-epg-cache', source, cache),
  getPlaylistCache: () => ipcRenderer.invoke('get-playlist-cache'),
  setPlaylistCache: (cache) => ipcRenderer.invoke('set-playlist-cache', cache),
});
