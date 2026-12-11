// Provider epochs and XMLTV offsets identify an instant; display uses the OS zone.
export function parseGuideDate(value, timestamp, timeZone) {
  if (timestamp !== undefined && timestamp !== null && timestamp !== '' && Number.isFinite(Number(timestamp))) {
    return new Date(Number(timestamp) * 1000);
  }
  const raw = String(value || '');
  const xml = raw.match(/^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(?:\s*([+-]\d{4}))?$/);
  if (xml) {
    const [, y, m, d, h, min, sec, offset] = xml;
    return new Date(`${y}-${m}-${d}T${h}:${min}:${sec}${offset ? `${offset.slice(0,3)}:${offset.slice(3)}` : 'Z'}`);
  }
  const wall = raw.match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})$/);
  if (wall && timeZone) {
    try {
      const [, y, m, d, h, min, sec] = wall.map(Number);
      const target = Date.UTC(y, m - 1, d, h, min, sec);
      const formatter = new Intl.DateTimeFormat('en-US', {timeZone, year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'});
      let instant = target;
      for (let i = 0; i < 3; i++) {
        const parts = Object.fromEntries(formatter.formatToParts(new Date(instant)).map(p => [p.type,p.value]));
        const rendered = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute, +parts.second);
        instant += target - rendered;
      }
      return new Date(instant);
    } catch { /* Missing or invalid provider zone: preserve the local-time fallback. */ }
  }
  return raw ? new Date(raw.replace(' ', 'T')) : new Date(NaN);
}
export const formatGuideTime = date => date.toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'});
export const validProgram = (program, now) => Number.isFinite(program.startDate.getTime()) && Number.isFinite(program.stopDate.getTime()) && program.stopDate > program.startDate && program.stopDate > now && typeof program.title === 'string' && program.title.trim() && program.title.trim() !== 'N/A';
