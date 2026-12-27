const { app, BrowserWindow, Menu, ipcMain, screen, shell } = require('electron');
const path = require('path');
const { createHash } = require('crypto');
const fs = require('fs/promises');
const isDev = require('electron-is-dev');
const axios = require('axios');
const { createVodAudio } = require('./vod-audio.cjs');
const vodAudio = createVodAudio(require('ffmpeg-static').replace('app.asar', 'app.asar.unpacked'), (id, seq, text) => {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('subtitle-data', id, seq, text);
});
app.on('before-quit', () => vodAudio.close());

const PLAYLIST_TIMEOUT_MS = 60000;
const EPG_TIMEOUT_MS = 20000;
const JSON_TIMEOUT_MS = 60000;

const playerHeaders = {
  'User-Agent': 'IPTVSmartersPro',
  Accept: 'application/json,text/plain,*/*',
};

const playlistCachePath = () => path.join(app.getPath('userData'), 'playlist-cache.json');

let mainWindow;
let windowsFullscreen = false;
let windowedState = null;
const isPlayerFullscreen = () => process.platform === 'win32'
  ? windowsFullscreen : Boolean(mainWindow?.isFullScreen());
const notifyFullscreen = () => {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('fullscreen-changed', isPlayerFullscreen());
};
const setPlayerFullscreen = (enabled) => {
  if (!mainWindow || mainWindow.isDestroyed()) return false;
  enabled = Boolean(enabled);
  if (process.platform !== 'win32') {
    mainWindow.setFullScreen(enabled);
    return mainWindow.isFullScreen();
  }
  // Avoid Chromium's native Windows fullscreen transitions: Explorer can retain
  // duplicate Alt+Tab thumbnails even when there is only one BrowserWindow.
  // Keep the same frameless HWND and change its bounds without stealing focus.
  if (windowsFullscreen === enabled) return enabled;
  if (enabled) {
    windowedState = { bounds: mainWindow.getNormalBounds(), maximized: mainWindow.isMaximized() };
    const display = screen.getDisplayMatching(mainWindow.getBounds());
    windowsFullscreen = true;
    if (mainWindow.isMaximized()) mainWindow.unmaximize();
    mainWindow.setResizable(false);
    mainWindow.setBounds(display.bounds);
  } else {
    windowsFullscreen = false;
    mainWindow.setResizable(true);
    if (windowedState) {
      mainWindow.setBounds(windowedState.bounds);
      if (windowedState.maximized) mainWindow.maximize();
    }
    windowedState = null;
  }
  notifyFullscreen();
  return windowsFullscreen;
};
const ownsInstance = app.requestSingleInstanceLock();
if (!ownsInstance) app.quit();
app.on('second-instance', () => {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
});

const createWindow = () => {
  if (mainWindow && !mainWindow.isDestroyed()) return;
  if (process.platform !== 'darwin') Menu.setApplicationMenu(null);
  mainWindow = new BrowserWindow({
    frame: process.platform !== 'win32',
    width: 1280,
    height: 800,
    minWidth: 800,
    minHeight: 600,
    icon: path.join(__dirname, '../assets/icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      nodeIntegration: false,
      contextIsolation: true,
      enableRemoteModule: false,
    },
  });

  const startUrl = isDev
    ? 'http://localhost:3000'
    : `file://${path.join(__dirname, '../build/index.html')}`;

  if (process.platform !== 'darwin') mainWindow.setMenu(null);
  mainWindow.loadURL(startUrl);
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  mainWindow.webContents.on('render-process-gone', () => vodAudio.close());
  mainWindow.webContents.on('did-start-navigation', (_event, _url, inPlace, isMainFrame) => {
    if (isMainFrame && !inPlace) vodAudio.close();
  });
  mainWindow.on('enter-full-screen', notifyFullscreen);
  mainWindow.on('leave-full-screen', notifyFullscreen);
  mainWindow.webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown' || input.isAutoRepeat) return;
    if (input.key === 'F11' || (input.key === 'Escape' && isPlayerFullscreen())) {
      event.preventDefault();
      setPlayerFullscreen(input.key === 'F11' && !isPlayerFullscreen());
    }
  });

  mainWindow.on('closed', () => {
    vodAudio.close();
    mainWindow = null;
    windowsFullscreen = false;
    windowedState = null;
  });
};

