export function chooseLiveFormat(preference, allowedFormats) {
  if (['m3u8', 'ts'].includes(preference)) return preference;
  // Direct transport streams avoid waiting for a live playlist's segment window.
  return Array.isArray(allowedFormats) && allowedFormats.includes('ts') ? 'ts' : 'm3u8';
}

export function knownStreamFormat(url = '') {
  try {
    const parsed = new URL(url);
    const path = parsed.pathname.toLowerCase();
    const output = (parsed.searchParams.get('output') || parsed.searchParams.get('format') || '').toLowerCase();
    if (/\.m3u8?$/.test(path) || ['hls', 'm3u8'].includes(output)) return 'hls';
    if (/\.(ts|m2ts|mts)$/.test(path) || ['ts', 'mpegts'].includes(output)) return 'mpegts';
    if (/\.flv$/.test(path)) return 'flv';
    if (/\.(mp4|m4v|webm|mov|mkv|mp3|aac|ogg)$/.test(path)) return 'native';
  } catch { /* Invalid URLs are reported by the player. */ }
  return null;
}

export function sniffStreamFormat(contentType = '', bytes = new Uint8Array()) {
  const text = new TextDecoder().decode(bytes.slice(0, 512)).trimStart();
  if (text.startsWith('#EXTM3U') || /mpegurl/i.test(contentType)) return 'hls';
  if (/^FLV/.test(text) || /video\/x-flv/i.test(contentType)) return 'flv';
  if (/mp2t/i.test(contentType) || (bytes[0] === 0x47 && bytes[188] === 0x47)) return 'mpegts';
  return 'native';
}

export async function detectStreamFormat(url, signal) {
  const known = knownStreamFormat(url);
  if (known) return known;
  if (signal?.aborted) return 'native';
  if (window.electronAPI?.probeStream) {
    const cancel = () => window.electronAPI.cancelStreamProbe?.();
    signal?.addEventListener('abort', cancel, { once: true });
    try { return await window.electronAPI.probeStream(url); }
    finally { signal?.removeEventListener('abort', cancel); }
  }
  const controller = new AbortController();
  const abort = () => controller.abort();
  signal?.addEventListener('abort', abort, { once: true });
  const timer = setTimeout(abort, 8000);
  try {
    const response = await fetch(url, { signal: controller.signal });
    if (!response.ok) throw new Error('Stream probe failed');
    const reader = response.body.getReader();
    const { value } = await reader.read();
    await reader.cancel();
    return sniffStreamFormat(response.headers.get('content-type') || '', value);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', abort);
    controller.abort();
  }
}

// Only Xtream live URLs have a known TS-to-HLS equivalent.
export function browserHlsUrl(channel) {
  try {
    const url = new URL(channel?.url);
    if (!['http:', 'https:'].includes(url.protocol)) return null;
    if (knownStreamFormat(url.href) === 'hls') return url.href;
    if ((channel.contentType || 'live') !== 'live' || !channel.streamId) return null;
    if (/\/live\/[^/]+\/[^/]+\/[^/]+\.ts$/i.test(url.pathname)) {
      url.pathname = url.pathname.replace(/\.ts$/i, '.m3u8');
      return url.href;
    }
    return null;
  } catch { return null; }
}
