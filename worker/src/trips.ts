// Trips, members and expenses in D1 (specs/trip-split.md).
import {
  createTripSchema, patchTripSchema, expenseInputSchema, computeShares, randomId, randomKey, viewKeyFor, sha256Hex, constantTimeEqual, isEcb, LIMITS,
  type ExpenseInput,
} from '@pocket/shared';
import { HttpError, type Env } from './env';
import { bearer, nowIso } from './util';
import { ecbRate } from './rates';

export interface TripRow {
  id: string;
  name: string;
  place: string;
  settle_currency: string;
  default_currency: string;
  edit_key_hash: string;
  view_key_hash: string;
  created_at: string;
  last_changed_at: string;
  version: number;
}

export interface MemberRow {
  id: string;
  name: string;
  aliases: string[];
  ord: number;
}

export type Role = 'edit' | 'view';

export async function loadTrip(env: Env, id: string): Promise<TripRow> {
  if (!/^[a-z2-7]{16}$/.test(id)) throw new HttpError(404, 'not_found');
  const t = await env.DB.prepare('SELECT * FROM trips WHERE id = ?').bind(id).first<TripRow>();
  if (!t) throw new HttpError(404, 'not_found');
  return t;
}

export async function authTrip(env: Env, req: Request, id: string, need: Role): Promise<{ trip: TripRow; role: Role }> {
  const trip = await loadTrip(env, id);
  const key = bearer(req);
  if (!key) throw new HttpError(401, 'no_key');
  const h = await sha256Hex(key);
  if (constantTimeEqual(h, trip.edit_key_hash)) return { trip, role: 'edit' };
  if (constantTimeEqual(h, trip.view_key_hash)) {
    if (need === 'edit') throw new HttpError(403, 'view_only', 'This link can only view the trip.');
    return { trip, role: 'view' };
  }
  throw new HttpError(401, 'bad_key');
}

export async function loadMembers(env: Env, tripId: string): Promise<MemberRow[]> {
  const r = await env.DB.prepare('SELECT id, name, aliases, ord FROM members WHERE trip_id = ? ORDER BY ord').bind(tripId).all<{ id: string; name: string; aliases: string; ord: number }>();
  return r.results.map((m) => ({ ...m, aliases: JSON.parse(m.aliases) }));
}

interface ExpenseRow {
  id: string;
  kind: string;
  date: string;
  description: string;
  payer_id: string;
  amount_minor: number;
  currency: string;
  rate: string;
  rate_date: string;
  rate_source: string;
  rate_entered_by: string | null;
  settle_minor: number;
  split_mode: string;
  split: string;
  shares: string;
  source: string;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
  version: number;
}

function expenseOut(e: ExpenseRow) {
  const { split, shares, ...rest } = e;
  return { ...rest, split: JSON.parse(split), shares_minor: JSON.parse(shares) };
}

function deleteOn(t: TripRow): string {
  return new Date(Date.parse(t.last_changed_at) + 365 * 86400000).toISOString().slice(0, 10);
}

export async function getTrip(env: Env, req: Request, id: string) {
  const { trip, role } = await authTrip(env, req, id, 'view');
  const members = await loadMembers(env, id);
  const cutoff = new Date(Date.now() - 30 * 86400000).toISOString();
  const ex = await env.DB.prepare('SELECT * FROM expenses WHERE trip_id = ? AND (deleted_at IS NULL OR deleted_at > ?) ORDER BY date DESC, created_at DESC').bind(id, cutoff).all<ExpenseRow>();
  return {
    trip: {
      id: trip.id, name: trip.name, place: trip.place, settle_currency: trip.settle_currency, default_currency: trip.default_currency,
      created_at: trip.created_at, last_changed_at: trip.last_changed_at, version: trip.version, delete_on: deleteOn(trip),
    },
    members: members.map(({ id: mid, name, aliases }) => ({ id: mid, name, aliases })),
    expenses: ex.results.map(expenseOut),
    role,
  };
}

function checkMembers(members: { id: string; name: string }[]): void {
  const ids = new Set<string>();
  const names = new Set<string>();
  for (const m of members) {
    if (ids.has(m.id)) throw new HttpError(400, 'duplicate_member_id');
    // Compare names the way a person reads them: full-width letters, invisible characters and case do not make a new name.
    const n = m.name.normalize('NFKC').replace(/\p{Cf}/gu, '').replace(/\s+/g, ' ').trim().toLowerCase();
    if (!n) throw new HttpError(400, 'invalid', 'A name is empty.');
    if (names.has(n)) throw new HttpError(400, 'duplicate_member_name', 'Two members have the same name.');
    ids.add(m.id);
    names.add(n);
  }
}

