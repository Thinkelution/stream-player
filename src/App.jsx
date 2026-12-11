import useCachedEpg from './useCachedEpg';
import useBackgroundEpg from './useBackgroundEpg';
import { parseGuideDate, formatGuideTime, validProgram } from './epgTime';
import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import axios from 'axios';
import './App.css';
import ChannelList from './components/ChannelList';
import VideoPlayer from './components/VideoPlayer';
import EPGGuide from './components/EPGGuide';
import Settings from './components/Settings';
import VodBrowser from './components/VodBrowser';
import Icon from './components/Icon';
import HomeDashboard from './components/HomeDashboard';
import ResumeDialog from './components/ResumeDialog';
import EPGBrowser from './components/EPGBrowser';
import { readWatchProgress, recordWatchProgress, sourceKeyFor, progressKeyFor, WATCH_STORAGE_KEY } from './watchProgress';
import { chooseLiveFormat } from './streamFormat';
import { getChannelKey, getFavoriteKeys, getHistoryKey, readHistory, recordHistory, HISTORY_STORAGE_KEY } from './channelHistory';

const FAVORITES_STORAGE_KEY = 'openStreamPlayerFavorites';
const DEFAULT_EPG_URL = '';
const DEFAULT_CONFIG = {
  configMode: 'm3u',
  m3uUrl: '',
  epgUrl: DEFAULT_EPG_URL,
  fontSize: 'compact',
};
const PLAYLIST_TIMEOUT_MS = 60000;
const EPG_TIMEOUT_MS = 20000;
const JSON_TIMEOUT_MS = 60000;
const PLAYLIST_CACHE_MAX_AGE_MS = 2 * 24 * 60 * 60 * 1000;
const PLAYLIST_CACHE_STORAGE_KEY = 'openStreamPlayerPlaylistCache';
const PLAYER_HEADERS = {
  'User-Agent': 'IPTVSmartersPro',
  Accept: 'application/json,text/plain,*/*',
};

const normalizeGuideKey = (value) => String(value || '')
  .toLowerCase()
  .replace(/&amp;/g, '&')
  .replace(/\b(?:fhd|uhd|hd|sd|hevc|4k|8k)\b/g, '')
  .replace(/^[a-z]{2,4}\s*[-|]\s*/i, '')
  .replace(/[^a-z0-9]+/g, '')
  .trim();

const uniqueValues = (values) => [...new Set(values.filter(Boolean))];

const getGuideKeys = (channel) => {
  if (!channel) return [];

  const rawKeys = uniqueValues([
    channel.epgId,
    channel.name,
    ...(channel.epgAliases || []),
  ]);
  const normalizedKeys = rawKeys.map(normalizeGuideKey);

  return uniqueValues([...rawKeys, ...normalizedKeys]);
};


const getCurrentProgramsForChannel = (channel, epgData, limit = 4, nowDate = new Date()) => {
  if (!channel) return [];

  const programs = getGuideKeys(channel)
    .map((key) => epgData[key])
    .find((items) => Array.isArray(items) && items.length) || [];
  if (!programs.length) return [];

  const now = nowDate instanceof Date ? nowDate : new Date(nowDate);

  return programs
    .map((prog) => ({
      ...prog,
      startDate: parseGuideDate(prog.start, prog.startTimestamp, prog.timeZone),
      stopDate: parseGuideDate(prog.stop, prog.stopTimestamp, prog.timeZone),
    }))
    .filter((prog) => validProgram(prog, now))
    .sort((a, b) => a.startDate - b.startDate)
    .slice(0, limit)
    .map((prog) => {
      const isCurrent = prog.startDate <= now && prog.stopDate >= now;
      return {
        ...prog,
        label: isCurrent ? 'Now' : formatGuideTime(prog.startDate),
        progress: isCurrent
          ? Math.min(100, Math.max(0, ((now - prog.startDate) / (prog.stopDate - prog.startDate || 1)) * 100))
          : 0,
        timeRange: `${formatGuideTime(prog.startDate)}–${formatGuideTime(prog.stopDate)}`,
      };
    });
};

const initialLoadingProgress = {
  message: 'Preparing playlist request',
  detail: 'Checking your saved source and starting the connection.',
  elapsedSeconds: 0,
  startedAt: null,
};

