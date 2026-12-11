import React, { useEffect, useMemo, useState } from 'react';
import CategoryPicker from './CategoryPicker';
import { getFavoriteKeys } from '../channelHistory';
const PAGE_SIZE = 12;
export default function EPGBrowser({ channels, favorites, getPrograms, loading = false, onSelect }) {
  const [group, setGroup] = useState('');
  const [search, setSearch] = useState('');
  const [onlyFavorites, setOnlyFavorites] = useState(false);
  const [page, setPage] = useState(0);
  const favoriteSet = useMemo(() => new Set(favorites), [favorites]);
  const collection = useMemo(() => onlyFavorites ? channels.filter(channel => getFavoriteKeys(channel).some(key => favoriteSet.has(key))) : channels, [channels, onlyFavorites, favoriteSet]);
  const groups = useMemo(() => { const counts = new Map(); collection.forEach(channel => counts.set(channel.group || 'Other', (counts.get(channel.group || 'Other') || 0) + 1)); return [...counts].sort(([a], [b]) => a.localeCompare(b)); }, [collection]);
  const filtered = useMemo(() => collection.filter(channel => (!group || (channel.group || 'Other') === group) && channel.name.toLowerCase().includes(search.toLowerCase())), [collection, group, search]);
  const scheduled = filtered.filter(channel => getPrograms(channel).length > 0);
  const visible = scheduled.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);
  useEffect(() => { setPage(value => Math.min(value, Math.max(0, Math.ceil(scheduled.length / PAGE_SIZE) - 1))); }, [scheduled.length]);
  useEffect(() => { setPage(0); }, [search, group, onlyFavorites, channels]);
  return <main className="epg-browser"><div className="catalog-toolbar"><div><span className="eyebrow">On your channels</span><h1>Program guide</h1><p>{scheduled.length.toLocaleString()} channels with schedules{loading ? ' · Loading schedules…' : ''}</p></div>
    <div className="guide-filters"><button className={`btn ${onlyFavorites ? 'btn-primary' : 'btn-secondary'}`} aria-pressed={onlyFavorites} onClick={() => { setOnlyFavorites(value => !value); setGroup(''); }}>Favorites</button><input aria-label="Search guide channels" placeholder="Search channels…" value={search} onChange={event => setSearch(event.target.value)} /><CategoryPicker groups={groups} value={group} onChange={setGroup} /></div></div>
    <div className="epg-rows">{visible.map(channel => { const programs = getPrograms(channel).slice(0, 3); return <section className="epg-channel-row" key={channel.url}><button className="epg-channel-button" onClick={() => onSelect(channel)}>{channel.logo && <img src={channel.logo} alt="" loading="lazy" />}<strong>{channel.name}</strong><small>{channel.group}</small><span>▶ Watch live</span></button><div className="epg-schedule">{programs.map((program, index) => <article key={`${program.start}-${index}`}><span>{program.label} · {program.timeRange}</span><strong>{program.title}</strong>{program.label === 'Now' && <div className="watch-progress"><i style={{ width: `${program.progress}%` }} /></div>}</article>)}</div></section>; })}</div>
    {!visible.length && <div className="home-empty">{loading ? 'Looking for available schedules...' : onlyFavorites ? 'No favorite channels with available schedules. Try another category.' : 'No available schedules found. Try another category.'}</div>}
    {scheduled.length > PAGE_SIZE && <div className="vod-pagination"><button disabled={page === 0} onClick={() => setPage(value => value - 1)}>Previous</button><span>Page {page + 1} of {Math.ceil(scheduled.length / PAGE_SIZE)}</span><button disabled={(page + 1) * PAGE_SIZE >= scheduled.length} onClick={() => setPage(value => value + 1)}>Next</button></div>}
  </main>;
}
