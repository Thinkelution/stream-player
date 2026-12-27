import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import SubtitlePanel, { readCues } from './SubtitlePanel';
import HLS from 'hls.js';
import { knownStreamFormat, detectStreamFormat, browserHlsUrl } from '../streamFormat';
import usePictureInPicture from './usePictureInPicture';
import Icon from './Icon';
import useWatchProgress from './useWatchProgress';
import { mediaPosition, mediaDuration, seekMedia } from './mediaClock';

const PLAYBACK_START_TIMEOUT_MS = 30000;
const BUFFERING_STALL_RECOVERY_MS = 12000;
// Keep the handoff across player unmounts (closing the mini player, for example).
let releasePending;
function releaseSource(id) {
  // The main process also waits for converters already closing after a disconnect.
  const stopped = window.electronAPI?.stopVodAudio?.(id);
  if (!stopped) return;
  const pending = Promise.allSettled([releasePending, stopped,
    new Promise(resolve => window.setTimeout(resolve, 150))]);
  releasePending = pending;
  pending.then(() => { if (releasePending === pending) releasePending = null; });
}

const formatMediaTime = (seconds) => {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const total = Math.floor(seconds);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (hours > 0) return `${hours}:${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  return `${minutes}:${String(secs).padStart(2, '0')}`;
};

function audioLabel(track, index) {
  const lang = track.lang || track.language;
  let label = track.name || track.label;
  if (lang && lang !== 'und') {
    try {
      const language = new Intl.DisplayNames(['en'], { type: 'language' }).of(lang);
      label = label && label !== lang && label !== language ? language + ' · ' + label : language;
    } catch { /* Some providers send nonstandard language codes. */ }
  }
  return (index + 1) + ' · ' + (label || 'Audio') + (track.codec ? ' · ' + track.codec.toUpperCase() : '');
}

// mpegts.js exposes only the default audio through MediaSource. Inspect its
// first program map before requesting FFmpeg, avoiding a probe on every zap.
function watchProgramMap(logging, onMultiple) {
  if (!logging.addLogListener) return;
  const audioTypes = new Set([3, 4, 15, 17, 0x81, 0x87]);
  const remove = () => logging.removeLogListener(listener);
  function listener(_, message) {
    const marker = 'Parsed first PMT: ';
    const start = message.indexOf(marker);
    if (start < 0) return;
    remove();
    let map;
    try { map = JSON.parse(message.slice(start + marker.length)); } catch { return; }
    const types = Object.values(map?.pid_stream_type || {});
    if (types.filter(type => audioTypes.has(type)).length > 1) onMultiple();
  }
  logging.addLogListener(listener);
  return remove;
}

function VideoPlayer({ mini = false, channel, onPlaybackStarted, onWatchProgress, channels = [], channelListLabel = 'Channels', fullscreenPrograms = [], getCurrentProgram, selectedChannel, onSelectChannel, isFavorite, onToggleFavorite, getChannelKey }) {
  const videoRef = useRef(null);
  const mediaClockRef = useRef(null);
  const audioSessionRef = useRef(null);
  const liveRecoveryRef = useRef(null);
  const bypassRecoveryRef = useRef(null);
  const progressRef = useRef(null);
  const retriesRef = useRef({ url: null, count: 0 });
  const disposeRef = useRef(null);
  const playbackCallbackRef = useRef(onPlaybackStarted);
  const channelRef = useRef(channel);
  const recordedSessionRef = useRef(null);
  playbackCallbackRef.current = onPlaybackStarted;
  channelRef.current = channel;
  const streamUrl = channel?.url;
  const contentType = channel?.contentType;
  const playbackToken = channel?.playbackToken;

  const hlsRef = useRef(null);
  const transportRef = useRef(null);
  const [detectedFormat, setDetectedFormat] = useState(null);
  const streamFormat = knownStreamFormat(streamUrl) || (detectedFormat?.url === streamUrl ? detectedFormat.format : null);
  useEffect(() => {
    if (!streamUrl || knownStreamFormat(streamUrl) || streamFormat) return undefined;
    const controller = new AbortController();
    Promise.resolve(releasePending).then(() => detectStreamFormat(streamUrl, controller.signal)).catch(() => 'native').then(format => {
      if (!controller.signal.aborted) setDetectedFormat({ url: streamUrl, format });
    });
    return () => controller.abort();
  }, [streamUrl, streamFormat]);

  const startTimerRef = useRef(null);
  const controlsTimerRef = useRef(null);
  const drawerTimerRef = useRef(null);
  const streamSessionRef = useRef(0);
  const stoppedRef = useRef(false);
  const [isBuffering, setIsBuffering] = useState(true);
  const [hasPlaybackStarted, setHasPlaybackStarted] = useState(false);
  const [bufferingSince, setBufferingSince] = useState(null);
  const [playbackError, setPlaybackError] = useState(null);
  const [isStopped, setIsStopped] = useState(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isMuted, setIsMuted] = useState(false);
  const [volume, setVolume] = useState(1);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [isSeeking, setIsSeeking] = useState(false);
  const [timelineExpanded, setTimelineExpanded] = useState(false);
  const [bufferedTime, setBufferedTime] = useState(0);
  const [levels, setLevels] = useState([]);
  const [selectedLevel, setSelectedLevel] = useState(-1);
  const [audioTracks, setAudioTracks] = useState([]);
  const [audioIndex, setAudioIndex] = useState(0);
  const switchAudio = useRef(null);
  const [subtitlePanel, setSubtitlePanel] = useState(false);
  const [external, setExternal] = useState(null);
  const [externalActive, setExternalActive] = useState(false);
  const [embeddedCues, setEmbeddedCues] = useState([]);
  const [captions, setCaptions] = useState([]);
  const [selectedCaption, setSelectedCaption] = useState(-1);
  const [controlsVisible, setControlsVisible] = useState(true);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [channelDrawerVisible, setChannelDrawerVisible] = useState(false);

  const saveWatchProgress = useWatchProgress(videoRef, channel, onWatchProgress, reloadNonce, mediaClockRef);

  const pip = usePictureInPicture(videoRef, streamUrl, isFullscreen, isStopped);

  const isActiveSession = useCallback((sessionId) => streamSessionRef.current === sessionId, []);

  const keyForChannel = useCallback((item) => {
    if (!item) return '';
    if (getChannelKey) return getChannelKey(item);
    return `${item.name}|${item.group}|${item.contentType || 'live'}|${item.streamId || item.seriesId || item.url}`;
  }, [getChannelKey]);

  const isVod = channel?.contentType === 'movie' || channel?.contentType === 'series';

  const fullscreenChannels = useMemo(() => {
    if (!channels.length) return [];

    const currentKey = keyForChannel(selectedChannel || channel);
    const currentIndex = Math.max(0, channels.findIndex((item) => keyForChannel(item) === currentKey));
    const start = Math.max(0, currentIndex - 18);
    const end = Math.min(channels.length, currentIndex + 19);
    return channels.slice(start, end);
  }, [channels, selectedChannel, channel, keyForChannel]);


  const destroyHls = useCallback((hls = hlsRef.current) => {
    if (hls && hlsRef.current === hls) hls.destroy();
    if (hlsRef.current === hls) hlsRef.current = null;
  }, []);

  const resetVideoElement = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;

    if (document.pictureInPictureElement === video) document.exitPictureInPicture().catch(() => {});
    video.pause();
    video.removeAttribute('src');
    video.load();
  }, []);

  const stopStream = useCallback((manual = true) => {
    saveWatchProgress();
    disposeRef.current?.();
    streamSessionRef.current += 1;
    stoppedRef.current = manual;
    window.clearTimeout(startTimerRef.current);
    destroyHls();
    transportRef.current?.destroy();
    transportRef.current = null;
    resetVideoElement();
    mediaClockRef.current = null;
    setIsBuffering(false);
    setHasPlaybackStarted(false);
    setBufferingSince(null);
    setPlaybackError(null);
    setIsPlaying(false);
    setLevels([]);
    setSubtitlePanel(false);
    setExternal(null);
    setExternalActive(false);
    setEmbeddedCues([]);
    setAudioTracks([]);
    setAudioIndex(0);
    setCaptions([]);
    setCurrentTime(0);
    setDuration(0);
    setControlsVisible(true);
    if (manual) setIsStopped(true);
  }, [destroyHls, resetVideoElement, saveWatchProgress]);

  const browserUrl = browserHlsUrl(channel);
  const openInBrowser = async () => {
    if (!browserUrl) return;
    // Release the provider connection before handing playback to another app.
    stopStream();
    if (releasePending) await releasePending;
    try {
      if (window.electronAPI?.openStreamInBrowser) {
        if (!await window.electronAPI.openStreamInBrowser(browserUrl)) throw new Error('Browser launch failed');
      } else {
        window.open(browserUrl, '_blank', 'noopener,noreferrer');
      }
    } catch {
      setIsStopped(false);
      setPlaybackError('Could not open the system browser. Retry playback here or try opening the browser again.');
    }
  };

  const markPlaybackStarted = useCallback((sessionId) => {
    if (!isActiveSession(sessionId) || stoppedRef.current) return;

    window.clearTimeout(startTimerRef.current);
    setIsBuffering(false);
    setHasPlaybackStarted(true);
    setBufferingSince(null);
    setPlaybackError(null);
    setIsStopped(false);
    setIsPlaying(!videoRef.current?.paused);
  }, [isActiveSession]);

  const reportPlaybackError = useCallback((sessionId, message) => {
    if (!isActiveSession(sessionId)) return;
    const progress = progressRef.current;
    if (progress?.lastAdvance && !videoRef.current?.error && !videoRef.current?.ended &&
        Date.now() - progress.lastAdvance < 2000) {
      progress.pendingError = message;
      return;
    }
    if (liveRecoveryRef.current?.(message)) return;

    window.clearTimeout(startTimerRef.current);
    setPlaybackError(message);
    setIsBuffering(false);
    setBufferingSince(null);
    setIsPlaying(false);
    setControlsVisible(true);
  }, [isActiveSession]);

  const startBuffering = useCallback(() => {
    if (stoppedRef.current) return;
    setIsBuffering(true);
    setBufferingSince((value) => value || Date.now());
  }, []);

  const showControlsTemporarily = useCallback(() => {
    setControlsVisible(true);
    window.clearTimeout(controlsTimerRef.current);

    if (!videoRef.current?.paused && !stoppedRef.current && !playbackError) {
      controlsTimerRef.current = window.setTimeout(() => {
        setControlsVisible(false);
      }, 2200);
    }
  }, [playbackError]);


  const showChannelDrawerTemporarily = useCallback(() => {
    setChannelDrawerVisible(true);
    window.clearTimeout(drawerTimerRef.current);
    drawerTimerRef.current = window.setTimeout(() => {
      setChannelDrawerVisible(false);
    }, 2600);
  }, []);

  const handleShellMouseMove = useCallback((event) => {
    showControlsTemporarily();

    if (!isFullscreen) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const isInRightEdge = rect.right - event.clientX <= 120;
    const isAboveControlBar = rect.bottom - event.clientY > 92;
    if (isInRightEdge && isAboveControlBar) showChannelDrawerTemporarily();
  }, [isFullscreen, showChannelDrawerTemporarily, showControlsTemporarily]);

  const keepChannelDrawerOpen = useCallback(() => {
    window.clearTimeout(drawerTimerRef.current);
    setChannelDrawerVisible(true);
  }, []);

  const hideChannelDrawerLater = useCallback(() => {
    window.clearTimeout(drawerTimerRef.current);
    drawerTimerRef.current = window.setTimeout(() => {
      setChannelDrawerVisible(false);
    }, 1000);
  }, []);


  useEffect(() => {
    const onFullscreenChange = () => {
      const videoShell = videoRef.current?.closest('.video-shell');
      const fullscreenElement = document.fullscreenElement;
      const nextIsFullscreen = Boolean(videoShell && fullscreenElement === videoShell);
      setIsFullscreen(nextIsFullscreen);
      if (!nextIsFullscreen) setChannelDrawerVisible(false);
    };

    const unsubscribe = window.electronAPI?.onFullscreenChange?.((enabled) => {
      setIsFullscreen(enabled);
      if (!enabled) setChannelDrawerVisible(false);
    });
    window.electronAPI?.getFullscreen?.().then(setIsFullscreen);
    document.addEventListener('fullscreenchange', onFullscreenChange);
    return () => {
      unsubscribe?.();
      document.removeEventListener('fullscreenchange', onFullscreenChange);
      window.clearTimeout(drawerTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (!streamUrl || !videoRef.current) return undefined;
    if (!streamFormat) {
      setPlaybackError(null);
      setIsBuffering(true);
      setHasPlaybackStarted(false);
      return undefined;
    }

    const sessionId = streamSessionRef.current + 1;
    streamSessionRef.current = sessionId;

    const video = videoRef.current;
    const url = streamUrl;
    let recoveryAttempts = 0;
    const progress = { time: 0, lastAdvance: 0, stableSince: 0, pendingError: null };
    progressRef.current = progress;
    if (retriesRef.current.url !== url) retriesRef.current = { url, count: 0 };
    window.clearTimeout(startTimerRef.current);
    destroyHls();
    video.pause();
    video.removeAttribute('src');
    video.load();
    stoppedRef.current = false;
    setIsStopped(false);
    setIsBuffering(true);
    setHasPlaybackStarted(false);
    setBufferingSince(null);
    setPlaybackError(null);
    setIsPlaying(false);
    setLevels([]);
    setSubtitlePanel(false);
    setExternal(null);
    setExternalActive(false);
    setEmbeddedCues([]);
    setAudioTracks([]);
    setAudioIndex(0);
    setSelectedLevel(-1);
    setCaptions([]);
    setSelectedCaption(-1);
    setCurrentTime(0);
    setDuration(0);
    setIsSeeking(false);
    setBufferedTime(0);
    setControlsVisible(true);

    const live = !['movie', 'series'].includes(contentType);
    let transport;
    let removeMapListener;
    let cancelPreroll;
    let recoveryId;
    let recovering = false;
    const loadTransport = async (source, type) => {
      const { default: mpegts } = await import('mpegts.js');
      if (!isActiveSession(sessionId) || (recovering && source === url)) return;
      if (!mpegts.isSupported()) throw new Error('Transport unavailable');
      mpegts.LoggingControl.enableAll = false;
      if (type === 'mpegts' && source === url && liveRecoveryRef.current) {
        removeMapListener = watchProgramMap(mpegts.LoggingControl, () => {
          if (isActiveSession(sessionId)) liveRecoveryRef.current?.('Unable to load audio tracks.', true);
        });
      }
      const player = mpegts.createPlayer({ type, url: source, isLive: live }, {
        enableWorker: true, autoCleanupSourceBuffer: true,
        autoCleanupMaxBackwardDuration: 30, autoCleanupMinBackwardDuration: 15,
      });
      transport = player;
      transportRef.current = player;
      player.on(mpegts.Events.ERROR, () => {
        if (!isActiveSession(sessionId) || transportRef.current !== player) return;
        reportPlaybackError(sessionId, 'Unable to play this transport stream. Retry or choose another channel.');
      });
      const play = () => player.play()?.catch(error => {
        if (error?.name === 'AbortError') return;
        if (transportRef.current === player) reportPlaybackError(sessionId, 'Playback could not start. Press Play to try again.');
      });
      player.attachMediaElement(video);
      if (live) {
        // Build a small cushion against jitter without waiting indefinitely on slow feeds.
        video.autoplay = false;
        let timer;
        const begin = () => {
          cancelPreroll?.();
          if (isActiveSession(sessionId) && transportRef.current === player) play();
        };
        const checkBuffer = () => {
          if (!video.buffered.length) return;
          const start = Math.max(video.currentTime, video.buffered.start(0));
          if (video.buffered.end(0) - start >= 1.5) begin();
        };
        cancelPreroll = () => {
          window.clearTimeout(timer);
          video.removeEventListener('progress', checkBuffer);
          video.removeEventListener('canplay', checkBuffer);
          cancelPreroll = null;
        };
        video.addEventListener('progress', checkBuffer);
        video.addEventListener('canplay', checkBuffer);
        timer = window.setTimeout(begin, 2500);
      }
      player.load();
      if (!live) play();
    };
    const releaseTransport = () => {
      removeMapListener?.();
      removeMapListener = null;
      cancelPreroll?.();
      if (transport && transportRef.current === transport) {
        transportRef.current = null;
        transport.destroy();
        video.autoplay = true;
      }
    };
    const checkSilent = () => {
      if (video.webkitAudioDecodedByteCount > 0) liveRecoveryRef.current = null;
      else if (video.webkitAudioDecodedByteCount === 0 && video.currentTime > 3 && !video.paused) {
        liveRecoveryRef.current?.('No playable audio track was found on this channel.');
      }
    };
    const bypass = bypassRecoveryRef.current === url;
    bypassRecoveryRef.current = null;
    if (!bypass && live && ['mpegts', 'hls'].includes(streamFormat) && window.electronAPI?.prepareLiveAudio) {
      video.addEventListener('timeupdate', checkSilent);
      liveRecoveryRef.current = (message, retryOriginal = false) => {
        if (recovering || !isActiveSession(sessionId)) return true;
        const videoWasPlaying = video.currentTime > 0;
        recovering = true;
        window.clearTimeout(startTimerRef.current);
        // Release the original connection before probing single-stream providers.
        releaseTransport();
        destroyHls();
        video.pause();
        video.removeAttribute('src');
        video.load();
        setPlaybackError(null);
        startBuffering();
        recoveryId = window.crypto?.randomUUID?.() || `${Date.now()}-${sessionId}`;
        audioSessionRef.current = recoveryId;
        window.electronAPI.prepareLiveAudio(recoveryId, url).then(result => {
          if (!isActiveSession(sessionId)) return;
          liveRecoveryRef.current = null;
          if (!result) {
            // A silent camera or a failed probe should still be viewable.
            if (videoWasPlaying || retryOriginal) {
              bypassRecoveryRef.current = url;
              setReloadNonce(n => n + 1);
              return;
            }
            reportPlaybackError(sessionId, message);
            return;
          }
          startTimerRef.current = window.setTimeout(() => reportPlaybackError(sessionId, message), PLAYBACK_START_TIMEOUT_MS);
          setAudioTracks(result.tracks || []);
          setAudioIndex(0);
          switchAudio.current = index => {
            releaseTransport();
            video.pause();
            video.removeAttribute('src');
            video.load();
            startBuffering();
            loadTransport(result.url + '?audio=' + index, 'mpegts')
              .catch(() => reportPlaybackError(sessionId, 'Unable to switch audio tracks.'));
          };
          return loadTransport(result.url, 'mpegts');
        }).catch(() => {
          if (!isActiveSession(sessionId)) return;
          liveRecoveryRef.current = null;
          reportPlaybackError(sessionId, message);
        });
        return true;
      };
    }
    const cleanupLive = () => {
      liveRecoveryRef.current = null;
      video.removeEventListener('timeupdate', checkSilent);
      releaseTransport();
    };
    const startHls = () => {
      const hls = new HLS({
        lowLatencyMode: false,
        startFragPrefetch: true,
        maxBufferLength: contentType === 'movie' || contentType === 'series' ? 60 : 30,
        maxMaxBufferLength: 60,
        backBufferLength: 15,
        liveSyncDurationCount: 4,
        liveMaxLatencyDurationCount: 12,
        maxBufferHole: 1.5,
        nudgeOffset: 0.2,
        nudgeMaxRetry: 8,
        manifestLoadingMaxRetry: 6,
        manifestLoadingRetryDelay: 1000,
        levelLoadingMaxRetry: 6,
        levelLoadingRetryDelay: 1000,
        fragLoadingMaxRetry: 8,
        fragLoadingRetryDelay: 1000,
      });
      hlsRef.current = hls;
      let audioCheckTimer;
      if (liveRecoveryRef.current) {
        // Some HLS feeds never emit a usable fragment or a fatal error.
        audioCheckTimer = window.setTimeout(() => {
          if (isActiveSession(sessionId) && !recovering && video.readyState < 2 && !video.currentTime) {
            liveRecoveryRef.current?.('The channel did not start.', true);
          }
        }, 10000);
      }
      const syncAudio = () => {
        if (!isActiveSession(sessionId) || recovering) return;
        setAudioTracks(hls.audioTracks || []);
        setAudioIndex(Math.max(0, hls.audioTrack ?? 0));
      };
      switchAudio.current = index => { hls.audioTrack = index; };
      hls.on(HLS.Events.AUDIO_TRACKS_UPDATED, syncAudio);
      hls.on(HLS.Events.AUDIO_TRACK_SWITCHED, syncAudio);
      hls.loadSource(url);
      hls.attachMedia(video);

      hls.on(HLS.Events.MANIFEST_PARSED, () => {
        if (!isActiveSession(sessionId) || recovering) return;

        syncAudio();
        setLevels(hls.levels || []);
        setCaptions(hls.subtitleTracks || []);
        video.play().catch(error => { if (!recovering && error?.name !== 'AbortError') reportPlaybackError(sessionId, 'Playback could not start. Press Play to try again.'); });
      });

      hls.on(HLS.Events.SUBTITLE_TRACKS_UPDATED, () => {
        if (!isActiveSession(sessionId)) return;
        setCaptions(hls.subtitleTracks || []);
      });

      hls.on(HLS.Events.ERROR, (event, data) => {
        if (!isActiveSession(sessionId) || recovering) return;

        console.warn('Playback diagnostic:', data.type, data.details);
        if (!data.fatal) return;
        recoveryAttempts += 1;
        if (recoveryAttempts > 3) {
          hls.stopLoad();
          reportPlaybackError(sessionId, 'The stream could not recover. Retry playback or choose another channel.');
          return;
        }

        if (data.type === HLS.ErrorTypes.NETWORK_ERROR) {
          hls.startLoad();
          startBuffering();
          return;
        }

        if (data.type === HLS.ErrorTypes.MEDIA_ERROR) {
          hls.recoverMediaError();
          startBuffering();
          return;
        }

        reportPlaybackError(sessionId, 'Unable to play this stream. Try another channel or refresh the playlist.');
      });

      return () => window.clearTimeout(audioCheckTimer);
    };
    const startNative = () => {
      const audioId = window.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`;
      audioSessionRef.current = audioId;
      const play = () => video.play().catch(error => {
        if (error.name !== 'AbortError') reportPlaybackError(sessionId, 'Playback could not start. Press Play to try again.');
      });
      const ready = () => {
        if (mediaClockRef.current) {
          mediaClockRef.current.loading = false;
          if (mediaClockRef.current.stayPaused) {
            mediaClockRef.current.stayPaused = false;
            video.pause();
          }
        }
      };
      video.addEventListener('canplay', ready);
      let unsubscribe;
      const prepare = async () => {
        let compatible;
        if (['movie', 'series'].includes(contentType) && window.electronAPI?.prepareVodAudio) {
          const supported = [['ac3', 'ac-3'], ['eac3', 'ec-3'], ['dts', 'dtsc'], ['truehd', 'mlpa']]
            .filter(([, codec]) => video.canPlayType(`audio/mp4; codecs="${codec}"`)).map(([codec]) => codec);
          compatible = await window.electronAPI.prepareVodAudio(audioId, url, supported);
        }
        if (!isActiveSession(sessionId)) {
          window.electronAPI?.stopVodAudio?.(audioId);
          return;
        }
        if (compatible) {
          let track = 0;
          setAudioTracks(compatible.tracks || []);
          const clock = { duration: compatible.duration, offset: 0, loading: true };
          let seq = 0;
          let pending = '';
          let subtitle = -1;
          if (compatible.subtitles?.length) {
            setCaptions(compatible.subtitles.map((item, index) => ({
              name: audioLabel({ lang: item.lang }, index), embedded: true,
            })));
            clock.selectSubtitle = index => {
              if (subtitle === index) return;
              const restart = index >= 0;
              subtitle = index;
              if (restart) clock.seek(mediaPosition(video, clock));
              else setEmbeddedCues([]);
            };
            unsubscribe = window.electronAPI.onSubtitle((id, revision, text) => {
              if (id !== audioId || revision !== seq || subtitle < 0 || !isActiveSession(sessionId)) return;
              pending += text.replace(/\r/g, '');
              const end = pending.lastIndexOf('\n\n');
              if (end < 0) {
                if (pending.length > 65536) pending = '';
                return;
              }
              const cues = readCues(pending.slice(0, end));
              pending = pending.slice(end + 2);
              if (cues.length) setEmbeddedCues(previous => previous.concat(cues));
            });
          }
          clock.seek = position => {
            const paused = video.paused && video.readyState > 0;
            clock.loading = true;
            clock.stayPaused = paused;
            video.pause();
            clock.offset = Math.max(0, Math.min(clock.duration - .1, Number(position) || 0));
            seq++;
            pending = '';
            setEmbeddedCues([]);
            video.src = compatible.url + '?start=' + clock.offset + (track ? '&audio=' + track : '') +
              (subtitle >= 0 ? '&sub=' + subtitle + '&seq=' + seq : '');
            setCurrentTime(clock.offset);
            setDuration(clock.duration);
            startBuffering();
            if (!paused) play();
          };
          switchAudio.current = index => {
            track = index;
            clock.seek(mediaPosition(video, clock));
          };
          mediaClockRef.current = clock;
          clock.seek(channelRef.current?.resumeAt || 0);
        } else { video.src = url; play(); }
      };
      prepare().catch(() => reportPlaybackError(sessionId, 'Unable to prepare audio for this title. Retry playback.'));

      return () => { unsubscribe?.(); video.removeEventListener('canplay', ready); };
    };
    let cleanup;
    let disposed = false;
    const start = () => {
      if (disposed || !isActiveSession(sessionId)) return;
      startTimerRef.current = window.setTimeout(() => {
        reportPlaybackError(sessionId, 'This stream did not start within 30 seconds. Try another channel or refresh the playlist.');
      }, PLAYBACK_START_TIMEOUT_MS);
      if (streamFormat === 'hls' && HLS.isSupported()) cleanup = startHls();
      else if (streamFormat === 'mpegts' || streamFormat === 'flv') {
        loadTransport(url, streamFormat).catch(() => reportPlaybackError(sessionId, 'Unable to initialize transport stream playback.'));
      } else if (streamFormat === 'native' || video.canPlayType('application/vnd.apple.mpegurl')) cleanup = startNative();
      else reportPlaybackError(sessionId, 'This stream format is not supported on this device.');
    };
    if (releasePending) releasePending.then(start);
    else start();
    const advance = () => {
      if (!isActiveSession(sessionId) || video.paused || video.seeking || video.ended ||
          video.currentTime <= progress.time) return;
      const now = Date.now();
      if (now - progress.lastAdvance > 2000) progress.stableSince = now;
      progress.time = video.currentTime;
      progress.lastAdvance = now;
      progress.pendingError = null;
      if (now - progress.stableSince >= 15000) {
        recoveryAttempts = 0;
        retriesRef.current.count = 0;
      }
      markPlaybackStarted(sessionId);
    };
    const resetTime = () => { progress.time = video.currentTime; progress.lastAdvance = 0; };
    const resumeClock = () => {
      if (progress.lastAdvance) progress.lastAdvance = progress.stableSince = Date.now();
    };
    video.addEventListener('play', resumeClock);
    video.addEventListener('timeupdate', advance);
    video.addEventListener('seeked', resetTime);
    video.addEventListener('emptied', resetTime);
    const watchdog = window.setInterval(() => {
      if (!isActiveSession(sessionId) || !progress.lastAdvance || video.seeking) return;
      if (video.currentTime > progress.time && !video.paused) { advance(); return; }
      if (video.paused && !video.error && !video.ended) return;
      const stalled = Date.now() - progress.lastAdvance;
      if (stalled < 2000) return;
      if (['movie', 'series'].includes(contentType)) {
        if (progress.pendingError) {
          reportPlaybackError(sessionId, progress.pendingError);
          progress.pendingError = null;
        }
        return;
      }
      startBuffering();
      if (stalled < (progress.pendingError || video.ended ? 3000 : 8000)) return;
      progress.lastAdvance = 0;
      if (retriesRef.current.count < 2) {
        retriesRef.current.count++;
        setReloadNonce(n => n + 1);
      } else {
        liveRecoveryRef.current = null;
        reportPlaybackError(sessionId, 'The live stream stopped responding. Retry playback or choose another channel.');
      }
    }, 1000);
    const dispose = () => {
      if (disposed) return;
      disposed = true;
      streamSessionRef.current++;
      window.clearInterval(watchdog);
      video.removeEventListener('play', resumeClock);
      video.removeEventListener('timeupdate', advance);
      video.removeEventListener('seeked', resetTime);
      video.removeEventListener('emptied', resetTime);
      progressRef.current = null;
      window.clearTimeout(startTimerRef.current);
      releaseSource(audioSessionRef.current);
      audioSessionRef.current = null;
      switchAudio.current = null;
      cleanup?.();
      destroyHls();
      cleanupLive();
      mediaClockRef.current = null;
      video.pause();
      video.removeAttribute('src');
      video.load();
      disposeRef.current = null;
    };
    disposeRef.current = dispose;
    return dispose;
  }, [streamUrl, contentType, playbackToken, streamFormat, reloadNonce, destroyHls, isActiveSession, markPlaybackStarted, reportPlaybackError, startBuffering]);


  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    video.volume = volume;
    video.muted = isMuted;
  }, [volume, isMuted]);

  useEffect(() => {
    if (!isBuffering || !hasPlaybackStarted || playbackError || isStopped) return undefined;

    const timer = window.setTimeout(() => {
      const video = videoRef.current;
      if (!video || stoppedRef.current || !hlsRef.current) return;

      hlsRef.current.startLoad();
      if (!video.paused) {
        video.play().catch(() => {});
      }
    }, BUFFERING_STALL_RECOVERY_MS);

    return () => window.clearTimeout(timer);
  }, [isBuffering, hasPlaybackStarted, bufferingSince, playbackError, isStopped]);

  useEffect(() => {
    if (isPlaying && !isBuffering && !isStopped && !playbackError) {
      window.clearTimeout(controlsTimerRef.current);
      controlsTimerRef.current = window.setTimeout(() => {
        setControlsVisible(false);
      }, 2200);
    } else {
      window.clearTimeout(controlsTimerRef.current);
      setControlsVisible(true);
    }

    return () => window.clearTimeout(controlsTimerRef.current);
  }, [isPlaying, isBuffering, isStopped, playbackError]);

  const togglePlay = () => {
    const video = videoRef.current;
    if (!video) return;

    if (isStopped || playbackError) {
      retriesRef.current.count = 0;
      setReloadNonce((value) => value + 1);
      return;
    }

    if (video.paused) {
      const sessionId = streamSessionRef.current;
      video.play().then(() => {
        if (!isActiveSession(sessionId)) return;
        setIsPlaying(true);
        showControlsTemporarily();
      }).catch(error => {
        if (error.name !== 'AbortError') reportPlaybackError(sessionId, 'Unable to resume this stream. Try another channel.');
      });
    } else {
      video.pause();
      setIsPlaying(false);
    }
  };

  const toggleMute = () => {
    const video = videoRef.current;
    if (!video) return;

    video.muted = !video.muted;
    setIsMuted(video.muted);
    showControlsTemporarily();
  };

  const changeVolume = (event) => {
    const nextVolume = Number(event.target.value);
    const video = videoRef.current;
    setVolume(nextVolume);
    if (video) {
      video.volume = nextVolume;
      video.muted = nextVolume === 0;
      setIsMuted(video.muted);
    }
    showControlsTemporarily();
  };

  const updateVodTime = () => {
    const video = videoRef.current;
    if (!video || !isVod) return;
    if (!isSeeking) setCurrentTime(mediaPosition(video, mediaClockRef.current));
    setDuration(mediaDuration(video, mediaClockRef.current));
  };

  const changeSeek = (event) => {
    const nextTime = Number(event.target.value);
    setCurrentTime(nextTime);
    if (!isSeeking && videoRef.current) seekMedia(videoRef.current, mediaClockRef.current, nextTime);
  };

  const commitSeek = (event) => {
    const nextTime = Number(event.target.value);
    const video = videoRef.current;
    if (video && Number.isFinite(nextTime)) {
      seekMedia(video, mediaClockRef.current, nextTime);
      setCurrentTime(nextTime);
    }
    setIsSeeking(false);
    showControlsTemporarily();
  };

  const skipTime = (seconds) => {
    const video = videoRef.current;
    if (!video || !duration) return;
    seekMedia(video, mediaClockRef.current, Math.max(0, Math.min(duration, mediaPosition(video, mediaClockRef.current) + seconds)));
    setCurrentTime(mediaPosition(video, mediaClockRef.current));
    showControlsTemporarily();
  };
  const updateBufferedTime = () => {
    const video = videoRef.current;
    if (!isVod || !video) return;
    for (let i = 0; i < video.buffered.length; i += 1) {
      if (video.buffered.start(i) <= video.currentTime && video.buffered.end(i) >= video.currentTime) {
        setBufferedTime(video.buffered.end(i) + (mediaClockRef.current?.offset || 0)); return;
      }
    }
    setBufferedTime(mediaPosition(video, mediaClockRef.current));
  };

  useEffect(() => {
    const tracks = videoRef.current?.audioTracks;
    if (!tracks?.addEventListener) return;
    const update = () => {
      if (switchAudio.current || stoppedRef.current) return;
      const available = Array.from(tracks);
      setAudioTracks(available);
      setAudioIndex(Math.max(0, available.findIndex(item => item.enabled)));
    };
    const events = ['addtrack', 'removetrack', 'change'];
    events.forEach(event => tracks.addEventListener(event, update));
    return () => events.forEach(event => tracks.removeEventListener(event, update));
  }, [streamUrl, playbackToken]);

  const changeAudio = event => {
    const index = Number(event.target.value);
    if (!audioTracks[index] || index === audioIndex) return;
    setAudioIndex(index);
    if (switchAudio.current) switchAudio.current(index);
    else audioTracks.forEach((track, i) => { track.enabled = i === index; });
    showControlsTemporarily();
  };

  const changeLevel = (event) => {
    const level = Number(event.target.value);
    setSelectedLevel(level);
    if (hlsRef.current) hlsRef.current.currentLevel = level;
    showControlsTemporarily();
  };

  useEffect(() => {
    const tracks = videoRef.current?.textTracks;
    const update = () => {
      if (hlsRef.current?.subtitleTracks?.length || mediaClockRef.current?.selectSubtitle) return;
      const available = Array.from(tracks || []).filter(track => ['subtitles', 'captions'].includes(track.kind));
      setCaptions(available.map(track => ({ name: track.label, lang: track.language, nativeTrack: track })));
      setSelectedCaption(available.findIndex(track => track.mode === 'showing'));
    };
    tracks?.addEventListener?.('addtrack', update);
    tracks?.addEventListener?.('removetrack', update);
    tracks?.addEventListener?.('change', update);
    return () => {
      tracks?.removeEventListener?.('addtrack', update);
      tracks?.removeEventListener?.('removetrack', update);
      tracks?.removeEventListener?.('change', update);
    };
  }, [streamUrl, playbackToken]);

  const selectCaption = value => {
    const track = value === -2 ? -1 : value;
    setExternalActive(value === -2);
    setSelectedCaption(track);
    if (mediaClockRef.current?.selectSubtitle) mediaClockRef.current.selectSubtitle(track);
    else if (hlsRef.current && !captions.some(item => item.nativeTrack)) {
      hlsRef.current.subtitleDisplay = track !== -1;
      hlsRef.current.subtitleTrack = track;
    }
    else {
      Array.from(videoRef.current?.textTracks || []).filter(item => ['subtitles', 'captions'].includes(item.kind)).forEach((item, index) => { item.mode = index === track ? 'showing' : 'disabled'; });
    }
    showControlsTemporarily();
  };

  const cueTime = currentTime - (externalActive ? 0 : mediaClockRef.current?.offset || 0);
  const cues = externalActive ? external?.cues : embeddedCues;
  const subtitleText = cues?.filter(cue => cue.start <= cueTime && cue.end > cueTime).map(cue => cue.text).join('\n');

  const toggleFullscreen = () => {
    if (window.electronAPI?.setFullscreen) {
      window.electronAPI.setFullscreen(!isFullscreen);
      return;
    }
    const videoShell = videoRef.current?.closest('.video-shell');

    if (document.fullscreenElement) {
      document.exitFullscreen?.();
      return;
    }

    if (videoShell?.requestFullscreen) videoShell.requestFullscreen();
  };

  const typeLabel = channel.contentType === 'movie' ? 'Movie' : channel.contentType === 'series' ? 'Series' : 'Now playing';

  return (
    <div className={`video-player ${mini ? 'is-mini' : ''}`}>
      <div className="player-header">
        <div className="now-playing">
          <div className="channel-logo-large">
            {channel.logo ? <img src={channel.logo} alt="" /> : <span>{channel.name.charAt(0)}</span>}
          </div>
          <div>
            <span className="eyebrow">{typeLabel}</span>
            <h2>{channel.name}</h2>
            <p>{channel.episodeTitle || channel.group}</p>
          </div>
        </div>
        <button
          className={`favorite-action ${isFavorite ? 'active' : ''}`}
          onClick={onToggleFavorite}
          title={isFavorite ? 'Remove from favorites' : 'Add to favorites'}
        >
          {isFavorite ? '★ Favorite' : '☆ Add Favorite'}
        </button>
      </div>
      <div className={`video-shell ${isFullscreen ? 'is-fullscreen' : ''}`} onMouseMove={handleShellMouseMove} onFocus={showControlsTemporarily}>
        {subtitlePanel && <SubtitlePanel channel={channel} close={() => setSubtitlePanel(false)}
          load={file => { setExternal(file); selectCaption(-2); setSubtitlePanel(false); }}/>}
        {subtitleText && <div className="subtitle-text"><span>{subtitleText}</span></div>}
        {isBuffering && !isStopped && (
          <div className={`video-overlay ${hasPlaybackStarted ? 'buffering-overlay' : ''}`}>
            <div className="spinner" />
            {!hasPlaybackStarted && <span>Starting stream</span>}
          </div>
        )}
        {isStopped && (
          <div className="video-overlay stopped-overlay">
            <strong>Stream stopped</strong>
            <span>Press Play or select a channel to start streaming again.</span>
          </div>
        )}
        {playbackError && !isStopped && (
          <div className="video-overlay error-overlay">
            <strong>Playback issue</strong>
            <span>{playbackError}</span>
            <button className="btn btn-primary" onClick={togglePlay}>Retry playback</button>
          </div>
        )}
        {pip.error && <div className="pip-notice" role="status">{pip.error}</div>}
        <video
          ref={videoRef}
          autoPlay
          playsInline
          onCanPlay={event => { if (!event.currentTarget.paused) markPlaybackStarted(streamSessionRef.current); }}
          onPlaying={() => {
            if (stoppedRef.current) return;
            markPlaybackStarted(streamSessionRef.current);
            if (recordedSessionRef.current !== streamSessionRef.current) {
              recordedSessionRef.current = streamSessionRef.current;
              playbackCallbackRef.current?.(channelRef.current);
            }
          }}
          onLoadedMetadata={updateVodTime}
          onDurationChange={updateVodTime}
          onTimeUpdate={updateVodTime}
          onProgress={updateBufferedTime}
          onPlay={() => {
            setIsPlaying(true);
            showControlsTemporarily();
          }}
          onPause={() => {
            setIsPlaying(false);
            setControlsVisible(true);
          }}
          onWaiting={startBuffering}
          onStalled={event => { if (event.currentTarget.readyState < 3) startBuffering(); }}
          onCanPlayThrough={() => markPlaybackStarted(streamSessionRef.current)}
          onError={event => {
            if (!stoppedRef.current && event.currentTarget.error && event.currentTarget.error.code !== 1) {
              reportPlaybackError(
                streamSessionRef.current,
                'Unable to play this stream. Try another channel or refresh the playlist.'
              );
            }
          }}
        />
        {isFullscreen && fullscreenChannels.length > 0 && (
          <div
            className={`fullscreen-channel-drawer ${channelDrawerVisible ? 'visible' : ''}`}
            onMouseEnter={keepChannelDrawerOpen}
            onMouseLeave={hideChannelDrawerLater}
          >
            <div className="fullscreen-drawer-heading">{channelListLabel}</div>
            <div className="fullscreen-drawer-hint">Right edge drawer · ↑ ↓ stays in this list</div>
            <div className="fullscreen-channel-items">
              {fullscreenChannels.map((item) => {
                const active = keyForChannel(item) === keyForChannel(selectedChannel || channel);
                const currentProgram = getCurrentProgram?.(item);
                return (
                  <button
                    type="button"
                    key={keyForChannel(item)}
                    className={`fullscreen-channel-item ${active ? 'active' : ''}`}
                    onClick={() => onSelectChannel?.(item)}
                  >
                    <span>{item.name}</span>
                    <small>{item.group}</small>
                    {currentProgram && (
                      <div className="fullscreen-channel-program">
                        <span>{currentProgram.title}</span>
                        <small>{currentProgram.timeRange}</small>
                        <i><b style={{ width: `${currentProgram.progress}%` }} /></i>
                      </div>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        )}
        <div className={`player-controls ${isVod ? 'vod-controls' : ''} ${timelineExpanded ? 'timeline-expanded' : ''} ${controlsVisible || isSeeking || (isVod && timelineExpanded) ? 'visible' : 'is-hidden'}`}>
          <div className="control-left">
            <button type="button" className="icon-control primary-control" onClick={togglePlay} title={isPlaying && !isStopped ? 'Pause' : 'Play'} aria-label={isPlaying && !isStopped ? 'Pause' : 'Play'}>
              <Icon name={isPlaying && !isStopped ? 'pause' : 'play'} />
            </button>
            <button type="button" className="icon-control stop-control" onClick={() => stopStream(true)} disabled={isStopped} title="Stop stream" aria-label="Stop stream">
              <Icon name="stop" />
            </button>
            {isVod && <><button className="icon-control skip-control" disabled={!duration} onClick={() => skipTime(-10)} aria-label="Rewind 10 seconds" title="Rewind 10 seconds"><Icon name="rewind" /></button><button className="icon-control skip-control" disabled={!duration} onClick={() => skipTime(10)} aria-label="Forward 10 seconds" title="Forward 10 seconds"><Icon name="forward" /></button></>}
          </div>
          {isVod ? (
            <div className="vod-timeline" aria-label="Video seek controls">
              <div className="timeline-heading"><span>{channel.episodeTitle || channel.name}</span><button className="timeline-expand" aria-label={timelineExpanded ? 'Collapse timeline' : 'Expand timeline'} aria-expanded={timelineExpanded} onClick={() => setTimelineExpanded(value => !value)} title={timelineExpanded ? 'Collapse timeline' : 'Expand timeline'}><Icon name="expand" size={16} /></button></div>
              <div className="timeline-track" style={{ '--played': `${duration ? currentTime / duration * 100 : 0}%`, '--buffered': `${duration ? bufferedTime / duration * 100 : 0}%` }}>
                <input type="range" min="0" max={duration || 0} step="1" value={Math.min(currentTime, duration || currentTime || 0)}
                  onPointerDown={event => { setIsSeeking(true); event.currentTarget.setPointerCapture?.(event.pointerId); }}
                  onChange={changeSeek} onPointerUp={commitSeek}
                  onPointerCancel={() => { setIsSeeking(false); setCurrentTime(mediaPosition(videoRef.current, mediaClockRef.current)); }}
                  aria-label="Seek video" aria-valuetext={`${formatMediaTime(currentTime)} of ${formatMediaTime(duration)}`} disabled={!duration} />
              </div>
              <div className="timeline-times"><span>{formatMediaTime(currentTime)} <small>/ {formatMediaTime(duration)}</small></span><span>−{formatMediaTime(Math.max(0, duration - currentTime))} remaining</span></div>
              {timelineExpanded && <div className="timeline-detail"><span>{channel.contentType === 'series' ? `Season ${channel.season || '—'} · Episode ${channel.episodeNumber || '—'}` : 'Movie'} · {channel.group}</span><span>Drag to seek · Arrow keys adjust time</span></div>}
            </div>
          ) : (
            <div className="fullscreen-control-guide" aria-label="Current channel and guide">
              <div className="fullscreen-channel-context">
                <strong>{channel.name}</strong>
                <span>{channel.episodeTitle || channel.group}</span>
              </div>
              {fullscreenPrograms.length > 0 && (
                <div className="fullscreen-guide-strip">
                  {fullscreenPrograms.map((program, index) => (
                    <div key={`${program.label}-${program.title}-${index}`} className="fullscreen-guide-item">
                      <span>{program.label}</span>
                      <strong>{program.title}</strong>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
          <div className="control-right">
            {browserUrl && <button type="button" className="icon-control" onClick={openInBrowser} title="Open in browser (HLS)" aria-label="Open in browser"><Icon name="external" /></button>}
            {levels.length > 1 && <select className="control-select" value={selectedLevel} onChange={changeLevel} title="Bitrate / quality" aria-label="Bitrate / quality">
              <option value={-1}>Auto</option>
              {levels.map((level, index) => (
                <option key={index} value={index}>{level.height ? `${level.height}p` : `Level ${index + 1}`}</option>
              ))}
            </select>}
            {audioTracks.length > 1 && <select className="control-select audio-select" value={audioIndex} onChange={changeAudio} title="Audio track" aria-label="Audio track">
              {audioTracks.map((track, index) => <option key={index} value={index}>{audioLabel(track, index)}</option>)}
            </select>}
            {isVod && !isStopped && <button type="button" className="icon-control add-subtitles" title="Add subtitles" aria-label="Add subtitles" onClick={() => setSubtitlePanel(true)}>CC+</button>}
            {(captions.length > 0 || external) && <select className="control-select audio-select" value={externalActive ? -2 : selectedCaption} onChange={event => selectCaption(Number(event.target.value))} title="Closed captions" aria-label="Closed captions">
              <option value={-1}>CC Off</option>
              {external && <option value={-2}>{external.name}</option>}
              {captions.map((track, index) => (
                <option key={index} value={index}>{track.name || track.lang || `CC ${index + 1}`}</option>
              ))}
            </select>}
            <button type="button" className="icon-control" onClick={toggleMute} title={isMuted ? 'Unmute' : 'Mute'} aria-label={isMuted ? 'Unmute' : 'Mute'}>
              <Icon name={isMuted ? 'muted' : 'volume'} />
            </button>
            <input className="volume-slider" type="range" min="0" max="1" step="0.05" value={isMuted ? 0 : volume} onChange={changeVolume} aria-label="Volume" />
            {pip.supported && <button type="button" className="icon-control" onClick={pip.toggle}
              disabled={pip.busy || (!pip.active && (!pip.ready || isStopped))}
              aria-pressed={pip.active}
              title={pip.active ? 'Exit Picture-in-Picture' : 'Picture-in-Picture'}
              aria-label={pip.active ? 'Exit Picture-in-Picture' : 'Picture-in-Picture'}>
              <Icon name="pip" />
            </button>}
            <button type="button" className="icon-control" onClick={toggleFullscreen} title={isFullscreen ? 'Exit fullscreen' : 'Fullscreen'} aria-label={isFullscreen ? 'Exit fullscreen' : 'Fullscreen'}>
              <Icon name={isFullscreen ? 'exitFullscreen' : 'fullscreen'} />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

export default VideoPlayer;
