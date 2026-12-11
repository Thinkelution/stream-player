import React, { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import Icon from './Icon';
import CategoryPicker from './CategoryPicker';
const PAGE_SIZE = 48;
const keyFor = item => item.streamId || item.seriesId || item.url;
function Poster({ item, onSelect }) {
  return <button className="poster-card" onClick={() => onSelect(item)} title={item.name}>
    <div className="poster-art">
      <span className="poster-fallback">{item.name.charAt(0)}</span>
      {item.logo && <img src={item.logo} alt="" loading="lazy" onError={event => { event.currentTarget.style.display = 'none'; }} />}
      <span className="poster-play">{item.contentType === 'series' ? 'Explore episodes' : '▶ Watch movie'}</span>
    </div>
    <strong>{item.name}</strong><span>{item.group || 'Uncategorized'}</span>
  </button>;
}
function Shelf({ title, items, count, onSelect, onSeeAll }) {
  const rail = useRef(null);
  return <section className="catalog-shelf" aria-label={title}>
    <div className="shelf-heading"><h3>{title} <small>{count.toLocaleString()}</small></h3><div>
      <button className="text-action" onClick={onSeeAll}>View all</button>
      <button className="rail-arrow" aria-label={`Scroll ${title} left`} onClick={() => rail.current.scrollBy({ left: -rail.current.clientWidth * .8, behavior: 'smooth' })}>‹</button>
      <button className="rail-arrow" aria-label={`Scroll ${title} right`} onClick={() => rail.current.scrollBy({ left: rail.current.clientWidth * .8, behavior: 'smooth' })}>›</button>
    </div></div>
    <div className="poster-rail" ref={rail}>{items.slice(0, 12).map(item => <Poster key={keyFor(item)} item={item} onSelect={onSelect} />)}</div>
  </section>;
}
export default function VodBrowser({ type, channels, detail, loading, onSelect, onPlay, onBack, onRetry }) {
  const [search, setSearch] = useState('');
  const query = useDeferredValue(search.trim().toLowerCase());
  const [group, setGroup] = useState('');
  const [browseAll, setBrowseAll] = useState(false);
  const [page, setPage] = useState(0);
  const [season, setSeason] = useState('');
  const scrollRef = useRef(null);
  const catalog = useMemo(() => {
    const items = [], groups = new Map();
    channels.forEach(item => {
      if (item.contentType !== type) return;
      const entry = { item, text: item.name.toLowerCase() };
      items.push(entry);
      const category = item.group || 'Uncategorized';
      if (!groups.has(category)) groups.set(category, []);
      groups.get(category).push(entry);
    });
    return { items, groups };
  }, [channels, type]);
  const filtered = useMemo(() => {
    const entries = group ? catalog.groups.get(group) || [] : catalog.items;
    const terms = query.split(/\s+/).filter(Boolean);
    return terms.length ? entries.filter(entry => terms.every(term => entry.text.includes(term))) : entries;
  }, [catalog, group, query]);
  const seasons = useMemo(() => [...new Set((detail?.episodes || []).map(item => String(item.season)))], [detail]);
  useEffect(() => { setSearch(''); setGroup(''); setBrowseAll(false); }, [type]);
  useEffect(() => { setPage(0); }, [query, group, type, channels]);
  useEffect(() => { setSeason(seasons[0] || ''); }, [seasons]);
  useEffect(() => { if (scrollRef.current) scrollRef.current.scrollTop = 0; }, [page, group, browseAll, type, detail]);
  const showResults = Boolean(query || group || browseAll);
  const hero = catalog.items[0]?.item;
  const openCategory = category => { setGroup(category); setBrowseAll(true); setPage(0); };
  const title = type === 'movie' ? 'Movies' : 'Series';

  if (detail) return <section className="vod-browser series-detail" ref={scrollRef}>
    <button className="text-action" onClick={onBack}>← Back to series</button>
    <div className="series-banner">
      {detail.channel.logo && <img src={detail.channel.logo} alt="" />}
      <div><span className="eyebrow">Series · {detail.channel.group}</span><h2>{detail.channel.name}</h2><p>Find your next episode.</p></div>
    </div>
    {detail.loading && <p role="status">Loading seasons and episodes…</p>}
    {detail.error && <p role="alert">{detail.error} <button onClick={onRetry}>Retry</button></p>}
    {detail.episodes?.length > 0 && <>
      <div className="episode-heading"><h3>Episodes</h3><label>Season <select value={season} onChange={event => setSeason(event.target.value)}>
        {seasons.map(value => <option key={value} value={value}>Season {value}</option>)}
      </select></label></div>
      <div className="episode-list">{detail.episodes.filter(item => String(item.season) === season).map(item =>
        <button className="episode-card" key={item.url} onClick={() => onPlay(item)}>
          <b className="episode-number">{item.episodeNumber}</b><div><strong>Episode {item.episodeNumber}</strong><span>{item.episodeTitle}</span></div><span className="episode-play">▶</span>
        </button>)}</div>
    </>}
  </section>;

  return <section className="vod-browser catalog-dashboard" ref={scrollRef}>
    <div className="catalog-toolbar"><div><span className="eyebrow">Your collection</span><h2>{title}</h2><p>{catalog.items.length.toLocaleString()} titles{loading ? ' · Updating library…' : ''}</p></div>
      <div className="catalog-filters"><label className="catalog-search"><Icon name="search" /><input aria-label="Search titles" placeholder={`Search ${title.toLowerCase()}…`} value={search} onChange={event => setSearch(event.target.value)} /></label>
        <CategoryPicker groups={[...catalog.groups.entries()].map(([name, entries]) => [name, entries.length])} value={group} onChange={openCategory} />
      </div>
    </div>
    {showResults ? <>
      <div className="results-heading"><button className="text-action" onClick={() => { setSearch(''); setGroup(''); setBrowseAll(false); }}>← Discover {title.toLowerCase()}</button><span role="status">{filtered.length.toLocaleString()} titles{search.trim().toLowerCase() !== query ? ' · Searching…' : ''}</span></div>
      <div className="poster-grid">{filtered.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE).map(({ item }) => <Poster key={keyFor(item)} item={item} onSelect={onSelect} />)}</div>
      {!filtered.length && <div className="catalog-empty"><h3>No titles found</h3><p>Try another title or category.</p></div>}
      {filtered.length > PAGE_SIZE && <div className="vod-pagination"><button disabled={page === 0} onClick={() => setPage(value => value - 1)}>Previous</button><span>Page {page + 1} of {Math.ceil(filtered.length / PAGE_SIZE)}</span><button disabled={(page + 1) * PAGE_SIZE >= filtered.length} onClick={() => setPage(value => value + 1)}>Next</button></div>}
    </> : <>
      {hero && <section className="catalog-hero">
        <div><span className="eyebrow">From your library · {hero.group}</span><h3>{hero.name}</h3><p>{type === 'movie' ? 'Make tonight a movie night.' : 'A new story. One episode at a time.'}</p><button className="btn btn-primary" onClick={() => onSelect(hero)}>{type === 'movie' ? '▶ Watch movie' : 'Explore episodes'}</button><button className="btn btn-secondary" onClick={() => openCategory('')}>Browse all {title.toLowerCase()}</button></div>
        {hero.logo && <img src={hero.logo} alt="" onError={event => { event.currentTarget.style.visibility = 'hidden'; }} />}
      </section>}
      {[...catalog.groups.entries()].slice(0, 4).map(([category, entries]) => <Shelf key={category} title={category} items={entries.slice(0, 12).map(entry => entry.item)} count={entries.length} onSelect={onSelect} onSeeAll={() => openCategory(category)} />)}
      {!hero && <div className="catalog-empty"><h3>{loading ? `Loading ${title.toLowerCase()}…` : `No ${title.toLowerCase()} in this library yet`}</h3><p>{loading ? 'You can keep watching while your catalog loads.' : 'Your source’s titles will appear here when available.'}</p></div>}
    </>}
  </section>;
}
