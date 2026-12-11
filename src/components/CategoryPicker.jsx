import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
export default function CategoryPicker({ groups, value, onChange, allLabel = 'All categories' }) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const ref = useRef(null);
  const id = useId();
  const matches = useMemo(() => groups.filter(([name]) => name.toLowerCase().includes(search.trim().toLowerCase())), [groups, search]);
  useEffect(() => {
    const close = event => { if (!ref.current?.contains(event.target)) setOpen(false); };
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  }, []);
  const choose = next => { onChange(next); setOpen(false); setSearch(''); ref.current?.querySelector('button')?.focus(); };
  return <div className="category-picker" ref={ref} onKeyDown={event => { if (event.key === 'Escape') { setOpen(false); ref.current?.querySelector('button')?.focus(); } }}>
    <button className="category-trigger" aria-label="Category" aria-expanded={open} aria-controls={id} onClick={() => { setOpen(!open); setSearch(''); }} title={value || allLabel}><span>{value || allLabel}</span><span>⌄</span></button>
    {open && <div className="category-popover" id={id}>
      <input autoFocus aria-label="Search categories" placeholder="Search categories…" value={search} onChange={event => setSearch(event.target.value)} />
      <div className="category-options"><button aria-pressed={!value} onClick={() => choose('')}>{allLabel}</button>
        {matches.map(([name, count]) => <button key={name} aria-pressed={name === value} onClick={() => choose(name)}><span>{name}</span>{count != null && <small>{count.toLocaleString()}</small>}</button>)}
        {!matches.length && <p>No matching categories</p>}
      </div>
    </div>}
  </div>;
}
