import { createClient } from '@supabase/supabase-js';

export type Role = 'host' | 'play' | 'display';
export type Phase = 'lobby' | 'reading' | 'open' | 'locked' | 'retry' | 'resolved' | 'finished';
export type Action = 'next' | 'open' | 'stop' | 'skip' | 'correct' | 'wrong' | 'plus' | 'minus' | 'undo' | 'finish';
export type Question = { prompt: string; options: string[] };
export type Team = { id: string; name: string; score: number };
export type HostSession = { gameId: string; displayKey: string; phase: Phase };
export type TeamSession = { gameId: string; teamId: string };
export type Snapshot = {
  title: string; code: string; phase: Phase;
  questionNo: number; questionCount: number; roundNo: number; roundKey: string | null;
  question: Question | null; winnerId: string | null;
  verdict: 'correct' | 'wrong' | null; excluded: string[]; teams: Team[]; canUndo: boolean;
};
export type StateRow = { game_id: string; version: number; snapshot: Snapshot };

const url = import.meta.env.VITE_SUPABASE_URL;
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;
export const configured = Boolean(url?.startsWith('https://') || url?.startsWith('http://')) && Boolean(key);

function makeClient(role: Role) {
  return createClient(url, key, {
    auth: { storageKey: 'lhquizbuzz-auth-' + role, detectSessionInUrl: false },
  });
}

const clients = new Map<Role, ReturnType<typeof makeClient>>();
export function client(role: Role) {
  const existing = clients.get(role);
  if (existing) return existing;
  if (!configured) throw new Error('not_configured');
  const next = makeClient(role);
  clients.set(role, next);
  return next;
}

export async function rpc<T>(role: Role, name: string, args?: Record<string, unknown>): Promise<T> {
  const { data, error } = await client(role).rpc(name, args as never);
  if (error) throw error;
  return data as T;
}

export async function guest(role: 'play' | 'display') {
  const auth = client(role).auth;
  const { data, error } = await auth.getSession();
  if (error) throw error;
  if (!data.session) {
    const signedIn = await auth.signInAnonymously();
    if (signedIn.error) throw signedIn.error;
  }
}

const errors: Record<string, string> = {
  host_required: '此帳號未獲主持權限。',
  room_missing: '找不到這個房間，請核對房間碼。',
  room_full: '這場比賽已達 30 隊上限。',
  team_exists: '這個隊名已被使用。',
  invalid_team: '請輸入 1 至 30 字的隊名。',
  invalid_title: '請輸入 1 至 80 字的比賽名稱。',
  active_game_exists: '已有一場比賽進行中，請先結束該場。',
  display_invalid: '投影連結無效，請向主持索取連結。',
  entry_closed: '比賽已開始，入場或匯入題目已關閉。',
  wrong_phase: '比賽狀態已變更，請依最新狀態操作。',
  no_next_question: '題單已到最後一題。',
  no_teams: '請先等候至少一隊入場。',
  no_eligible_teams: '本題已無隊伍可再次搶答。',
  no_score_to_undo: '目前沒有可撤銷的調分。',
  invalid_questions: '題單格式有誤，請重新檢查。',
  invalid_credentials: '主持帳號或密碼不正確。',
  over_request_rate_limit: '暫時無法登入，請稍後再試。',
  over_email_send_rate_limit: '登入請求過多，請稍後再試。',
  not_configured: '尚未設定 Supabase。請依 README 設定後重新建置。',
};

export function describeError(error: unknown) {
  if (typeof error === 'object' && error) {
    const details = error as { message?: string; code?: string };
    const known = errors[details.code ?? ''] ?? errors[details.message ?? ''];
    if (known) return known;
  }
  return '操作未能確認，請檢查網絡後再試。';
}

export function link(role: Role, params: Record<string, string> = {}) {
  const address = new URL(location.pathname, location.origin);
  const query = new URLSearchParams(params).toString();
  address.hash = '/' + role + (query ? '?' + query : '');
  return address.href;
}

