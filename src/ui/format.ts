// French, human-friendly formatting (no dependency on the device's Intl support).
const DAYS = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];
const MONTHS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];

export function longDate(d: Date = new Date()): string {
  const s = `${DAYS[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]}`;
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** "2026-12-04" → "jeu." style short label for charts. */
export function shortDay(key: string): string {
  const [y, m, d] = key.split('-').map(Number);
  const date = new Date(y, m - 1, d);
  return DAYS[date.getDay()].slice(0, 3);
}

export function clock(ts: number): string {
  const d = new Date(ts);
  return `${d.getHours()}h${`${d.getMinutes()}`.padStart(2, '0')}`;
}

/** 452 → "7 h 32" */
export function duration(min: number): string {
  const m = Math.max(0, Math.round(min));
  const h = Math.floor(m / 60);
  const r = m % 60;
  if (h === 0) return `${r} min`;
  return r ? `${h} h ${`${r}`.padStart(2, '0')}` : `${h} h`;
}

export function ago(ts: number | null, now = Date.now()): string {
  if (!ts) return 'jamais';
  const min = Math.round((now - ts) / 60_000);
  if (min < 1) return 'à l’instant';
  if (min < 60) return `il y a ${min} min`;
  const h = Math.round(min / 60);
  if (h < 24) return `il y a ${h} h`;
  const d = Math.round(h / 24);
  return d === 1 ? 'hier' : `il y a ${d} jours`;
}

export const decimal = (x: number, digits = 1) => x.toFixed(digits).replace('.', ',');

export const signed = (x: number, digits = 1) => `${x > 0 ? '+' : x < 0 ? '−' : ''}${decimal(Math.abs(x), digits)}`;

export const thousands = (n: number) => `${Math.round(n)}`.replace(/\B(?=(\d{3})+(?!\d))/g, ' ');

export function stressLabel(v: number): string {
  if (v < 30) return 'Calme';
  if (v < 60) return 'Modéré';
  return 'Élevé';
}