if (ownsInstance) app.on('ready', createWindow);
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
app.on('activate', () => {
  if (mainWindow === null) createWindow();
});

ipcMain.handle('fetch-m3u', async (event, url) => {
  try {
    const response = await axios.get(url, { timeout: PLAYLIST_TIMEOUT_MS, headers: playerHeaders });
    return response.data;
  } catch (error) {
    console.error('Error fetching M3U:', error);
    throw error;
  }
});

ipcMain.handle('fetch-epg', async (event, url) => {
  try {
    const response = await axios.get(url, { timeout: EPG_TIMEOUT_MS, headers: playerHeaders });
    return response.data;
  } catch (error) {
    console.error('Error fetching EPG:', error);
    throw error;
  }
});

ipcMain.handle('fetch-json', async (event, url, options = {}) => {
  try {
    const response = await axios.get(url, { timeout: options.timeout || JSON_TIMEOUT_MS, headers: playerHeaders });
    return response.data;
  } catch (error) {
    console.error('Error fetching JSON:', error);
    throw error;
  }
});


const epgCachePath = source => path.join(app.getPath('userData'), 'epg-cache', createHash('sha256').update(String(source)).digest('hex') + '.json');
let epgWrites = Promise.resolve();
ipcMain.handle('get-epg-cache', async (event, source) => {
  try { return JSON.parse(await fs.readFile(epgCachePath(source), 'utf8')); }
  catch { return null; }
});
ipcMain.handle('set-epg-cache', (event, source, cache) => {
  epgWrites = epgWrites.catch(() => {}).then(async () => {
    const target = epgCachePath(source);
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target + '.tmp', JSON.stringify(cache), 'utf8');
    await fs.rename(target + '.tmp', target);
    return true;
  }).catch(() => false);
  return epgWrites;
});

ipcMain.handle('get-playlist-cache', async () => {
  try {
    const text = await fs.readFile(playlistCachePath(), 'utf8');
    return JSON.parse(text);
  } catch (error) {
    if (error?.code !== 'ENOENT') console.warn('Unable to read playlist cache:', error);
    return null;
  }
});

ipcMain.handle('set-playlist-cache', async (event, cache) => {
  try {
    await fs.mkdir(path.dirname(playlistCachePath()), { recursive: true });
    await fs.writeFile(playlistCachePath(), JSON.stringify(cache), 'utf8');
    return true;
  } catch (error) {
    console.warn('Unable to write playlist cache:', error);
    return false;
  }
});

ipcMain.handle('open-stream-in-browser', async (event, value) => {
  if (event.sender !== mainWindow?.webContents) return false;
  try {
    const url = new URL(value);
    if (!['http:', 'https:'].includes(url.protocol)) return false;
    await shell.openExternal(url.href);
    return true;
  } catch { return false; }
});

