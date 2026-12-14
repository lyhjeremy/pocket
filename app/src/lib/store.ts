// What the device remembers: trips it has opened, "which one are you" per trip, and the interface language.

export interface SavedTrip {
  id: string;
  key: string;
  kind: 'edit' | 'view';
  name: string;
  opened_at: string;
}

const TRIPS = 'pocket.trips';
const ME = 'pocket.me.';
const LANG = 'pocket.lang';

function read<T>(k: string, fallback: T): T {
  try {
    const v = localStorage.getItem(k);
    return v ? (JSON.parse(v) as T) : fallback;
  } catch {
    return fallback;
  }
}

export function savedTrips(): SavedTrip[] {
  return read<SavedTrip[]>(TRIPS, []).sort((a, b) => b.opened_at.localeCompare(a.opened_at));
}

export function rememberTrip(t: Omit<SavedTrip, 'opened_at'>): void {
  const all = savedTrips();
  const old = all.find((x) => x.id === t.id);
  // Opening the view link on a device that can already edit keeps the edit key.
  const keep = old && old.kind === 'edit' && t.kind === 'view' ? old : t;
  const list = all.filter((x) => x.id !== t.id);
  list.unshift({ ...keep, name: t.name || old?.name || '', opened_at: new Date().toISOString() });
  localStorage.setItem(TRIPS, JSON.stringify(list.slice(0, 50)));
}

export function forgetTrip(id: string): void {
  localStorage.setItem(TRIPS, JSON.stringify(savedTrips().filter((x) => x.id !== id)));
  localStorage.removeItem(ME + id);
}

export function getMe(tripId: string): string | null {
  return localStorage.getItem(ME + tripId);
}

export function setMe(tripId: string, memberId: string): void {
  localStorage.setItem(ME + tripId, memberId);
}

export function savedLang(): string | null {
  return localStorage.getItem(LANG);
}

export function saveLang(l: string): void {
  localStorage.setItem(LANG, l);
}
