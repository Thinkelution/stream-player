import React, { useEffect, useRef, useState } from 'react';

const seconds = value => value.replace(',', '.').split(':').reduce((sum, part) => sum * 60 + Number(part), 0);

export function readCues(text) {
  const cues = [];
  for (const block of text.replace(/\r/g, '').split(/\n\s*\n/)) {
    const match = block.match(/^([\d:.,]+)\s+-->\s+([\d:.,]+)[^\n]*\n([\s\S]+)/m);
    if (!match) continue;
    const start = seconds(match[1]), end = seconds(match[2]);
    if (start >= 0 && end > start && Number.isFinite(end)) {
      cues.push({ start, end, text: match[3].trim().replace(/<[^>]+>/g, '').replace(/&amp;/g, '&') });
    }
  }
  return cues;
}

export default function SubtitlePanel({ channel, close, load }) {
  const active = useRef(false);
  useEffect(() => { active.current = true; return () => { active.current = false; }; }, []);
  const series = channel.contentType === 'series';
  const [query, setQuery] = useState(channel.name.replace(/^[a-z-]{2,10}\s*\|\s*/i, '').replace(/\s*\[MULTI-\w+\]/gi, ''));
  const [language, setLanguage] = useState('en');
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [results, setResults] = useState([]);
  const apply = (text, name) => {
    if (!active.current) return;
    const cues = readCues(text);
    if (!cues.length) return setMessage('No timed subtitles found. Choose a UTF-8 SRT or VTT file.');
    load({ name, cues });
  };
  const request = async file => {
    setBusy(true);
    setMessage('');
    try {
      const data = await window.electronAPI.openSubtitles(file ? { key, fileId: file.id } : {
        key, query, language, series, season: channel.season, episode: channel.episodeNumber,
      });
      if (data.error) return setMessage(data.error);
      if (file) return apply(data.text, file.name);
      setResults(data.results);
      if (!data.results.length) setMessage('No matches. Try a different title or language.');
    } catch { setMessage('Could not load subtitles. Try again.'); }
    finally { setBusy(false); }
  };
  return <section className="subtitle-panel" role="dialog" aria-label="Add subtitles">
    <header><strong>Add subtitles</strong><button type="button" className="icon-control" onClick={close} aria-label="Close subtitles">×</button></header>
    <label>Local file · SRT or WebVTT
      <input type="file" accept=".srt,.vtt" disabled={busy} onChange={async event => {
        const file = event.target.files[0];
        if (!file) return;
        if (file.size > 4194304) return setMessage('Choose a file under 4 MB.');
        try { apply(await file.text(), file.name); } catch { setMessage('Could not read the file.'); }
      }}/>
    </label>
    {window.electronAPI?.openSubtitles && <>
      <strong>OpenSubtitles {series && '· S' + channel.season + ' E' + channel.episodeNumber}</strong>
      <form onSubmit={event => { event.preventDefault(); setResults([]); request(); }}>
        <input aria-label="Title" value={query} onChange={event => setQuery(event.target.value)} required/>
        <input aria-label="Language code" title="Language code, e.g. en, fr, de" value={language} onChange={event => setLanguage(event.target.value.toLowerCase())} pattern="[a-z-]{2,6}" required/>
        <input type="password" autoComplete="off" aria-label="OpenSubtitles API key" placeholder="OpenSubtitles API key" value={key} onChange={event => setKey(event.target.value)}/>
        <button className="btn btn-primary" disabled={busy}>Search</button>
      </form>
      <small>Search sends the title, language and episode details to OpenSubtitles. Your key is only used in this dialog. Selecting a result uses a download.</small>
    </>}
    <div role="status">{busy ? 'Loading…' : message}</div>
    {results.map(file => <button className="btn btn-secondary" key={file.id} disabled={busy} onClick={() => request(file)}>{file.name}</button>)}
  </section>;
}
