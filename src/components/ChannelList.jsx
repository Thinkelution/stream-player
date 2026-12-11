import React, { useState, useMemo, useEffect, useCallback, useRef } from 'react';

import CategoryPicker from './CategoryPicker';
import Icon from './Icon';

const EMPTY_CHANNELS = [];
const ROW_HEIGHT = 58;
const OVERSCAN = 8;

const typeLabel = (type) => {
  if ((type || 'live') === 'movie') return 'Movie';
  if (type === 'series') return 'Series';
  return 'Live';
};

function ChannelList({ channels, selectedChannel, onSelect, favorites, onToggleFavorite, loading, onRemoveRecent, recentChannels = EMPTY_CHANNELS, getFavoriteKeys, getCurrentProgramTitle, onVisibleChannelsChange }) {
  const [searchTerm, setSearchTerm] = useState('');
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(0);
  const [selectedGroup, setSelectedGroup] = useState('');
  const [selectedType, setSelectedType] = useState('all');
  const [collection, setCollection] = useState('all');
  const channelsRef = useRef(null);

  const getChannelKey = useCallback((channel) => `${channel.name}|${channel.group}|${channel.contentType || 'live'}|${channel.streamId || channel.seriesId || channel.url}`, []);
  const getKeysForFavorite = useCallback((channel) => getFavoriteKeys?.(channel) || [getChannelKey(channel), `${channel.name}|${channel.group}|${channel.url}`], [getFavoriteKeys, getChannelKey]);
  const favoriteSet = useMemo(() => new Set(favorites), [favorites]);
  const isFavorite = (channel) => getKeysForFavorite(channel).some((key) => favoriteSet.has(key));

  const sourceChannels = collection === 'recent' ? recentChannels : channels;
  const groups = useMemo(() => {
    const counts = new Map();
    sourceChannels.forEach(ch => {
      if (selectedType !== 'all' && (ch.contentType || 'live') !== selectedType) return;
      if (collection === 'favorites' && !getKeysForFavorite(ch).some(key => favoriteSet.has(key))) return;
      const group = ch.group || 'Other';
      counts.set(group, (counts.get(group) || 0) + 1);
    });
    return [...counts.entries()].sort(([a], [b]) => a.localeCompare(b));
  }, [sourceChannels, selectedType, collection, getKeysForFavorite, favoriteSet]);

  const indexedChannels = useMemo(() => {
    return sourceChannels.map((channel) => ({
      channel,
      key: getChannelKey(channel),
      searchText: [channel.name, channel.group, channel.contentType || 'live'].filter(Boolean).join(' ').toLowerCase(),
    }));
  }, [sourceChannels, getChannelKey]);

  const filtered = useMemo(() => {
    const terms = searchTerm.trim().toLowerCase().split(/\s+/).filter(Boolean);

    return indexedChannels.filter(({ channel: ch, searchText }) => {
      const matchesSearch = terms.length === 0 || terms.every((term) => searchText.includes(term));
      const matchesType = selectedType === 'all' || (ch.contentType || 'live') === selectedType;
      const matchesGroup = !selectedGroup || (ch.group || 'Other') === selectedGroup;
      const matchesCollection = collection !== 'favorites' || getKeysForFavorite(ch).some(key => favoriteSet.has(key));
      return matchesSearch && matchesType && matchesGroup && matchesCollection;
    }).map(({ channel }) => channel);
  }, [indexedChannels, collection, searchTerm, selectedGroup, selectedType, favoriteSet, getKeysForFavorite]);

  useEffect(() => {
    setScrollTop(0);
    if (channelsRef.current) channelsRef.current.scrollTop = 0;
  }, [searchTerm, selectedGroup, selectedType, collection]);


  useEffect(() => {
    if (selectedGroup && !groups.some(([group]) => group === selectedGroup)) setSelectedGroup('');
  }, [groups, selectedGroup]);


  useEffect(() => {
    const typePrefix = selectedType === 'all' ? '' : `${typeLabel(selectedType)} · `;
    const groupName = selectedGroup || (collection === 'recent' ? 'Recently viewed' : collection === 'favorites' ? 'Favorites' : 'All channels');
    onVisibleChannelsChange?.(filtered, `${typePrefix}${groupName}`);
  }, [filtered, selectedGroup, selectedType, collection, onVisibleChannelsChange]);

  useEffect(() => {
    const node = channelsRef.current;
    if (!node) return undefined;
    const measure = () => setViewportHeight(node.clientHeight);
    measure();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  const virtualRows = useMemo(() => {
    const visibleCount = Math.ceil((viewportHeight || 1) / ROW_HEIGHT);
    const startIndex = Math.max(0, Math.min(filtered.length - visibleCount, Math.floor(scrollTop / ROW_HEIGHT) - OVERSCAN));
    const endIndex = Math.min(filtered.length, startIndex + visibleCount + OVERSCAN * 2);

    return {
      startIndex,
      rows: filtered.slice(startIndex, endIndex),
      topPad: startIndex * ROW_HEIGHT,
      bottomPad: Math.max(0, (filtered.length - endIndex) * ROW_HEIGHT),
    };
  }, [filtered, scrollTop, viewportHeight]);

  const typeCounts = useMemo(() => channels.reduce((counts, channel) => {
    const type = channel.contentType || 'live';
    counts[type] = (counts[type] || 0) + 1;
    return counts;
  }, { live: 0, movie: 0, series: 0 }), [channels]);

  const typeFilters = [
    ['all', `All ${channels.length}`],
    ['live', `Live ${typeCounts.live || 0}`],
    ['movie', `Movies ${typeCounts.movie || 0}`],
    ['series', `Series ${typeCounts.series || 0}`],
  ].filter(([type, label]) => type === 'all' || !label.endsWith(' 0'));

  const searchPlaceholder = useMemo(() => {
    if (selectedGroup) return `Search ${selectedGroup}`;
    if (collection === 'recent') return 'Search Recently viewed';
    if (collection === 'favorites') return 'Search Favorites';
    if (selectedType === 'live') return 'Search Live';
    if (selectedType === 'movie') return 'Search Movies';
    if (selectedType === 'series') return 'Search Series';
    return 'Search All';
  }, [selectedGroup, selectedType, collection]);

  return (
    <div className="channel-list">
      <div className="sidebar-header">
        <div>
          <h2>Library</h2>
          <p>{filtered.length} showing</p>
        </div>
        {loading && <span className="mini-spinner" aria-label="Loading channels" />}
      </div>

      <div className="type-filter">
        {typeFilters.map(([type, label]) => (
          <button
            key={type}
            className={`type-btn ${selectedType === type ? 'active' : ''}`}
            onClick={() => {
              setSelectedType(type);
              setSelectedGroup('');
            }}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="search-box">
        <input
          type="text"
          placeholder={searchPlaceholder}
          value={searchTerm}
          onChange={(e) => setSearchTerm(e.target.value)}
        />
      </div>

      <div className="group-filter" aria-label="Channel collections">
        {[['all', 'All'], ['favorites', 'Favorites'], ['recent', 'Recently viewed']].map(([value, label]) => (
          <button key={value} className={`group-btn ${collection === value ? 'active' : ''}`}
            aria-pressed={collection === value}
            onClick={() => { setCollection(value); setSelectedGroup(''); if (value === 'recent') setSelectedType('all'); }}>
            {label}
          </button>
        ))}
      </div>
      <div className="category-filter"><span>Category</span><CategoryPicker groups={groups} value={selectedGroup} onChange={setSelectedGroup} allLabel={`All categories (${groups.reduce((total, [, count]) => total + count, 0)})`} /></div>

      <div
        className="channels"
        onScroll={(event) => setScrollTop(event.currentTarget.scrollTop)}
        ref={channelsRef}
      >
        {loading && channels.length === 0 ? (
          <div className="channel-list-loading">
            <div className="skeleton-row" />
            <div className="skeleton-row" />
            <div className="skeleton-row short" />
          </div>
        ) : filtered.length > 0 ? (
          <>
            {virtualRows.topPad > 0 && <div style={{ height: virtualRows.topPad }} />}
            {virtualRows.rows.map((channel) => {
              const currentProgramTitle = getCurrentProgramTitle?.(channel) || '';
              return (
              <div
                key={getChannelKey(channel)}
                className={`channel-item ${selectedChannel && getChannelKey(selectedChannel) === getChannelKey(channel) ? 'active' : ''}`}
                role="button"
                tabIndex={0}
                onKeyDown={event => {
                  if (event.target === event.currentTarget && ['Enter', ' '].includes(event.key)) {
                    event.preventDefault(); onSelect(channel);
                  }
                }}
                onClick={() => onSelect(channel)}
              >
                <div className="channel-logo-frame">
                  {channel.logo ? <img src={channel.logo} alt="" /> : <span>{channel.name.charAt(0)}</span>}
                </div>
                <div className="channel-copy">
                  <span className="channel-name">{channel.name}</span>
                  <span className="channel-group"><b>{typeLabel(channel.contentType)}</b> · {channel.group}</span>
                  {currentProgramTitle && <span className="channel-program">{currentProgramTitle}</span>}
                </div>
                {collection === 'recent' && onRemoveRecent && <button className="icon-control" aria-label={`Remove ${channel.name} from recently watched`} title="Remove from recently watched" onClick={event => { event.stopPropagation(); onRemoveRecent(channel); }}><Icon name="close" size={16} /></button>}
                <button
                  className={`favorite-btn ${isFavorite(channel) ? 'active' : ''}`}
                  onClick={(event) => {
                    event.stopPropagation();
                    onToggleFavorite(channel);
                  }}
                  title={isFavorite(channel) ? 'Remove from favorites' : 'Add to favorites'}
                  aria-label={isFavorite(channel) ? 'Remove from favorites' : 'Add to favorites'}
                >
                  {isFavorite(channel) ? '★' : '☆'}
                </button>
              </div>
              );
            })}
            {virtualRows.bottomPad > 0 && <div style={{ height: virtualRows.bottomPad }} />}
          </>
        ) : (
          <div className="empty-list">
            <strong>{collection === 'recent' && !recentChannels.length ? 'No recently viewed channels' : 'No channels found'}</strong>
            <span>{collection === 'recent' && !recentChannels.length ? 'Play a live channel and it will appear here.' : 'Try a different search or category.'}</span>
          </div>
        )}
      </div>
    </div>
  );
}

export default ChannelList;
