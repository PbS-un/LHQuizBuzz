import { useEffect, useRef, useState } from 'react';
import { client } from './api';
import type { Role, StateRow } from './api';

export function useGame(role: Role, gameId: string) {
  const [row, setRow] = useState<StateRow | null>(null);
  const [live, setLive] = useState(false);
  const refresh = useRef<() => Promise<void>>(async () => {});

  useEffect(() => {
    let active = true;
    let subscribed = false;
    let loading = false;
    let lastSync = 0;
    let retryRefresh = false;
    const accept = (incoming: StateRow) => {
      if (!active) return;
      lastSync = Date.now();
      setLive(subscribed);
      setRow(current => current?.game_id === gameId && current.version >= incoming.version ? current : incoming);
    };
    const db = client(role);
    const fetchState = async () => {
      if (!active) return;
      if (loading) {
        retryRefresh = true;
        return;
      }
      loading = true;
      try {
        const { data, error } = await db.from('quiz_state').select('*').eq('game_id', gameId).maybeSingle();
        if (data && !error) accept(data as StateRow);
        else if (active) {
          lastSync = 0;
          setLive(false);
        }
      } catch {
        if (active) {
          lastSync = 0;
          setLive(false);
        }
      } finally {
        loading = false;
        if (retryRefresh && active) {
          retryRefresh = false;
          void fetchState();
        }
      }
    };
    refresh.current = fetchState;
    const channel = db.channel('quiz-state-' + gameId)
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'quiz_state', filter: 'game_id=eq.' + gameId },
        event => accept(event.new as StateRow))
      .subscribe(status => {
        if (!active) return;
        subscribed = status === 'SUBSCRIBED';
        setLive(false);
        if (subscribed) void fetchState();
      });

    const offline = () => {
      lastSync = 0;
      setLive(false);
    };
    window.addEventListener('online', fetchState);
    window.addEventListener('offline', offline);
    const timer = window.setInterval(() => {
      if (!subscribed || Date.now() - lastSync > 6500) void fetchState();
    }, 3500);
    void fetchState();
    return () => {
      active = false;
      window.clearInterval(timer);
      window.removeEventListener('online', fetchState);
      window.removeEventListener('offline', offline);
      void db.removeChannel(channel);
    };
  }, [gameId, role]);

  return { state: row?.game_id === gameId ? row.snapshot : null, live, refresh: () => refresh.current() };
}

