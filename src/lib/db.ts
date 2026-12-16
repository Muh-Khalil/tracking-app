// IndexedDB storage (on the phone only). Stores: sessions, points, activities, recordings.
import { openDB, type DBSchema, type IDBPDatabase } from 'idb';

export interface Session { id: string; start: number; end?: number; demo?: boolean }
export interface GpsPoint {
  id?: number; sessionId: string; ts: number;
  lat: number; lon: number; accuracy: number; speed: number | null;
  slat: number; slon: number;       // Kalman-smoothed position
}
export interface ActivitySegment {
  id?: number; sessionId: string; start: number; end: number;
  label: string; conf: number; n: number; // n = windows merged into this segment
}
export interface RecordingChunk {
  id?: number; sessionId: string; ts: number; label: string;
  samples: number[][]; // rows of [t_ms, ax, ay, az, gx, gy, gz] at 50 Hz (g, rad/s)
}

interface MTDB extends DBSchema {
  sessions: { key: string; value: Session; indexes: { start: number } };
  points: { key: number; value: GpsPoint; indexes: { ts: number; sessionId: string } };
  activities: { key: number; value: ActivitySegment; indexes: { start: number } };
  recordings: { key: number; value: RecordingChunk; indexes: { ts: number } };
}

let dbp: Promise<IDBPDatabase<MTDB>> | null = null;
export function db() {
  if (!dbp) dbp = openDB<MTDB>('trackapp', 1, {
    upgrade(d) {
      d.createObjectStore('sessions', { keyPath: 'id' }).createIndex('start', 'start');
      const p = d.createObjectStore('points', { keyPath: 'id', autoIncrement: true });
      p.createIndex('ts', 'ts'); p.createIndex('sessionId', 'sessionId');
      d.createObjectStore('activities', { keyPath: 'id', autoIncrement: true }).createIndex('start', 'start');
      d.createObjectStore('recordings', { keyPath: 'id', autoIncrement: true }).createIndex('ts', 'ts');
    },
  });
  return dbp;
}

export async function putSession(s: Session) { await (await db()).put('sessions', s); }
export async function addPoint(p: GpsPoint) { return (await db()).add('points', p); }
export async function addActivity(a: ActivitySegment) { return (await db()).add('activities', a); }
export async function putActivity(a: ActivitySegment) { return (await db()).put('activities', a); }
export async function addRecording(r: RecordingChunk) { return (await db()).add('recordings', r); }

export async function pointsBetween(from: number, to: number) {
  return (await db()).getAllFromIndex('points', 'ts', IDBKeyRange.bound(from, to));
}
export async function activitiesBetween(from: number, to: number) {
  // segments that start before `to` and end after `from`
  const all = await (await db()).getAllFromIndex('activities', 'start', IDBKeyRange.upperBound(to));
  return all.filter((a) => a.end >= from);
}
export async function sessionsBetween(from: number, to: number) {
  const all = await (await db()).getAllFromIndex('sessions', 'start', IDBKeyRange.upperBound(to));
  return all.filter((s) => (s.end ?? Date.now()) >= from);
}

export async function counts() {
  const d = await db();
  const [sessions, points, activities, recordings] = await Promise.all([
    d.count('sessions'), d.count('points'), d.count('activities'), d.count('recordings'),
  ]);
  return { sessions, points, activities, recordings };
}

export async function dumpAll() {
  const d = await db();
  const [sessions, points, activities, recordings] = await Promise.all([
    d.getAll('sessions'), d.getAll('points'), d.getAll('activities'), d.getAll('recordings'),
  ]);
  return { sessions, points, activities, recordings };
}

export async function clearAll(stores: ('sessions' | 'points' | 'activities' | 'recordings')[] = ['sessions', 'points', 'activities', 'recordings']) {
  const d = await db();
  await Promise.all(stores.map((s) => d.clear(s)));
}

/** Days (local yyyy-mm-dd) that have at least one GPS point, newest first. */
export async function daysWithData(): Promise<string[]> {
  const d = await db();
  const set = new Set<string>();
  let cur = await d.transaction('points').store.index('ts').openCursor(null, 'prev');
  while (cur) { set.add(localDay(cur.value.ts)); cur = await cur.continue(); }
  return [...set];
}

export function localDay(ts: number) {
  const d = new Date(ts);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
export function dayRange(day: string): [number, number] {
  const [y, m, dd] = day.split('-').map(Number);
  const start = new Date(y, m - 1, dd).getTime();
  return [start, new Date(y, m - 1, dd + 1).getTime() - 1];
}