ipcMain.handle('open-subtitles', async (event, request) => {
  if (event.sender !== mainWindow?.webContents) return null;
  const apiKey = request.key?.trim() || process.env.OPENSUBTITLES_API_KEY;
  if (!apiKey) return { error: 'Enter your OpenSubtitles API key to search.' };
  const baseURL = 'https://api.opensubtitles.com/api/v1/';
  const options = { timeout: 15000, maxRedirects: 0, maxContentLength: 4 * 1024 * 1024 };
  const api = axios.create({ ...options, baseURL, headers: {
    'Api-Key': apiKey, 'User-Agent': 'OpenStreamPlayer v' + app.getVersion(),
  } });
  try {
    if (Number.isSafeInteger(request.fileId) && request.fileId > 0) {
      const { data } = await api.post('download', { file_id: request.fileId, sub_format: 'srt' });
      const link = new URL(data.link);
      if (link.protocol !== 'https:' || !/(^|\.)opensubtitles\.(com|org)$/.test(link.hostname)) {
        return { error: 'Unexpected subtitle download host.' };
      }
      // Never forward the API key to the file server.
      const response = await axios.get(link.href, { ...options, responseType: 'text' });
      return { text: response.data };
    }
    const query = String(request.query || '').trim().slice(0, 140);
    if (!query || /:\/\//.test(query)) return { error: 'Enter a title to search.' };
    const params = { query, languages: request.language, type: request.series ? 'episode' : 'movie' };
    if (request.series) {
      params.season_number = Number(request.season) || undefined;
      params.episode_number = Number(request.episode) || undefined;
    }
    const { data } = await api.get('subtitles', { params });
    const results = data.data.flatMap(({ attributes }) => attributes.files.map(file => ({
      id: file.file_id, name: file.file_name || attributes.release,
    })));
    return { results };
  } catch (error) {
    const status = error.response?.status;
    if (status === 401 || status === 403) return { error: 'OpenSubtitles denied access. Check your API key and permissions.' };
    if (status === 406 || status === 429) return { error: 'OpenSubtitles limit reached. Try later or load a file.' };
    return { error: 'OpenSubtitles request failed. Try again or load a file.' };
  }
});

ipcMain.handle('prepare-live-audio', async (event, id, url) => {
  if (event.sender !== mainWindow?.webContents) return null;
  try { return await vodAudio.prepare(id, url, [], true); }
  catch { throw new Error('Unable to prepare live audio.'); }
});
ipcMain.handle('prepare-vod-audio', async (event, id, url, supported) => {
  if (event.sender !== mainWindow?.webContents) return null;
  try { return await vodAudio.prepare(id, url, Array.isArray(supported) ? supported : []); }
  catch { throw new Error('Unable to prepare compatible audio. Please retry playback.'); }
});
ipcMain.handle('stop-vod-audio', (event, id) => {
  if (event.sender === mainWindow?.webContents) return vodAudio.stop(id);
});

ipcMain.handle('set-fullscreen', (event, enabled) => {
  if (event.sender !== mainWindow?.webContents) return false;
  return setPlayerFullscreen(enabled);
});
ipcMain.handle('get-fullscreen', () => isPlayerFullscreen());

ipcMain.handle('window-action', (event, action) => {
  if (event.sender !== mainWindow?.webContents) return;
  if (action === 'minimize') mainWindow.minimize();
  if (action === 'maximize' && !isPlayerFullscreen()) {
    if (mainWindow.isMaximized()) mainWindow.unmaximize();
    else mainWindow.maximize();
  }
  if (action === 'close') mainWindow.close();
});

// Inspect only a small prefix of extensionless streams, then close the probe connection.
let activeProbe;
ipcMain.on('cancel-stream-probe', event => {
  if (event.sender === mainWindow?.webContents) activeProbe?.abort();
});
ipcMain.handle('probe-stream', async (event, url) => {
  if (event.sender !== mainWindow?.webContents || !/^https?:\/\//i.test(url)) return 'native';
  activeProbe?.abort();
  const controller = new AbortController();
  activeProbe = controller;
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const response = await axios.get(url, { responseType: 'stream', signal: controller.signal, headers: playerHeaders });
    const type = response.headers['content-type'] || '';
    let bytes = Buffer.alloc(0);
    for await (const chunk of response.data) {
      bytes = Buffer.concat([bytes, chunk.subarray(0, 512 - bytes.length)]);
      if (bytes.length >= 512) break;
    }
    response.data.destroy();
    const text = bytes.toString('utf8').trimStart();
    if (text.startsWith('#EXTM3U') || /mpegurl/i.test(type)) return 'hls';
    if (text.startsWith('FLV') || /video\/x-flv/i.test(type)) return 'flv';
    if (/mp2t/i.test(type) || (bytes[0] === 0x47 && bytes[188] === 0x47)) return 'mpegts';
    return 'native';
  } catch {
    return 'native';
  } finally {
    clearTimeout(timer);
    if (activeProbe === controller) activeProbe = null;
    controller.abort();
  }
});