export async function createTrip(env: Env, body: unknown) {
  const p = createTripSchema.safeParse(body);
  if (!p.success) throw new HttpError(400, 'invalid', p.error.issues[0]?.message);
  const t = p.data;
  checkMembers(t.members);
  const id = randomId(16);
  const editKey = randomKey();
  const viewKey = await viewKeyFor(editKey);
  const now = nowIso();
  const stmts = [
    env.DB.prepare('INSERT INTO trips (id, name, place, settle_currency, default_currency, edit_key_hash, view_key_hash, created_at, last_changed_at, version) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1)').bind(
      id, t.name, t.place, t.settle_currency, t.default_currency, await sha256Hex(editKey), await sha256Hex(viewKey), now, now,
    ),
    ...t.members.map((m, i) => env.DB.prepare('INSERT INTO members (trip_id, id, name, aliases, ord) VALUES (?, ?, ?, ?, ?)').bind(id, m.id, m.name, JSON.stringify(m.aliases), i)),
  ];
  await env.DB.batch(stmts);
  return { id, edit_key: editKey, view_key: viewKey };
}

async function touch(env: Env, id: string): Promise<D1PreparedStatement> {
  return env.DB.prepare('UPDATE trips SET version = version + 1, last_changed_at = ? WHERE id = ?').bind(nowIso(), id);
}

export async function patchTrip(env: Env, req: Request, id: string, body: unknown) {
  const { trip } = await authTrip(env, req, id, 'edit');
  const p = patchTripSchema.safeParse(body);
  if (!p.success) throw new HttpError(400, 'invalid', p.error.issues[0]?.message);
  const b = p.data;
  if (b.version !== trip.version) throw new HttpError(409, 'conflict', 'Someone else changed this trip.');
  const stmts: D1PreparedStatement[] = [];
  const count = await env.DB.prepare('SELECT COUNT(*) AS n FROM expenses WHERE trip_id = ?').bind(id).first<{ n: number }>();
  if (b.settle_currency && b.settle_currency !== trip.settle_currency && (count?.n ?? 0) > 0) throw new HttpError(400, 'settle_fixed', 'The settle currency is fixed once costs exist.');
  stmts.push(
    env.DB.prepare('UPDATE trips SET name = ?, place = ?, default_currency = ?, settle_currency = ? WHERE id = ?').bind(
      b.name ?? trip.name, b.place ?? trip.place, b.default_currency ?? trip.default_currency, b.settle_currency ?? trip.settle_currency, id,
    ),
  );
  if (b.members) {
    checkMembers(b.members);
    const old = await loadMembers(env, id);
    const keep = new Set(b.members.map((m) => m.id));
    for (const m of old) {
      if (keep.has(m.id)) continue;
      const used = await env.DB.prepare("SELECT COUNT(*) AS n FROM expenses WHERE trip_id = ? AND (payer_id = ? OR split LIKE ? OR shares LIKE ?)")
        .bind(id, m.id, `%"${m.id}"%`, `%"${m.id}"%`)
        .first<{ n: number }>();
      if ((used?.n ?? 0) > 0) throw new HttpError(400, 'member_in_use', `${m.name} is part of a cost and cannot be removed.`);
    }
    stmts.push(env.DB.prepare('DELETE FROM members WHERE trip_id = ?').bind(id));
    b.members.forEach((m, i) => stmts.push(env.DB.prepare('INSERT INTO members (trip_id, id, name, aliases, ord) VALUES (?, ?, ?, ?, ?)').bind(id, m.id, m.name, JSON.stringify(m.aliases), i)));
  }
  // Claim the version first, so two edits made from the same version cannot both succeed.
  const claim = await env.DB.prepare('UPDATE trips SET version = version + 1, last_changed_at = ? WHERE id = ? AND version = ?').bind(nowIso(), id, b.version).run();
  if (!claim.meta.changes) throw new HttpError(409, 'conflict', 'Someone else changed this trip.');
  await env.DB.batch(stmts);
  return { ok: true };
}

