const { app, BrowserWindow, Menu, ipcMain, screen, shell } = require('electron');
const path = require('path');
const { createHash } = require('crypto');
const fs = require('fs/promises');
const isDev = require('electron-is-dev');
const axios = require('axios');
const { createVodAudio } = require('./vod-audio.cjs');
const vodAudio = createVodAudio(require('ffmpeg-static').replace('app.asar', 'app.asar.unpacked'));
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
