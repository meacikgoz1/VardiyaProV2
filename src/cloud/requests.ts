/**
 * Talepler (Faz 4): değişim talepleri, personelin izin/boş gün istekleri ve birime katılma istekleri.
 * Yetki tamamen RLS + RPC'lerde (003_v3_core.sql). Durum geçişleri:
 *   değişim:  personel ekler → karşı taraf respond_swap → yönetici approve_swap / reddeder
 *   izin:     personel `pending` ekler → yönetici `approved` / `rejected` yapar
 *   katılma:  join_unit_by_invite_code → yönetici approve_join_request / reddeder
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import type { LeaveRow } from './mapping';
import { CloudError } from './remote';

export interface RemoteSwap {
  id: string;
  unit_id: string;
  schedule_id: string;
  requester_member_id: string;
  counterpart_member_id: string;
  requester_date: string;
  counterpart_date: string | null;
  note: string;
  status: 'pending_counterpart' | 'pending_manager' | 'declined' | 'approved' | 'rejected' | 'cancelled';
  created_at: string;
}

export interface RemoteLeave extends LeaveRow {
  id: string;
  created_at: string;
}

export interface JoinRequest {
  id: string;
  unit_id: string;
  member_id: string | null;
  display_name: string;
  status: 'pending' | 'approved' | 'rejected' | 'cancelled';
  created_at: string;
}

export interface Inbox {
  swaps: RemoteSwap[];
  leaves: RemoteLeave[];
  joins: JoinRequest[];
}

export const EMPTY_INBOX: Inbox = { swaps: [], leaves: [], joins: [] };

const SWAP_COLS = 'id, unit_id, schedule_id, requester_member_id, counterpart_member_id, requester_date, counterpart_date, note, status, created_at';
const OPEN_SWAP = ['pending_counterpart', 'pending_manager'];

function check<T>(res: { data: T; error: { message: string; code?: string } | null }): T {
  if (res.error) throw new CloudError(res.error.message, res.error.code);
  return res.data;
}

/** Yönetici: onay bekleyenler. Personel: kendisine gelen ve kendi açtığı açık talepler (RLS süzer). */
export async function loadInbox(db: SupabaseClient, unitId: string, manager: boolean): Promise<Inbox> {
  const swaps = check(
    await db.from('swap_requests').select(SWAP_COLS).eq('unit_id', unitId).in('status', OPEN_SWAP).order('created_at'),
  ) as RemoteSwap[];
  const leaves = check(
    await db
      .from('leave_requests')
      .select('id, unit_id, member_id, request_date, request_type, reason, status, created_at')
      .eq('unit_id', unitId)
      .eq('status', 'pending')
      .order('request_date'),
  ) as RemoteLeave[];
  const joins = manager
    ? (check(
        await db.from('unit_join_requests').select('id, unit_id, member_id, display_name, status, created_at').eq('unit_id', unitId).eq('status', 'pending').order('created_at'),
      ) as JoinRequest[])
    : [];
  return { swaps, leaves, joins };
}

/** Yönetici onayı: hücreler sunucuda atomik değişir, çizelge sürümü artar. Yeni sürümü döner. */
export async function approveSwap(db: SupabaseClient, id: string): Promise<number> {
  return check(await db.rpc('approve_swap', { p_swap_id: id })) as number;
}

/** Yönetici reddi veya talep sahibinin iptali (yalnızca durum sütunu yazılabilir). */
export async function closeSwap(db: SupabaseClient, id: string, status: 'rejected' | 'cancelled'): Promise<void> {
  const rows = check(await db.from('swap_requests').update({ status }).eq('id', id).select('id')) as { id: string }[];
  if (!rows.length) throw new CloudError('not permitted', '42501');
}

/** Karşı tarafın yanıtı. */
export async function respondSwap(db: SupabaseClient, id: string, accept: boolean): Promise<string> {
  return check(await db.rpc('respond_swap', { p_swap_id: id, p_accept: accept })) as string;
}

/** Personel: kendi üye satırı adına değişim talebi (yayınlanmış ay, aynı ay içindeki günler). */
export async function createSwap(
  db: SupabaseClient,
  req: { unit_id: string; schedule_id: string; requester_member_id: string; counterpart_member_id: string; requester_date: string; counterpart_date: string | null; note?: string },
): Promise<void> {
  check(await db.from('swap_requests').insert({ ...req, note: req.note ?? '' }));
}

export async function decideLeave(db: SupabaseClient, id: string, approve: boolean): Promise<void> {
  const rows = check(
    await db.from('leave_requests').update({ status: approve ? 'approved' : 'rejected' }).eq('id', id).select('id'),
  ) as { id: string }[];
  if (!rows.length) throw new CloudError('not permitted', '42501');
}

/** Personel: kendi adına bekleyen izin / boş gün isteği. */
export async function createLeaveRequests(
  db: SupabaseClient,
  rows: { unit_id: string; member_id: string; request_date: string; request_type: 'annual_leave' | 'off_request'; reason?: string }[],
): Promise<void> {
  if (rows.length) check(await db.from('leave_requests').insert(rows.map((r) => ({ ...r, reason: r.reason ?? '', status: 'pending' }))));
}

export async function approveJoin(db: SupabaseClient, id: string): Promise<string> {
  return check(await db.rpc('approve_join_request', { p_request_id: id })) as string;
}

export async function rejectJoin(db: SupabaseClient, id: string): Promise<void> {
  const rows = check(await db.from('unit_join_requests').update({ status: 'rejected' }).eq('id', id).select('id')) as { id: string }[];
  if (!rows.length) throw new CloudError('not permitted', '42501');
}

/** Davet koduyla katılma isteği (isteğe bağlı: kendine ait olduğunu düşündüğü isim satırı). */
export async function requestJoin(db: SupabaseClient, code: string, displayName: string, memberId: string | null = null) {
  const rows = check(
    await db.rpc('join_unit_by_invite_code', { p_invite_code: code, p_member_id: memberId, p_display_name: displayName }),
  ) as { request_id: string | null; unit_name: string; status: string }[];
  return rows[0] ?? null;
}

export async function inviteCode(db: SupabaseClient, unitId: string): Promise<string | null> {
  const rows = check(await db.from('unit_invites').select('code').eq('unit_id', unitId)) as { code: string }[];
  return rows[0]?.code ?? null;
}

/** Kullanıcının yönetici onayı bekleyen katılma isteği var mı. */
export async function myPendingJoin(db: SupabaseClient, uid: string): Promise<boolean> {
  const rows = check(await db.from('unit_join_requests').select('id').eq('user_id', uid).eq('status', 'pending').limit(1)) as { id: string }[];
  return rows.length > 0;
}