export async function rotateKeys(env: Env, req: Request, id: string) {
  await authTrip(env, req, id, 'edit');
  const editKey = randomKey();
  const viewKey = await viewKeyFor(editKey);
  await env.DB.batch([
    env.DB.prepare('UPDATE trips SET edit_key_hash = ?, view_key_hash = ? WHERE id = ?').bind(await sha256Hex(editKey), await sha256Hex(viewKey), id),
    await touch(env, id),
  ]);
  return { id, edit_key: editKey, view_key: viewKey };
}

export async function deleteTrip(env: Env, req: Request, id: string, body: unknown) {
  const { trip } = await authTrip(env, req, id, 'edit');
  const raw = (body as { confirm_name?: unknown } | null)?.confirm_name;
  const name = typeof raw === 'string' ? raw : '';
  if (name.trim() !== trip.name) throw new HttpError(400, 'confirm_name', 'Type the trip name to delete it.');
  await env.DB.batch([
    env.DB.prepare('DELETE FROM expenses WHERE trip_id = ?').bind(id),
    env.DB.prepare('DELETE FROM members WHERE trip_id = ?').bind(id),
    env.DB.prepare('DELETE FROM trips WHERE id = ?').bind(id),
  ]);
  return { ok: true };
}

/** Recomputes everything the client sent and rejects any mismatch (architecture.md, server-side checks). */
async function validateExpense(env: Env, trip: TripRow, members: MemberRow[], e: ExpenseInput): Promise<void> {
  const ids = new Set(members.map((m) => m.id));
  if (!ids.has(e.payer_id)) throw new HttpError(400, 'unknown_member');
  for (const s of e.split) if (!ids.has(s.member_id)) throw new HttpError(400, 'unknown_member');
  for (const s of e.shares_minor) if (!ids.has(s.member_id)) throw new HttpError(400, 'unknown_member');
  if (e.kind === 'transfer') {
    if (e.currency !== trip.settle_currency || e.split_mode !== 'exact' || e.split.length !== 1 || e.split[0].member_id === e.payer_id) throw new HttpError(400, 'bad_transfer');
  }
  if (e.rate_source === 'same') {
    if (e.currency !== trip.settle_currency || e.rate !== '1') throw new HttpError(400, 'bad_rate');
  } else if (e.currency === trip.settle_currency) {
    throw new HttpError(400, 'bad_rate');
  } else if (e.rate_source === 'ecb') {
    if (!isEcb(e.currency) || !isEcb(trip.settle_currency)) throw new HttpError(400, 'bad_rate');
    const r = await ecbRate(env, e.date, e.currency, trip.settle_currency);
    if (r.rate !== e.rate || r.rate_date !== e.rate_date) throw new HttpError(400, 'rate_mismatch', 'The rate does not match the ECB rate for this date.');
  } else if (isEcb(e.currency) && isEcb(trip.settle_currency)) {
    throw new HttpError(400, 'bad_rate', 'Use the ECB rate for this currency.');
  }
  let res;
  try {
    res = computeShares({
      amount_minor: e.amount_minor, currency: e.currency, settle_currency: trip.settle_currency, rate: e.rate, split_mode: e.split_mode,
      split: e.split, member_order: members.map((m) => m.id),
    });
  } catch (err) {
    throw new HttpError(400, 'bad_split', (err as Error).message);
  }
  if (res.settle_minor !== e.settle_minor) throw new HttpError(400, 'settle_mismatch');
  const want = new Map(res.shares_minor.map((s) => [s.member_id, s.settle_minor]));
  const got = new Map(e.shares_minor.map((s) => [s.member_id, s.settle_minor]));
  if (got.size !== e.shares_minor.length || new Set(e.split.map((s) => s.member_id)).size !== e.split.length) throw new HttpError(400, 'duplicate_member');
  if (want.size !== got.size || [...want].some(([k, v]) => got.get(k) !== v)) throw new HttpError(400, 'shares_mismatch');
}