function App() {
  const [desktopFullscreen, setDesktopFullscreen] = useState(false);
  useEffect(() => {
    const unsubscribe = window.electronAPI?.onFullscreenChange?.(setDesktopFullscreen);
    window.electronAPI?.getFullscreen?.().then(setDesktopFullscreen);
    return unsubscribe;
  }, []);
  const [view, setView] = useState('home');
  const [browseView, setBrowseView] = useState('home');
  const [seriesDetail, setSeriesDetail] = useState(null);
  const selectionRequest = useRef(0);
  const [channels, setChannels] = useState([]);
  const liveChannels = useMemo(() => channels.filter(channel => (channel.contentType || 'live') === 'live'), [channels]);
  const [activeChannels, setActiveChannels] = useState([]);
  const [activeChannelListLabel, setActiveChannelListLabel] = useState('Channels');
  const [selectedChannel, setSelectedChannel] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadingProgress, setLoadingProgress] = useState(initialLoadingProgress);
  const [epgLoading, setEpgLoading] = useState(false);
  const [guideNow, setGuideNow] = useState(() => new Date());
  const [error, setError] = useState(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [config, setConfig] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem('streamPlayerConfig') || 'null') || DEFAULT_CONFIG;
    } catch (err) {
      return DEFAULT_CONFIG;
    }
  });
  const [favorites, setFavorites] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem(FAVORITES_STORAGE_KEY) || '[]');
    } catch (err) {
      return [];
    }
  });


  const [recentKeys, setRecentKeys] = useState(readHistory);
  useEffect(() => {
    try { localStorage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(recentKeys)); } catch { /* History is optional when storage is full. */ }
  }, [recentKeys]);
  const liveChannelsByHistoryKey = useMemo(() => new Map(liveChannels.map(channel => [getHistoryKey(channel), channel])), [liveChannels]);
  const recentChannels = useMemo(() => recentKeys.map(key => liveChannelsByHistoryKey.get(key)).filter(Boolean), [liveChannelsByHistoryKey, recentKeys]);
  const handlePlaybackStarted = useCallback((channel) => {
    setRecentKeys(current => recordHistory(current, channel));
  }, []);

  const sourceKey = sourceKeyFor(config);
  const [epgData, setEpgData, epgCacheReady] = useCachedEpg(sourceKey);
  const priorityEpgChannels = useMemo(() => {
    const favoriteSet = new Set(favorites);
    const ordered = [...liveChannels.filter(channel => getFavoriteKeys(channel).some(key => favoriteSet.has(key))), ...recentChannels];
    return [...new Map(ordered.map(channel => [channel.url, channel])).values()];
  }, [liveChannels, favorites, recentChannels]);
  const [watchProgress, setWatchProgress] = useState(readWatchProgress);
  const watchProgressRef = useRef(watchProgress);
  const [resumeRequest, setResumeRequest] = useState(null);
  const suppressedProgress = useRef(new Set());
  const resetProgressTokens = useRef(new Map());
  const persistProgress = useCallback(next => {
    watchProgressRef.current = next;
    try { localStorage.setItem(WATCH_STORAGE_KEY, JSON.stringify(next)); } catch { /* Keep the in-memory history. */ }
    setWatchProgress(next);
  }, []);
  const removeProgress = entry => {
    suppressedProgress.current.add(`${entry.source}|${entry.key}`);
    persistProgress(watchProgressRef.current.filter(item => item.source !== entry.source || item.key !== entry.key));
  };
  const removeLiveHistory = channel => setRecentKeys(current => current.filter(key => key !== getHistoryKey(channel)));
  const currentProgress = useMemo(() => watchProgress.filter(entry => entry.source === sourceKey), [watchProgress, sourceKey]);
  const handleWatchProgress = useCallback((channel, position, duration, ended) => {
    const historyKey = `${channel.watchSource || sourceKey}|${progressKeyFor(channel)}`;
    if (suppressedProgress.current.has(historyKey)) return;
    if (resetProgressTokens.current.has(historyKey) && resetProgressTokens.current.get(historyKey) !== channel.playbackToken) return;
    const next = recordWatchProgress(watchProgressRef.current, channel.watchSource || sourceKey, channel, position, duration, ended);
    if (next === watchProgressRef.current) return;
    watchProgressRef.current = next;
    // Persist synchronously so pause/close/pagehide retain the last position.
    try { localStorage.setItem(WATCH_STORAGE_KEY, JSON.stringify(next)); } catch { /* Keep in-memory progress when storage is unavailable. */ }
    setWatchProgress(next);
  }, [sourceKey]);
  const withResume = channel => {
    const saved = watchProgressRef.current.find(entry => entry.source === sourceKey && entry.key === progressKeyFor(channel));
    return { ...channel, watchSource: sourceKey, resumeAt: saved && !saved.completed ? saved.position : 0 };
  };
  const resumeFromHome = entry => {
    const saved = entry.channel;
    const current = channels.find(item => item.contentType === saved.contentType && (saved.contentType === 'series' && saved.seriesId ? item.seriesId === saved.seriesId : saved.streamId ? item.streamId === saved.streamId : item.url === saved.url));
    let channel = { ...saved, ...current };
    if (saved.contentType === 'series') {
      channel = { ...channel, episodeId: saved.episodeId, season: saved.season, episodeNumber: saved.episodeNumber, episodeTitle: saved.episodeTitle,
        url: saved.episodeId && config.configMode === 'xtream' ? `${(config.xtreamServer || '').replace(/\/+$/, '')}/series/${config.xtreamUser}/${config.xtreamPass}/${saved.episodeId}.${saved.containerExtension || 'mp4'}` : saved.url };
    }
    playVod(channel);
  };

  const fullscreenPrograms = useMemo(
    () => getCurrentProgramsForChannel(selectedChannel, epgData, 2, guideNow),
    [selectedChannel, epgData, guideNow]
  );

  const getCurrentProgramForChannel = useCallback((channel) => {
    if ((channel?.contentType || 'live') !== 'live') return null;
    const currentProgram = getCurrentProgramsForChannel(channel, epgData, 1, guideNow)[0];
    return currentProgram?.label === 'Now' ? currentProgram : null;
  }, [epgData, guideNow]);

  const getGuidePrograms = useCallback(channel => getCurrentProgramsForChannel(channel, epgData, 4, guideNow), [epgData, guideNow]);

  const getCurrentProgramTitleForChannel = useCallback((channel) => {
    const currentProgram = getCurrentProgramForChannel(channel);
    return currentProgram?.title || '';
  }, [getCurrentProgramForChannel]);

  const handleVisibleChannelsChange = useCallback((visibleChannels, label) => {
    setActiveChannels(visibleChannels);
    setActiveChannelListLabel(label || 'Channels');
  }, []);


  useEffect(() => {
    const timer = window.setInterval(() => {
      setGuideNow(new Date());
    }, 30000);

    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    const boot = async () => {
      const stored = localStorage.getItem('streamPlayerConfig');
      const startupConfig = stored ? JSON.parse(stored) : config;
      if (stored) setConfig(startupConfig);

      if (!hasConfiguredSource(startupConfig)) {
        setLoading(false);
        setError(null);
        return;
      }

      const cachedChannels = await loadCachedPlaylist(startupConfig);
      if (cachedChannels?.length) {
        setChannels(cachedChannels);

        setLoading(false);
        setError(null);
        fetchEPG(startupConfig);
        return;
      }

      fetchPlaylist(startupConfig, { manual: false });
      fetchEPG(startupConfig);
    };

    boot().catch((err) => {
      console.error(err);
      if (hasConfiguredSource(config)) {
        fetchPlaylist(config, { manual: false });
        fetchEPG(config);
      } else {
        setLoading(false);
      }
    });
    // Load saved configuration once on startup; settings saves and Refresh force their own reload.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!loading || !loadingProgress.startedAt) return undefined;

    const timer = window.setInterval(() => {
      setLoadingProgress((current) => ({
        ...current,
        elapsedSeconds: Math.floor((Date.now() - current.startedAt) / 1000),
      }));
    }, 1000);

    return () => window.clearInterval(timer);
  }, [loading, loadingProgress.startedAt]);

  useEffect(() => {
    if (!selectedChannel?.streamId || !canUseXtreamApi(config)) return;

    const key = selectedChannel.epgId || selectedChannel.name;
    if (epgData[key]?.length) return;

    fetchXtreamChannelEpg(selectedChannel, config);
    // Fetch guide data lazily when the user selects a channel.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedChannel, config]);


  const hasConfiguredSource = (cfg = config) => {
    if (!cfg) return Boolean(process.env.REACT_APP_M3U_URL);
    if (cfg.configMode === 'xtream') {
      return Boolean(cfg.xtreamServer && cfg.xtreamUser && cfg.xtreamPass);
    }
    return Boolean(cfg.m3uUrl || process.env.REACT_APP_M3U_URL);
  };

  const getM3uUrl = (cfg) => {
    if (!cfg) cfg = config;
    if (!cfg) return process.env.REACT_APP_M3U_URL || '';

    if (cfg.configMode === 'xtream' && cfg.xtreamServer && cfg.xtreamUser && cfg.xtreamPass) {
      return `${cfg.xtreamServer}/get.php?username=${cfg.xtreamUser}&password=${cfg.xtreamPass}&type=m3u_plus&output=mpegts`;
    }
    return cfg.m3uUrl || process.env.REACT_APP_M3U_URL || '';
  };

  const getXtreamBaseUrl = (cfg) => (cfg?.xtreamServer || '').replace(/\/+$/, '');

  const getXtreamApiUrl = (cfg, action = '', extraParams = {}) => {
    const baseUrl = getXtreamBaseUrl(cfg);
    const params = new URLSearchParams({
      username: cfg.xtreamUser,
      password: cfg.xtreamPass,
    });

    if (action) params.set('action', action);
    Object.entries(extraParams).forEach(([key, value]) => params.set(key, value));
    return `${baseUrl}/player_api.php?${params.toString()}`;
  };

  const canUseXtreamApi = (cfg) => (
    cfg?.configMode === 'xtream' && cfg.xtreamServer && cfg.xtreamUser && cfg.xtreamPass
  );

  const getEpgUrl = (cfg) => {
    if (!cfg) cfg = config;
    if (!cfg) return process.env.REACT_APP_EPG_URL || DEFAULT_EPG_URL;

    if (cfg.configMode === 'xtream' && cfg.xtreamServer && cfg.xtreamUser && cfg.xtreamPass) {
      return `${cfg.xtreamServer}/xmltv.php?username=${cfg.xtreamUser}&password=${cfg.xtreamPass}`;
    }
    return cfg.epgUrl || process.env.REACT_APP_EPG_URL || DEFAULT_EPG_URL;
  };

  const getPlaylistCacheKey = (cfg = config) => JSON.stringify({
    mode: cfg?.configMode || 'm3u',
    m3uUrl: cfg?.m3uUrl || '',
    xtreamServer: getXtreamBaseUrl(cfg),
    xtreamUser: cfg?.xtreamUser || '',
    liveStreamFormat: cfg?.liveStreamFormat || 'auto',
  });

  const readPlaylistCache = async () => {
    if (window.electronAPI?.getPlaylistCache) return window.electronAPI.getPlaylistCache();

    try {
      return JSON.parse(localStorage.getItem(PLAYLIST_CACHE_STORAGE_KEY) || 'null');
    } catch (err) {
      return null;
    }
  };

  const writePlaylistCache = async (cache) => {
    if (window.electronAPI?.setPlaylistCache) return window.electronAPI.setPlaylistCache(cache);

    try {
      localStorage.setItem(PLAYLIST_CACHE_STORAGE_KEY, JSON.stringify(cache));
      return true;
    } catch (err) {
      console.warn('Unable to write playlist cache:', err);
      return false;
    }
  };

  const loadCachedPlaylist = async (cfg = config) => {
    const cache = await readPlaylistCache();
    if (!cache?.channels?.length) return null;
    if (cache.cacheKey !== getPlaylistCacheKey(cfg)) return null;
    if (Date.now() - Number(cache.savedAt || 0) > PLAYLIST_CACHE_MAX_AGE_MS) return null;

    setLoadingProgress({
      message: 'Using saved playlist',
      detail: 'OpenStreamPlayer will refresh automatically every 2 days, or immediately when you press Refresh.',
      elapsedSeconds: 0,
      startedAt: null,
    });
    return cache.channels;
  };

  const savePlaylistCache = async (cfg, parsedChannels) => {
    if (!parsedChannels?.length) return;
    await writePlaylistCache({
      cacheKey: getPlaylistCacheKey(cfg),
      savedAt: Date.now(),
      channels: parsedChannels,
    });
  };

  const fetchPlaylist = async (cfg = null, options = { manual: true }) => {
    try {
      setLoading(true);
      setError(null);
      const effectiveConfig = cfg || config;
      setLoadingProgress({
        message: canUseXtreamApi(effectiveConfig) ? 'Connecting to Xtream API' : 'Connecting to playlist',
        detail: options.manual
          ? 'Refreshing from the provider now.'
          : 'No saved playlist under 2 days old was found, so OpenStreamPlayer is refreshing once.',
        elapsedSeconds: 0,
        startedAt: Date.now(),
      });

      const parsed = canUseXtreamApi(effectiveConfig)
        ? await fetchXtreamChannels(effectiveConfig)
        : await fetchM3UChannels(effectiveConfig);

      setLoadingProgress((current) => ({
        ...current,
        message: 'Parsing channels',
        detail: 'Reading channel names, groups, logos, and stream URLs.',
      }));
      setChannels(parsed);
      await savePlaylistCache(effectiveConfig, parsed);
      if (parsed.length > 0) {
        setSelectedChannel((current) => {
          if (current) {
            const match = parsed.find((channel) => getChannelKey(channel) === getChannelKey(current));
            if (match) return current.seriesId && current.url ? { ...current, ...match, url: current.url, episodeTitle: current.episodeTitle, season: current.season, episodeNumber: current.episodeNumber } : match;
          }
          return null;
        });
      } else {
        setSelectedChannel(null);
      }
      setError(null);
    } catch (err) {
      setError('Failed to load playlist: ' + getFriendlyError(err));
      console.error(err);
    } finally {
      setLoading(false);
    }
  };

  const fetchM3UChannels = async (cfg = null) => {
    const m3uUrl = getM3uUrl(cfg);
    if (!m3uUrl) throw new Error('No M3U URL configured');

    let m3uContent;

    if (window.electronAPI) {
      m3uContent = await window.electronAPI.fetchM3U(m3uUrl);
    } else {
      const response = await axios.get(m3uUrl, {
        timeout: PLAYLIST_TIMEOUT_MS,
        headers: PLAYER_HEADERS,
      });
      m3uContent = response.data;
    }

    return parseM3U(m3uContent);
  };

  const buildCategoryMap = (categories) => new Map(
    (Array.isArray(categories) ? categories : []).map((category) => [
      String(category.category_id),
      category.category_name || 'Other',
    ])
  );

  const fetchXtreamChannels = async (cfg) => {
    setLoadingProgress((current) => ({
      ...current,
      message: 'Checking account',
      detail: 'Verifying the provider login before loading streams.',
    }));

    const account = await fetchJSON(getXtreamApiUrl(cfg));
    if (account?.user_info?.auth !== 1 && account?.user_info?.auth !== '1') {
      throw new Error('Xtream login was rejected. Check your server, username, and password.');
    }

    setLoadingProgress((current) => ({
      ...current,
      message: 'Loading categories',
      detail: 'Fetching live, movie, and series groups from the provider catalog.',
    }));
    const [liveCategories, vodCategories, seriesCategories] = await Promise.all([
      fetchJSON(getXtreamApiUrl(cfg, 'get_live_categories')),
      fetchJSON(getXtreamApiUrl(cfg, 'get_vod_categories')).catch(() => []),
      fetchJSON(getXtreamApiUrl(cfg, 'get_series_categories')).catch(() => []),
    ]);
    const liveCategoryMap = buildCategoryMap(liveCategories);
    const vodCategoryMap = buildCategoryMap(vodCategories);
    const seriesCategoryMap = buildCategoryMap(seriesCategories);

    setLoadingProgress((current) => ({
      ...current,
      message: 'Loading library',
      detail: 'Downloading live channels, movies, and series from the provider catalog.',
    }));
    const streams = await fetchJSON(getXtreamApiUrl(cfg, 'get_live_streams'));
    if (!Array.isArray(streams)) throw new Error('Provider did not return a valid live channel list.');

    const baseUrl = getXtreamBaseUrl(cfg);
    const allowedFormats = account?.user_info?.allowed_output_formats;
    const liveFormat = chooseLiveFormat(cfg.liveStreamFormat, allowedFormats);

    const liveItems = streams
      .filter((stream) => stream.stream_id && stream.name && !isXtreamDivider(stream.name))
      .map((stream) => ({
        name: stream.name,
        logo: stream.stream_icon || '',
        group: liveCategoryMap.get(String(stream.category_id)) || 'Other',
        contentType: 'live',
        epgId: stream.epg_channel_id || stream.name,
        epgTimeZone: account?.server_info?.timezone,
        epgAliases: uniqueValues([
          stream.epg_channel_id,
          stream.name,
          stripChannelQuality(stream.name),
          stripChannelPrefix(stripChannelQuality(stream.name)),
        ]),
        streamId: stream.stream_id,
        url: `${baseUrl}/live/${cfg.xtreamUser}/${cfg.xtreamPass}/${stream.stream_id}.${liveFormat}`,
      }));

    // Make live channels usable while the much larger VOD catalog loads.
    setChannels(liveItems);
    const [vodStreams, seriesStreams] = await Promise.all([
      fetchJSON(getXtreamApiUrl(cfg, 'get_vod_streams')).catch(() => []),
      fetchJSON(getXtreamApiUrl(cfg, 'get_series')).catch(() => []),
    ]);

    const movieItems = (Array.isArray(vodStreams) ? vodStreams : [])
      .filter((stream) => stream.stream_id && stream.name)
      .map((stream) => ({
        name: stream.name,
        logo: stream.stream_icon || '',
        group: vodCategoryMap.get(String(stream.category_id)) || 'Movies',
        contentType: 'movie',
        streamId: stream.stream_id,
        url: `${baseUrl}/movie/${cfg.xtreamUser}/${cfg.xtreamPass}/${stream.stream_id}.${stream.container_extension || 'mp4'}`,
      }));

    const seriesItems = (Array.isArray(seriesStreams) ? seriesStreams : [])
      .filter((series) => series.series_id && series.name)
      .map((series) => ({
        name: series.name,
        logo: series.cover || series.stream_icon || '',
        group: seriesCategoryMap.get(String(series.category_id)) || 'Series',
        contentType: 'series',
        seriesId: series.series_id,
        url: '',
      }));

    const apiItems = [...liveItems, ...movieItems, ...seriesItems];

    if (liveItems.length > 0 && movieItems.length === 0 && seriesItems.length === 0) {
      try {
        setLoadingProgress((current) => ({
          ...current,
          message: 'Loading full playlist fallback',
          detail: 'The Xtream catalog returned live channels only, so OpenStreamPlayer is loading the full M3U to recover movies and series.',
        }));
        const playlistItems = await fetchM3UChannels(cfg);
        if (playlistItems.length > apiItems.length) return playlistItems;
      } catch (fallbackErr) {
        console.warn('Full Xtream playlist fallback failed:', fallbackErr);
      }
    }

    return apiItems;
  };

  const startVod = (channel, resumeAt) => {
    const token = ++selectionRequest.current;
    const key = `${sourceKey}|${progressKeyFor(channel)}`;
    suppressedProgress.current.delete(key);
    if (resumeAt === 0) {
      resetProgressTokens.current.set(key, token);
      persistProgress(watchProgressRef.current.filter(entry => entry.source !== sourceKey || entry.key !== progressKeyFor(channel)));
    }
    setResumeRequest(null);
    setSelectedChannel({ ...channel, watchSource: sourceKey, resumeAt, playbackToken: token });
    setView('player');
  };
  const playVod = channel => {
    const saved = watchProgressRef.current.find(entry => entry.source === sourceKey && entry.key === progressKeyFor(channel));
    if (saved && !saved.completed && saved.position > 0) setResumeRequest({ channel, position: saved.position });
    else startVod(channel, 0);
  };

  const handleSelectChannel = async (channel) => {
    const request = ++selectionRequest.current;
    setError(null);
    if (channel.contentType !== 'series' || channel.url || !channel.seriesId) {
      if (['movie', 'series'].includes(channel.contentType)) { playVod(channel); return; }
      setSelectedChannel(withResume(channel));
      setView('player');
      return;
    }
    await window.electronAPI?.setFullscreen?.(false);
    if (document.fullscreenElement) await document.exitFullscreen();
    if (request !== selectionRequest.current) return;
    setView('series');
    setBrowseView('series');
    setSeriesDetail({ channel, loading: true });
    try {
      if (!canUseXtreamApi(config)) throw new Error('Configure Xtream access to browse this series.');
      const info = await fetchJSON(getXtreamApiUrl(config, 'get_series_info', { series_id: channel.seriesId }));
      const episodes = Object.entries(info?.episodes || {}).flatMap(([season, items]) =>
        (Array.isArray(items) ? items : []).filter(item => item?.id).map(episode => ({
          ...channel,
          episodeId: episode.id,
          containerExtension: episode.container_extension || 'mp4',
          season: episode.season ?? season,
          episodeNumber: episode.episode_num ?? '?',
          episodeTitle: episode.title || channel.name,
          url: `${getXtreamBaseUrl(config)}/series/${config.xtreamUser}/${config.xtreamPass}/${episode.id}.${episode.container_extension || 'mp4'}`,
        }))).sort((a, b) => Number(a.season) - Number(b.season) || Number(a.episodeNumber) - Number(b.episodeNumber));
      if (!episodes.length) throw new Error('No playable episodes were returned for this series.');
      if (request === selectionRequest.current) setSeriesDetail({ channel, episodes });
    } catch (err) {
      if (request === selectionRequest.current) setSeriesDetail({ channel, error: getFriendlyError(err) });
    }
  };

  const changeView = (next) => {
    selectionRequest.current += 1;
    setView(next);
    if (next !== 'player') setBrowseView(next);
    setSeriesDetail(null);
  };


  useEffect(() => {
    const handleChannelKeydown = (event) => {
      const navigationChannels = activeChannels;
      if (view !== 'player' || settingsOpen || !navigationChannels.length || !selectedChannel) return;
      if (!['ArrowUp', 'ArrowDown'].includes(event.key)) return;

      const target = event.target;
      const isTyping = target?.tagName === 'INPUT'
        || target?.tagName === 'TEXTAREA'
        || target?.tagName === 'SELECT'
        || target?.isContentEditable;
      if (isTyping) return;

      event.preventDefault();
      const selectedKey = getChannelKey(selectedChannel);
      const currentIndex = navigationChannels.findIndex((item) => getChannelKey(item) === selectedKey);
      const safeIndex = currentIndex === -1 ? 0 : currentIndex;
      const nextIndex = event.key === 'ArrowDown'
        ? Math.min(navigationChannels.length - 1, safeIndex + 1)
        : Math.max(0, safeIndex - 1);

      if (nextIndex !== safeIndex) handleSelectChannel(navigationChannels[nextIndex]);
    };

    window.addEventListener('keydown', handleChannelKeydown);
    return () => window.removeEventListener('keydown', handleChannelKeydown);
    // Arrow keys should follow the current loaded channel list while ignoring text fields.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [channels, activeChannels, selectedChannel, settingsOpen, view]);

  const fetchXtreamChannelEpg = async (channel, cfg, isCurrent) => {
    try {
      if (!isCurrent) setEpgLoading(true);
      const response = await fetchJSON(getXtreamApiUrl(cfg, 'get_short_epg', {
        stream_id: channel.streamId,
        limit: 6,
      }));
      if (isCurrent && !isCurrent()) return;
      const listings = Array.isArray(response?.epg_listings) ? response.epg_listings : [];
      if (!listings.length) return;

      const programs = listings.map((item) => ({
        start: item.start,
        stop: item.end,
        startTimestamp: item.start_timestamp,
        stopTimestamp: item.stop_timestamp || item.end_timestamp,
        timeZone: channel.epgTimeZone,
        title: decodeBase64Text(item.title) || 'N/A',
        description: decodeBase64Text(item.description),
      }));
      const guideKeys = getGuideKeys(channel);
      setEpgData((current) => ({
        ...current,
        ...Object.fromEntries(guideKeys.map((key) => [key, programs])),
      }));
    } catch (err) {
      console.error('Failed to load Xtream channel EPG:', err);
    } finally {
      if (!isCurrent) setEpgLoading(false);
    }
  };

  const backgroundEpgLoading = useBackgroundEpg({
    channels: liveChannels,
    enabled: epgCacheReady && canUseXtreamApi(config),
    priorityChannels: priorityEpgChannels,
    sourceKey: JSON.stringify([config.xtreamServer, config.xtreamUser, config.xtreamPass]),
    getPrograms: getGuidePrograms,
    loadGuide: (channel, isCurrent) => fetchXtreamChannelEpg(channel, config, isCurrent),
  });

  const decodeBase64Text = (value) => {
    if (!value) return '';

    try {
      return decodeURIComponent(escape(window.atob(value)));
    } catch (err) {
      try {
        return window.atob(value);
      } catch (fallbackErr) {
        return value;
      }
    }
  };

  const isXtreamDivider = (name) => /^\s*#{3,}.*#{3,}\s*$/.test(name);

  const stripChannelQuality = (name) => String(name || '')
    .replace(/\s*[([]?\b(?:FHD|UHD|HD|SD|HEVC|4K|8K)\b[)\]]?\s*$/i, '')
    .replace(/\s+◉\s*$/u, '')
    .trim();

  const stripChannelPrefix = (name) => String(name || '').replace(/^\s*[A-Z]{2,4}\s*[-|]\s*/i, '').trim();

  const inferContentTypeFromUrl = (url, group = '') => {
    const source = `${url || ''} ${group || ''}`.toLowerCase();
    if (/\/series\//.test(source) || /\bseries\b/.test(source)) return 'series';
    if (/\/movie\//.test(source) || /\b(?:movie|movies|vod|film|films)\b/.test(source)) return 'movie';
    return 'live';
  };

  const fetchJSON = async (url, timeoutMs = JSON_TIMEOUT_MS) => {
    if (window.electronAPI?.fetchJSON) return window.electronAPI.fetchJSON(url, { timeout: timeoutMs });

    const response = await axios.get(url, {
      timeout: timeoutMs,
      headers: PLAYER_HEADERS,
    });
    return response.data;
  };

  const fetchEPG = async (cfg = null) => {
    try {
      setEpgLoading(true);
      const effectiveConfig = cfg || config;
      if (canUseXtreamApi(effectiveConfig) && !effectiveConfig.epgUrl) return;
      const epgUrl = effectiveConfig.epgUrl || getEpgUrl(effectiveConfig);
      if (!epgUrl) {
        console.log('No EPG URL configured');
        return;
      }

      let epgContent;

      if (window.electronAPI) {
        epgContent = await window.electronAPI.fetchEPG(epgUrl);
      } else {
        const response = await axios.get(epgUrl, { timeout: EPG_TIMEOUT_MS });
        epgContent = response.data;
      }

      const parsed = parseEPG(epgContent);
      setEpgData(parsed);
    } catch (err) {
      console.error('Failed to load EPG:', err);
    } finally {
      setEpgLoading(false);
    }
  };

  const getFriendlyError = (err) => {
    if (err?.code === 'ECONNABORTED' || /timeout/i.test(err?.message || '')) {
      return 'The playlist server did not respond within 30 seconds. Check the URL or try again.';
    }

    if (/No M3U URL configured/i.test(err?.message || '')) {
      return 'No M3U URL configured. Open Settings and add your playlist or Xtream details.';
    }

    return err?.message || 'Unknown error';
  };

  const isFavorite = (channel) => channel && getFavoriteKeys(channel).some((key) => favorites.includes(key));

  useEffect(() => {
    if (!channels.length || !favorites.length) return;

    setFavorites((current) => {
      const saved = new Set(current);
      const matchedLegacyKeys = new Set();
      const migrated = [];

      channels.forEach((channel) => {
        const canonicalKey = getChannelKey(channel);
        const keys = getFavoriteKeys(channel);
        if (keys.some((key) => saved.has(key))) {
          migrated.push(canonicalKey);
          keys.forEach((key) => matchedLegacyKeys.add(key));
        }
      });

      const untouched = current.filter((key) => !matchedLegacyKeys.has(key));
      const next = uniqueValues([...untouched, ...migrated]);
      if (next.length === current.length && next.every((key, index) => key === current[index])) return current;

      localStorage.setItem(FAVORITES_STORAGE_KEY, JSON.stringify(next));
      return next;
    });
    // Reconcile old favorites keys after a playlist is loaded.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [channels]);

  const toggleFavorite = (channel) => {
    if (!channel) return;

    const canonicalKey = getChannelKey(channel);
    const matchingKeys = new Set(getFavoriteKeys(channel));
    setFavorites((current) => {
      const alreadyFavorite = current.some((favorite) => matchingKeys.has(favorite));
      const next = alreadyFavorite
        ? current.filter((favorite) => !matchingKeys.has(favorite))
        : uniqueValues([...current, canonicalKey]);

      localStorage.setItem(FAVORITES_STORAGE_KEY, JSON.stringify(next));
      return next;
    });
  };

  const parseM3U = (content) => {
    const lines = content.split('\n');
    const channels = [];
    let currentChannel = null;

    for (let line of lines) {
      line = line.trim();
      if (line.startsWith('#EXTINF:')) {
        const match = line.match(/,(.+)$/);
        const nameMatch = line.match(/tvg-name="([^"]+)"/);
        const logoMatch = line.match(/tvg-logo="([^"]+)"/);
        const groupMatch = line.match(/group-title="([^"]+)"/);
        const tvgIdMatch = line.match(/tvg-id="([^"]+)"/);
        const name = nameMatch ? nameMatch[1] : (match ? match[1] : 'Unknown');

        currentChannel = {
          name,
          logo: logoMatch ? logoMatch[1] : '',
          group: groupMatch ? groupMatch[1] : 'Other',
          epgId: tvgIdMatch ? tvgIdMatch[1] : name,
          epgAliases: uniqueValues([tvgIdMatch?.[1], name, stripChannelQuality(name), stripChannelPrefix(stripChannelQuality(name))]),
          url: '',
        };
      } else if (line && !line.startsWith('#') && currentChannel) {
        currentChannel.url = line;
        currentChannel.contentType = inferContentTypeFromUrl(line, currentChannel.group);
        channels.push(currentChannel);
        currentChannel = null;
      }
    }
    return channels;
  };

  const parseEPG = (xmlContent) => {
    const parser = new DOMParser();
    const xmlDoc = parser.parseFromString(xmlContent, 'text/xml');
    const epg = {};
    const channelAliases = {};

    xmlDoc.querySelectorAll('channel').forEach((channelElem) => {
      const id = channelElem.getAttribute('id');
      if (!id) return;

      const displayNames = Array.from(channelElem.querySelectorAll('display-name'))
        .map((displayName) => displayName.textContent?.trim())
        .filter(Boolean);

      channelAliases[id] = uniqueValues([
        id,
        normalizeGuideKey(id),
        ...displayNames,
        ...displayNames.map(stripChannelQuality),
        ...displayNames.map((name) => stripChannelPrefix(stripChannelQuality(name))),
        ...displayNames.map(normalizeGuideKey),
      ]);
    });

    const addPrograms = (keys, program) => {
      uniqueValues(keys).forEach((key) => {
        if (!key) return;
        if (!epg[key]) epg[key] = [];
        epg[key].push(program);
      });
    };

    const programmes = xmlDoc.querySelectorAll('programme');
    programmes.forEach((prog) => {
      const channel = prog.getAttribute('channel');
      const start = prog.getAttribute('start');
      const stop = prog.getAttribute('stop');
      const titleElem = prog.querySelector('title');
      const descElem = prog.querySelector('desc');

      const program = {
        start,
        stop,
        title: titleElem ? titleElem.textContent : 'N/A',
        description: descElem ? descElem.textContent : '',
      };

      addPrograms([
        channel,
        normalizeGuideKey(channel),
        ...(channelAliases[channel] || []),
      ], program);
    });

    return epg;
  };

  return (
    <div className={`app font-${config?.fontSize || 'compact'}`}>
      {window.electronAPI?.platform === 'win32' && !desktopFullscreen && <div className="desktop-titlebar">
        <span>OpenStreamPlayer</span>
        <div className="desktop-window-controls">
          <button aria-label="Minimize window" onClick={() => window.electronAPI.windowAction('minimize')}>─</button>
          <button aria-label="Maximize or restore window" onClick={() => window.electronAPI.windowAction('maximize')}>□</button>
          <button aria-label="Close window" onClick={() => window.electronAPI.windowAction('close')}>×</button>
        </div>
      </div>}
      <aside className="app-navigation" aria-label="Main navigation">
        <nav className="library-nav" aria-label="Library pages">
          {[['home', 'Home', 'home'], ['library', 'Live TV', 'tv'], ['movie', 'Movies', 'movie'], ['series', 'Series', 'series'], ['epg', 'EPG', 'guide']].map(([value, label, icon]) =>
            <button key={value} className={`nav-entry ${view === value ? 'active' : ''}`} aria-label={label} title={label} aria-current={view === value ? 'page' : undefined} onClick={() => changeView(value)}><Icon name={icon} /><span>{label}</span></button>)}
        </nav>
        <div className="nav-utilities">
          <button onClick={() => setSettingsOpen(true)} className="nav-entry" aria-label="Settings" title="Settings"><Icon name="settings" /><span>Settings</span></button>
          <button onClick={() => (hasConfiguredSource(config) ? fetchPlaylist(config, { manual: true }) : setSettingsOpen(true))} disabled={loading} className="nav-entry" aria-label="Refresh library" title={loading ? 'Loading library' : 'Refresh library'}>{loading ? <span className="mini-spinner" /> : <Icon name="refresh" />}<span>{loading ? 'Updating…' : 'Refresh'}</span></button>
        </div>
      </aside>
      <div className="workspace-content">

      <ResumeDialog request={resumeRequest} onCancel={() => setResumeRequest(null)} onChoose={resume => startVod(resumeRequest.channel, resume ? resumeRequest.position : 0)} />
      <Settings
        isOpen={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        onSave={(cfg) => {
          selectionRequest.current += 1;
          setSeriesDetail(null);
          setConfig(cfg);
          setSettingsOpen(false);
          fetchPlaylist(cfg, { manual: true });
          fetchEPG(cfg);
        }}
      />

      {view === 'home' && <HomeDashboard progress={currentProgress} recentChannels={recentChannels} onResume={resumeFromHome} onRemoveProgress={removeProgress} onRemoveLive={removeLiveHistory} onSelect={handleSelectChannel} onNavigate={changeView} configured={hasConfiguredSource(config)} onSetup={() => setSettingsOpen(true)} loading={loading} />}
      {view === 'epg' && <EPGBrowser channels={liveChannels} favorites={favorites} getPrograms={getGuidePrograms} loading={backgroundEpgLoading} onSelect={handleSelectChannel} />}
      {view === 'library' && <div className="browse-heading"><div><span className="eyebrow">Your television, your pace</span><h2>What would you like to watch?</h2><p>Choose a category, find a channel, and settle in.</p></div></div>}
      {view === 'player' && <div className="watch-navigation"><button className="btn btn-secondary" onClick={() => setView(browseView)}>← Back to browsing</button><span>Keep watching while you explore your library.</span></div>}
      {error && <div className="error-banner">{error}</div>}

      {(view === 'movie' || view === 'series') && <VodBrowser type={view} channels={channels} loading={loading} detail={view === 'series' ? seriesDetail : null}
        onSelect={handleSelectChannel} onPlay={playVod} onBack={() => changeView('series')}
        onRetry={() => handleSelectChannel(seriesDetail.channel)} />}
      <div className={`app-container guided-layout view-${view} ${selectedChannel ? 'has-playback' : ''} ${channels.length ? 'has-library' : ''}`}>
        <div className={`player-section ${view !== 'player' && selectedChannel?.url ? 'mini-player' : ''}`} aria-label={view !== 'player' && selectedChannel ? 'Mini player' : 'Player'}>
          {view !== 'player' && selectedChannel?.url && <div className="mini-player-heading"><strong>{selectedChannel.name}</strong><button onClick={() => setView('player')} aria-label="Expand mini player">↗</button><button onClick={() => setSelectedChannel(null)} aria-label="Close mini player">×</button></div>}
          {loading && channels.length === 0 ? (
            <div className="state-panel loading-panel">
              <div className="spinner" />
              <div>
                <h2>Loading playlist</h2>
                <p>{loadingProgress.message}</p>
              </div>
              <div className="loading-progress">
                <div className="progress-track">
                  <div className="progress-bar" />
                </div>
                <div className="progress-meta">
                  <span>{loadingProgress.detail}</span>
                  <strong>{loadingProgress.elapsedSeconds}s</strong>
                </div>
              </div>
            </div>
          ) : selectedChannel?.url ? (
            <>
              <VideoPlayer
                channel={selectedChannel}
                onPlaybackStarted={handlePlaybackStarted}
                onWatchProgress={handleWatchProgress}
                mini={view !== 'player'}
                channels={activeChannels}
                channelListLabel={activeChannelListLabel}
                fullscreenPrograms={fullscreenPrograms}
                getCurrentProgram={getCurrentProgramForChannel}
                selectedChannel={selectedChannel}
                onSelectChannel={handleSelectChannel}
                getChannelKey={getChannelKey}
                isFavorite={isFavorite(selectedChannel)}
                onToggleFavorite={() => toggleFavorite(selectedChannel)}
              />
              {selectedChannel.seriesId && <button className="btn btn-secondary" onClick={() => handleSelectChannel({ ...selectedChannel, url: '' })}>Seasons and episodes</button>}
              {(selectedChannel.contentType || 'live') === 'live' && <EPGGuide channel={selectedChannel} epgData={epgData} loading={epgLoading} now={guideNow} />}
            </>
          ) : (
            <div className={`state-panel ${error ? 'error-panel' : 'empty-panel'}`}>
              <h2>{error ? 'Playlist did not load' : channels.length ? 'Choose a title from your library' : 'Add a playlist to start watching'}</h2>
              <p>{error || (channels.length ? 'Open Movies or Series to browse titles and choose episodes.' : 'Open Settings, add your M3U or Xtream details, and your channels will appear here.')}</p>
              <div className="state-actions">
                {hasConfiguredSource(config) ? (
                  <button className="btn btn-primary" onClick={() => fetchPlaylist(config, { manual: true })}>
                    Try Again
                  </button>
                ) : null}
                <button className="btn btn-primary" onClick={() => setSettingsOpen(true)}>
                  Add Playlist
                </button>
              </div>
            </div>
          )}
        </div>

        <aside className="sidebar library-browser" aria-label="Browse channels">
          <ChannelList
            channels={liveChannels}
            selectedChannel={selectedChannel}
            onSelect={handleSelectChannel}
            favorites={favorites}
            recentChannels={recentChannels}
            onRemoveRecent={removeLiveHistory}
            onToggleFavorite={toggleFavorite}
            loading={loading}
            getFavoriteKeys={getFavoriteKeys}
            getCurrentProgramTitle={getCurrentProgramTitleForChannel}
            onVisibleChannelsChange={handleVisibleChannelsChange}
          />
        </aside>
      </div>
      </div>
    </div>
  );
}

export default App;
