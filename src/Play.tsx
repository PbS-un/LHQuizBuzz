import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { describeError, guest, rpc } from './api';
import type { TeamSession } from './api';
import { Header, Message, QuestionCard, Scores, Status, Winner } from './components';
import { useGame } from './useGame';

export function Play({ initialCode }: { initialCode: string }) {
  const [code, setCode] = useState(initialCode || localStorage.getItem('lhquizbuzz-last-room') || '');
  const [name, setName] = useState('');
  const [session, setSession] = useState<TeamSession | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function enter(roomCode: string, teamName: string) {
    await guest('play');
    const joined = await rpc<TeamSession>('play', 'quiz_join', { p_code: roomCode, p_name: teamName });
    localStorage.setItem('lhquizbuzz-last-room', roomCode);
    setSession(joined);
  }

  useEffect(() => {
    const stored = localStorage.getItem('lhquizbuzz-last-room');
    if (!stored || (initialCode && stored !== initialCode)) return;
    setBusy(true);
    void enter(stored, '').catch(() => {}).finally(() => setBusy(false));
  }, [initialCode]);

  async function join(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      await enter(code.trim().toUpperCase(), name.trim());
    } catch (reason) {
      setError(describeError(reason));
    } finally {
      setBusy(false);
    }
  }

  return <div className="player-screen">
    {session ? <PlayGame session={session} leave={() => {
      localStorage.removeItem('lhquizbuzz-last-room');
      setSession(null);
    }} /> : <>
      <Header role="學生搶答端" />
      <main className="center-layout">
        <form className="panel entry" onSubmit={join}>
          <img className="brand-mark" src={import.meta.env.BASE_URL + 'school-crest.png'} alt="" />
          <h1>加入比賽</h1>
          <label>房間碼<input value={code} autoCapitalize="characters" autoComplete="off" maxLength={8}
            pattern="[A-Fa-f0-9]{8}" onChange={event => setCode(event.target.value.toUpperCase())} required /></label>
          <label>隊名<input value={name} onChange={event => setName(event.target.value)} maxLength={30} required /></label>
          <Message error={error} />
          <button className="primary" type="submit" disabled={busy}>{busy ? '加入中…' : '加入房間'}</button>
        </form>
      </main>
    </>}
  </div>;
}

function PlayGame({ session, leave }: { session: TeamSession; leave: () => void }) {
  const { state, live, refresh } = useGame('play', session.gameId);
  const [pending, setPending] = useState('');
  const [notice, setNotice] = useState<{ round: string; text: string } | null>(null);

  useEffect(() => {
    const heartbeat = () => void rpc('play', 'quiz_heartbeat', { p_game: session.gameId }).catch(() => {});
    heartbeat();
    window.addEventListener('focus', heartbeat);
    const timer = window.setInterval(heartbeat, 12000);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', heartbeat);
    };
  }, [session.gameId]);

  if (!state) return <>
    <Header role="學生搶答端" />
    <main className="center-layout"><p role="status">正在載入比賽…</p>
      <button onClick={leave}>返回入場</button>
    </main>
  </>;

  const team = state.teams.find(item => item.id === session.teamId);
  const round = state.questionNo + ':' + state.roundNo;
  const eligible = !state.excluded.includes(session.teamId);
  const canBuzz = live && state.phase === 'open' && eligible && Boolean(state.roundKey) && pending !== round;

  async function buzz() {
    if (!canBuzz || !state) return;
    setPending(round);
    setNotice(null);
    try {
      const won = await rpc<boolean>('play', 'quiz_buzz', {
        p_game: session.gameId, p_question: state.questionNo, p_round: state.roundNo, p_key: state.roundKey,
      });
      setNotice({ round, text: won ? '你隊取得作答權，請口頭回答。' : '本次未取得作答權。' });
    } catch (error) {
      setNotice({ round, text: describeError(error) });
    } finally {
      void refresh();
      setPending(current => current === round ? '' : current);
    }
  }

  const question = state.phase === 'finished' ? null : state.question;
  const status = <Status phase={state.phase} live={live} />;

  return <>
    <Header role="學生搶答端">
      <div className="player-score">
        <strong>{team?.score ?? 0}</strong><span>分</span>
      </div>
    </Header>
    <main className={'player layout' + (question ? ' player-active' : '')}>
      <div className="game-header">
        <div><p className="eyebrow">{team?.name}</p><h1>{state.title}</h1></div>
        {!question && status}
      </div>
      {question && <div className="player-stage">
        <div className="player-round">
          <QuestionCard question={question} number={state.questionNo} status={status} />
          <Winner state={state} />
        </div>
        <div className="buzzer-wrap" data-ready={canBuzz}>
          <div className="buzzer-socket">
            <button className="buzzer" onPointerDown={buzz} disabled={!canBuzz}>
              {pending === round ? '送出中' : '搶答'}
            </button>
          </div>
          <div className="buzzer-feedback">
            {!eligible ? <p role="status">你隊本題已答錯，下一題可再搶。</p> :
              notice?.round === round && <p role="status">{notice.text}</p>}
          </div>
        </div>
      </div>}
      {state.phase === 'finished' ? <Scores teams={state.teams} final /> :
        !question && <section className="panel waiting"><h2>等待主持出題</h2><p>以伺服器最先受理的有效請求為準。</p></section>}
      {['lobby', 'finished'].includes(state.phase) && <button className="text-button" onClick={leave}>返回入場</button>}
    </main>
  </>;
}