export async function addExpense(env: Env, req: Request, id: string, body: unknown) {
  const { trip } = await authTrip(env, req, id, 'edit');
  const p = expenseInputSchema.safeParse(body);
  if (!p.success) throw new HttpError(400, 'invalid', p.error.issues[0]?.message);
  const count = await env.DB.prepare('SELECT COUNT(*) AS n FROM expenses WHERE trip_id = ?').bind(id).first<{ n: number }>();
  if ((count?.n ?? 0) >= LIMITS.expenses) throw new HttpError(400, 'too_many_expenses', 'This trip has reached 1,000 costs.');
  const members = await loadMembers(env, id);
  await validateExpense(env, trip, members, p.data);
  const e = p.data;
  const eid = randomId(10);
  const now = nowIso();
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO expenses (trip_id, id, kind, date, description, payer_id, amount_minor, currency, rate, rate_date, rate_source, rate_entered_by, settle_minor, split_mode, split, shares, source, created_at, updated_at, version)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`,
    ).bind(id, eid, e.kind, e.date, e.description, e.payer_id, e.amount_minor, e.currency, e.rate, e.rate_date, e.rate_source, e.rate_entered_by ?? null, e.settle_minor, e.split_mode, JSON.stringify(e.split), JSON.stringify(e.shares_minor), e.source, now, now),
    await touch(env, id),
  ]);
  return { id: eid, version: 1 };
}

export async function updateExpense(env: Env, req: Request, id: string, eid: string, body: unknown) {
  const { trip } = await authTrip(env, req, id, 'edit');
  const p = expenseInputSchema.safeParse(body);
  if (!p.success) throw new HttpError(400, 'invalid', p.error.issues[0]?.message);
  const cur = await env.DB.prepare('SELECT version FROM expenses WHERE trip_id = ? AND id = ?').bind(id, eid).first<{ version: number }>();
  if (!cur) throw new HttpError(404, 'not_found');
  if (p.data.version !== cur.version) throw new HttpError(409, 'conflict', 'Someone else changed this. Reload to see their change.');
  const members = await loadMembers(env, id);
  await validateExpense(env, trip, members, p.data);
  const e = p.data;
  const r = await env.DB.prepare(
    `UPDATE expenses SET kind = ?, date = ?, description = ?, payer_id = ?, amount_minor = ?, currency = ?, rate = ?, rate_date = ?, rate_source = ?, rate_entered_by = ?, settle_minor = ?, split_mode = ?, split = ?, shares = ?, source = ?, updated_at = ?, version = version + 1
     WHERE trip_id = ? AND id = ? AND version = ?`,
  )
    .bind(e.kind, e.date, e.description, e.payer_id, e.amount_minor, e.currency, e.rate, e.rate_date, e.rate_source, e.rate_entered_by ?? null, e.settle_minor, e.split_mode, JSON.stringify(e.split), JSON.stringify(e.shares_minor), e.source, nowIso(), id, eid, cur.version)
    .run();
  if (!r.meta.changes) throw new HttpError(409, 'conflict', 'Someone else changed this. Reload to see their change.');
  await (await touch(env, id)).run();
  return { id: eid, version: cur.version + 1 };
}

export async function softDelete(env: Env, req: Request, id: string, eid: string, restore: boolean) {
  await authTrip(env, req, id, 'edit');
  const r = await env.DB.prepare(`UPDATE expenses SET deleted_at = ?, version = version + 1, updated_at = ? WHERE trip_id = ? AND id = ?`)
    .bind(restore ? null : nowIso(), nowIso(), id, eid)
    .run();
  if (!r.meta.changes) throw new HttpError(404, 'not_found');
  await (await touch(env, id)).run();
  return { ok: true };
}

export async function purge(env: Env): Promise<{ expenses: number; trips: number }> {
  const cut30 = new Date(Date.now() - 30 * 86400000).toISOString();
  const cut365 = new Date(Date.now() - 365 * 86400000).toISOString();
  const cut400 = new Date(Date.now() - 400 * 86400000).toISOString().slice(0, 10);
  const e = await env.DB.prepare('DELETE FROM expenses WHERE deleted_at IS NOT NULL AND deleted_at < ?').bind(cut30).run();
  const old = await env.DB.prepare('SELECT id FROM trips WHERE last_changed_at < ?').bind(cut365).all<{ id: string }>();
  for (const t of old.results) {
    await env.DB.batch([
      env.DB.prepare('DELETE FROM expenses WHERE trip_id = ?').bind(t.id),
      env.DB.prepare('DELETE FROM members WHERE trip_id = ?').bind(t.id),
      env.DB.prepare('DELETE FROM trips WHERE id = ?').bind(t.id),
    ]);
  }
  await env.DB.batch([
    env.DB.prepare('DELETE FROM usage_daily WHERE day < ?').bind(cut400),
    env.DB.prepare('DELETE FROM counts_daily WHERE day < ?').bind(cut400),
    env.DB.prepare('DELETE FROM limits_window WHERE window < ?').bind(new Date(Date.now() - 2 * 86400000).toISOString().slice(0, 13)),
  ]);
  return { expenses: e.meta.changes ?? 0, trips: old.results.length };
}
