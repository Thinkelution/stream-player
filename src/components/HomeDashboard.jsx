import React from 'react';
import Icon from './Icon';
const timeLabel = value => { const minutes = Math.floor(value / 60); return minutes >= 60 ? `${Math.floor(minutes / 60)}h ${minutes % 60}m` : minutes ? `${minutes}m` : `${Math.floor(value)}s`; };
function WatchCard({ entry, onResume, onRemove }) {
  const { channel, position, duration, completed } = entry;
  return <article className="history-item"><button className="home-watch-card" onClick={() => onResume(entry)}>
    <div className="home-watch-art">{channel.logo ? <img src={channel.logo} alt="" loading="lazy" /> : <span>{channel.name.charAt(0)}</span>}<b>{completed ? '↻ Watch again' : `▶ Resume at ${timeLabel(position)}`}</b></div>
    <div className="watch-progress"><i style={{ width: `${Math.min(100, position / duration * 100)}%` }} /></div>
    <strong>{channel.name}</strong><span>{channel.contentType === 'series' ? `S${channel.season || '—'} · E${channel.episodeNumber || '—'} · ${channel.episodeTitle || ''}` : 'Movie'}</span>
    <small>{completed ? 'Finished' : `${timeLabel(Math.max(0, duration - position))} remaining`}</small>
  </button><button className="history-remove" onClick={() => onRemove(entry)} aria-label={`Remove ${channel.name} from watch history`} title="Remove from watch history"><Icon name="close" size={16} /></button></article>;
}
export default function HomeDashboard({ progress, recentChannels, onResume, onRemoveProgress, onRemoveLive, onSelect, onNavigate, configured, onSetup, loading }) {
  const continuing = progress.filter(entry => !entry.completed).slice(0, 12);
  const finished = progress.filter(entry => entry.completed).slice(0, 8);
  return <main className="home-dashboard">
    <div className="home-heading"><span className="eyebrow">Made for your next watch</span><h1>Welcome back.</h1><p>{configured ? 'Pick up where you left off, or find something new.' : 'Connect your playlist once. Your library and watch history live here.'}</p></div>
    {!configured ? <section className="home-setup"><h2>Your collection starts here</h2><p>Add an M3U playlist or connect your Xtream account.</p><button className="btn btn-primary" onClick={onSetup}>Add a source</button></section> : <>
      <div className="home-shortcuts">{[['library','Live TV','Back to your channels','◉'],['movie','Movies','Find your next movie','▶'],['series','Series','One more episode','▤']].map(([view,title,subtitle,icon]) => <button key={view} onClick={() => onNavigate(view)}><b>{icon}</b><div><strong>{title}</strong><span>{subtitle}</span></div><span>→</span></button>)}</div>
      <section className="home-section"><div className="shelf-heading"><h2>Continue watching</h2><span>Movies & series</span></div>
        {continuing.length ? <div className="home-watch-rail">{continuing.map(entry => <WatchCard key={entry.key} entry={entry} onResume={onResume} onRemove={onRemoveProgress} />)}</div> : <div className="home-empty">Start a movie or episode. Your place will be saved automatically.</div>}
      </section>
      <section className="home-section"><div className="shelf-heading"><h2>Recently watched · Live TV</h2><button className="text-action" onClick={() => onNavigate('library')}>Browse channels →</button></div>
        {recentChannels.length ? <div className="home-live-grid">{recentChannels.slice(0, 8).map(channel => <article className="history-item home-live-item" key={channel.url}><button className="home-live-card" onClick={() => onSelect(channel)}>{channel.logo ? <img src={channel.logo} alt="" loading="lazy" /> : <b>◉</b>}<div><strong>{channel.name}</strong><span>{channel.group}</span></div><small>LIVE</small></button><button className="history-remove" onClick={() => onRemoveLive(channel)} aria-label={`Remove ${channel.name} from recently watched`} title="Remove from recently watched"><Icon name="close" size={14} /></button></article>)}</div> : <div className="home-empty">Your recently played live channels will appear here.{loading && ' Your library is loading…'}</div>}
      </section>
      {finished.length > 0 && <section className="home-section"><div className="shelf-heading"><h2>Recently finished</h2><span>Movies & series</span></div><div className="home-watch-rail">{finished.map(entry => <WatchCard key={entry.key} entry={entry} onResume={onResume} onRemove={onRemoveProgress} />)}</div></section>}
    </>}
  </main>;
}
