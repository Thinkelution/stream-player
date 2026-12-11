import React, { useEffect, useMemo, useState } from 'react';
import CategoryPicker from './CategoryPicker';
import { getFavoriteKeys } from '../channelHistory';
import { parseGuideDate, formatGuideTime } from '../epgTime';
const PAGE_SIZE = 48;
const HALF_HOUR = 30 * 60 * 1000;
const HOUR_WIDTH = 200;
export function timelinePlacement(start, stop, origin, end) {
  const left = Math.max(Number(start), origin);
  const right = Math.min(Number(stop), end);
  return right > left ? { left: (left - origin) / 3600000 * HOUR_WIDTH, width: (right - left) / 3600000 * HOUR_WIDTH } : null;
}
export default function EPGBrowser({ channels, favorites, getPrograms, loading = false, onSelect }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const timer = setInterval(() => setNow(Date.now()), 60000); return () => clearInterval(timer); }, []);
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
  const origin = Math.floor(now / HALF_HOUR) * HALF_HOUR;
  const rows = visible.map(channel => ({ channel, programs: getPrograms(channel).map(program => ({ ...program,
    startDate: program.startDate || parseGuideDate(program.start, program.startTimestamp, program.timeZone),
    stopDate: program.stopDate || parseGuideDate(program.stop, program.stopTimestamp, program.timeZone),
  })) }));
  const latestStop = Math.max(origin + 6 * 3600000, ...rows.flatMap(row => row.programs.map(program => Number(program.stopDate)).filter(Number.isFinite)));
  const end = Math.min(origin + 24 * 3600000, Math.ceil(latestStop / HALF_HOUR) * HALF_HOUR);
  const timelineWidth = (end - origin) / 3600000 * HOUR_WIDTH;
  const ticks = Array.from({ length: Math.ceil((end - origin) / HALF_HOUR) }, (_, index) => origin + index * HALF_HOUR);
  useEffect(() => { setPage(value => Math.min(value, Math.max(0, Math.ceil(scheduled.length / PAGE_SIZE) - 1))); }, [scheduled.length]);
  useEffect(() => { setPage(0); }, [search, group, onlyFavorites, channels]);
  return <main className="epg-browser"><div className="catalog-toolbar"><div><span className="eyebrow">On your channels</span><h1>Program guide</h1><p>{scheduled.length.toLocaleString()} channels with schedules{loading ? ' · Loading schedules…' : ''}</p></div>
    <div className="guide-filters"><button className={`btn ${onlyFavorites ? 'btn-primary' : 'btn-secondary'}`} aria-pressed={onlyFavorites} onClick={() => { setOnlyFavorites(value => !value); setGroup(''); }}>Favorites</button><input aria-label="Search guide channels" placeholder="Search channels…" value={search} onChange={event => setSearch(event.target.value)} /><CategoryPicker groups={groups} value={group} onChange={setGroup} /></div></div>
    {!!visible.length && <div className="epg-timeline-scroll" tabIndex={0} aria-label="Program guide timeline" style={{ '--timeline-width': `${timelineWidth}px` }}>
      <div className="epg-timeline-grid">
        <div className="epg-time-header"><div className="epg-channel-heading">Channels <small>{new Date(now).toLocaleDateString([], { month: 'short', day: 'numeric' })}</small></div><div className="epg-time-ruler">{ticks.map(tick => <time key={tick} style={{ left: `${(tick - origin) / 3600000 * HOUR_WIDTH}px` }} dateTime={new Date(tick).toISOString()}>{formatGuideTime(new Date(tick))}</time>)}<span className="epg-now-label" style={{ left: `${(now - origin) / 3600000 * HOUR_WIDTH}px` }}>Now</span></div></div>
        <div className="epg-rows">{rows.map(({channel, programs}) => <section className="epg-channel-row" key={channel.url}>
          <button className="epg-channel-button" onClick={() => onSelect(channel)} title={`${channel.name} · ${channel.group || 'Live TV'}`} aria-label={`Watch ${channel.name}`}>
            {channel.logo ? <img src={channel.logo} alt="" loading="lazy" /> : <span className="epg-logo-placeholder" aria-hidden="true">TV</span>}<strong>{channel.name}</strong>
          </button>
          <div className="epg-schedule">{programs.map((program, index) => { const placement = timelinePlacement(program.startDate, program.stopDate, origin, end); if (!placement) return null;
            return <article className={`epg-program ${Number(program.startDate) <= now && Number(program.stopDate) > now ? 'is-current' : ''}`} key={`${program.start}-${index}`} style={{ left: `${placement.left}px`, width: `${placement.width}px` }} tabIndex={0} title={`${program.title} · ${formatGuideTime(program.startDate)}–${formatGuideTime(program.stopDate)}${program.description ? `\n${program.description}` : ''}`}><strong>{program.title}</strong></article>;
          })}<i className="epg-now-line" aria-hidden="true" style={{ left: `${(now - origin) / 3600000 * HOUR_WIDTH}px` }} /></div>
        </section>)}</div>
      </div>
    </div>}
    {!visible.length && <div className="home-empty">{loading ? 'Looking for available schedules...' : onlyFavorites ? 'No favorite channels with available schedules. Try another category.' : 'No available schedules found. Try another category.'}</div>}
    {scheduled.length > PAGE_SIZE && <div className="vod-pagination"><button disabled={page === 0} onClick={() => setPage(value => value - 1)}>Previous</button><span>Page {page + 1} of {Math.ceil(scheduled.length / PAGE_SIZE)}</span><button disabled={(page + 1) * PAGE_SIZE >= scheduled.length} onClick={() => setPage(value => value + 1)}>Next</button></div>}
  </main>;
}
