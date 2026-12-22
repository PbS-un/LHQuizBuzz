import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { client, describeError, link, rpc } from './api';
import type { Action, HostSession, Question } from './api';
import { Header, Message, QR, QuestionCard, Status, Winner } from './components';
import { useGame } from './useGame';
import { readWorkbook } from './workbook';

const hostAccounts = new Map([
  ['admin', 'admin@lhquizbuzz.test'],
  ['rebeccatai', 'rebeccatai@lhquizbuzz.test'],
]);

export function Host() {
  const [signedIn, setSignedIn] = useState(false);
  const [session, setSession] = useState<HostSession | null>(null);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [title, setTitle] = useState('搶答比賽');
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    void client('host').auth.getSession().then(async ({ data, error: authError }) => {
      if (authError) throw authError;
      if (!data.session) return;
      const previous = await rpc<HostSession | null>('host', 'quiz_host_session');
      if (active) { setSignedIn(true); setSession(previous); }
    }).catch(reason => {
      if (active) setError(describeError(reason));
    }).finally(() => { if (active) setBusy(false); });
    return () => { active = false; };
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      if (signedIn) {
        setSession(await rpc<HostSession>('host', 'quiz_create', { p_title: title.trim() }));
      } else {
        const email = hostAccounts.get(username.trim().toLowerCase());
        if (!email) throw new Error('invalid_credentials');
        const { error: authError } = await client('host').auth.signInWithPassword({ email, password });
        if (authError) throw authError;
        const previous = await rpc<HostSession | null>('host', 'quiz_host_session');
        setPassword('');
        setSession(previous);
        setSignedIn(true);
      }
    } catch (reason) {
      setError(describeError(reason));
    } finally {
      setBusy(false);
    }
  }

  async function signOut() {
    const { error: authError } = await client('host').auth.signOut({ scope: 'local' });
    if (authError) { setError(describeError(authError)); return; }
    setSession(null);
    setSignedIn(false);
    setError('');
  }

  return <><Header role="主持控制端" />
    {signedIn && session ? <Desk key={session.gameId} session={session} signOut={signOut}
      newGame={() => setSession(null)} globalError={error} /> :
      <main className="center-layout">
        <form className="panel entry" onSubmit={submit}>
          <span className="entry-icon" aria-hidden="true">⌘</span>
          <h1>{signedIn ? '建立比賽' : '主持登入'}</h1>
          {signedIn ? <label>比賽名稱<input value={title} onChange={event => setTitle(event.target.value)} maxLength={80} required /></label> :
            <>
              <label>帳號<input name="username" autoComplete="username" autoCapitalize="none" spellCheck={false}
                value={username} onChange={event => setUsername(event.target.value)} required /></label>
              <label>密碼<input name="password" type="password" autoComplete="current-password" value={password}
                onChange={event => setPassword(event.target.value)} required /></label>
            </>}
          <Message error={error} />
          <button type="submit" className="primary" disabled={busy}>{signedIn ? '建立房間' : '登入'}</button>
          {signedIn && <button type="button" className="text-button" onClick={signOut}>登出</button>}
        </form>
      </main>}
  </>;
}

type Command = { p_game: string; p_operation: string; p_action: Action; p_team: string | null };

function Desk({ session, signOut, newGame, globalError }: {
  session: HostSession; signOut: () => void; newGame: () => void; globalError: string;
}) {
  const { state, live, refresh } = useGame('host', session.gameId);
  const storageKey = 'lhquizbuzz-command-' + session.gameId;
  const [unconfirmed, setUnconfirmed] = useState<Command | null>(() => {
    try { return JSON.parse(sessionStorage.getItem(storageKey) ?? 'null') as Command | null; }
    catch { return null; }
  });
  const [online, setOnline] = useState<string[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');

  useEffect(() => {
    let active = true;
    const poll = () => void rpc<string[]>('host', 'quiz_online', { p_game: session.gameId })
      .then(result => { if (active) setOnline(result); })
      .catch(() => { if (active) setOnline(null); });
    poll();
    const timer = window.setInterval(poll, 8000);
    return () => { active = false; window.clearInterval(timer); };
  }, [session.gameId, state?.teams.length]);

  async function send(command: Command) {
    setBusy(true);
    setError('');
    setUnconfirmed(command);
    sessionStorage.setItem(storageKey, JSON.stringify(command));
    let clear = false;
    try {
      await rpc('host', 'quiz_control', command);
      clear = true;
    } catch (reason) {
      setError(describeError(reason));
      clear = typeof reason === 'object' && reason !== null && 'code' in reason && reason.code === 'P0001';
    } finally {
      if (clear) {
        setUnconfirmed(null);
        sessionStorage.removeItem(storageKey);
      }
      await refresh();
      setBusy(false);
    }
  }

  function run(action: Action, team: string | null = null) {
    if (busy || unconfirmed) return;
    if (action === 'finish' && !window.confirm('結束這場比賽並公布排名？')) return;
    void send({ p_game: session.gameId, p_operation: crypto.randomUUID(), p_action: action, p_team: team });
  }

  if (!state) return <main className="center-layout"><p role="status">正在載入比賽…</p>
    <button onClick={signOut}>登出</button><Message error={globalError} /></main>;

  const playLink = link('play', { code: state.code });
  const displayLink = link('display', { game: session.gameId, key: session.displayKey });
  const phase = state.phase;
  const blocked = busy || Boolean(unconfirmed) || !live;
  const next = state.questionNo < state.questionCount && (phase === 'retry' || phase === 'resolved');
  const ended = phase === 'finished';

  async function copyRoom() {
    try {
      await navigator.clipboard.writeText(playLink);
      setInfo('入場連結已複製');
    } catch {
      setInfo('可透過「開啟入場頁」複製網址。');
    }
  }

  return <main className="layout host">
    <div className="game-header">
      <div><Status phase={phase} live={live} /><h1>{state.title}</h1></div>
      <div className="controls">
        <a className="button" href={displayLink} target="_blank" rel="noopener">開啟投影 ↗</a>
        <button className="text-button" onClick={signOut}>登出</button>
      </div>
    </div>
    <Message error={error || globalError} />
    {unconfirmed && !busy && <div className="notice">
      上一項操作仍待確認。 <button disabled={!live} onClick={() => send(unconfirmed)}>重試確認</button>
    </div>}
    <div className="host-grid">
      <div className="stack">
        {phase === 'lobby' && <section className="panel invite">
          <div className="invite-text"><h2>隊伍入場</h2><strong className="room-code">{state.code}</strong>
            <div className="controls">
              <button onClick={copyRoom}>複製入場連結</button>
              <a className="text-button" href={playLink} target="_blank" rel="noopener">開啟入場頁 ↗</a>
            </div><span className="muted" role="status">{info}</span></div>
          <QR href={playLink} />
        </section>}
        {phase === 'lobby' && <Upload gameId={session.gameId} count={state.questionCount}
          blocked={blocked} refresh={refresh} />}
        {state.question && !ended && <QuestionCard question={state.question} number={state.questionNo} />}
        <section className="panel round-controls">
          <div className="panel-head"><h2>比賽控制</h2>
            <span className="muted">{state.questionNo} / {state.questionCount} 題</span>
          </div>
          <Winner state={state} />
          <div className="controls">
            {phase === 'lobby' && <button className="primary" disabled={blocked || !state.questionCount || !state.teams.length}
              onClick={() => run('next')}>顯示第一題</button>}
            {(phase === 'reading' || phase === 'retry') &&
              <button className="primary" disabled={blocked || state.excluded.length >= state.teams.length}
                onClick={() => run('open')}>{phase === 'retry' ? '重新開放' : '開放搶答'}</button>}
            {phase === 'open' && <button onClick={() => run('stop')} disabled={blocked}>停止搶答</button>}
            {phase === 'locked' && <><button className="primary" onClick={() => run('correct')} disabled={blocked}>答對</button>
              <button className="danger" onClick={() => run('wrong')} disabled={blocked}>答錯</button></>}
            {next && <button onClick={() => run('next')} disabled={blocked}>下一題</button>}
            {phase === 'reading' && <button onClick={() => run('skip')} disabled={blocked}>跳過本題</button>}
            {!ended && <button className="danger" onClick={() => run('finish')} disabled={blocked}>結束比賽</button>}
            {ended && <button className="primary" onClick={newGame}>建立新比賽</button>}
          </div>
          {phase === 'lobby' && (!state.questionCount || !state.teams.length) &&
            <p className="muted">載入題單並有至少一隊加入後，可以顯示第一題。</p>}
        </section>
      </div>
      <section className="panel host-scores">
        <div className="panel-head"><h2>隊伍與比分</h2><span className="muted">{state.teams.length} / 30 隊</span></div>
        {state.teams.length === 0 && <p className="muted">等待隊伍加入</p>}
        <ul>{state.teams.map(team => <li key={team.id}>
          <div className="team-name"><strong>{team.name}</strong>
            {!ended && <span className={'presence ' + (online?.includes(team.id) ? 'presence-on' : '')}>
              <i aria-hidden="true" />{online ? online.includes(team.id) ? '在線' : '離線' : '確認中'}
            </span>}
          </div><strong className="team-score">{team.score}</strong>
          {!ended && <div className="score-controls">
            <button disabled={blocked} onClick={() => run('minus', team.id)} aria-label={team.name + ' 扣 10 分'}>−10</button>
            <button disabled={blocked} onClick={() => run('plus', team.id)} aria-label={team.name + ' 加 10 分'}>+10</button>
          </div>}
        </li>)}</ul>
        {!ended && <button disabled={blocked || !state.canUndo} onClick={() => run('undo')}>撤銷最近一次調分</button>}
      </section>
    </div>
  </main>;
}

function Upload({ gameId, count, blocked, refresh }: {
  gameId: string; count: number; blocked: boolean; refresh: () => Promise<void>;
}) {
  const [questions, setQuestions] = useState<Question[]>([]);
  const [preview, setPreview] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');

  async function choose(file?: File) {
    if (!file) return;
    setError('');
    setInfo('');
    setQuestions([]);
    setPreview(0);
    setBusy(true);
    try {
      setQuestions(await readWorkbook(file));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '題單格式有誤。');
    } finally { setBusy(false); }
  }

  async function upload() {
    setBusy(true);
    setError('');
    try {
      const loaded = await rpc<number>('host', 'quiz_upload', { p_game: gameId, p_questions: questions });
      setInfo('已載入 ' + loaded + ' 題。');
      setQuestions([]);
      await refresh();
    } catch (reason) { setError(describeError(reason)); }
    finally { setBusy(false); }
  }

  return <section className="panel stack upload">
    <div className="panel-head"><h2>題目上傳</h2><span className="muted">已載入 {count} 題</span></div>
    <a className="text-button" href={import.meta.env.BASE_URL + 'LHQuizBuzz-template.xlsx'} download>下載 Excel 範本 ↓</a>
    <label className="file-label">選擇 Excel 題單
      <input type="file" accept=".xlsx" disabled={busy || blocked} onChange={event => {
        const file = event.target.files?.[0];
        event.target.value = '';
        void choose(file);
      }} />
    </label>
    <Message error={error} />
    {info && <p role="status">{info}</p>}
    {questions.length > 0 && <div className="stack">
      <QuestionCard question={questions[preview]} number={preview + 1} />
      <div className="controls">
        <button onClick={() => setPreview(preview - 1)} disabled={preview === 0}>上一題</button>
        <span className="muted">{preview + 1} / {questions.length}</span>
        <button onClick={() => setPreview(preview + 1)} disabled={preview === questions.length - 1}>下一題</button>
        <button className="primary" onClick={upload} disabled={busy || blocked}>載入 {questions.length} 題</button>
      </div>
    </div>}
  </section>;
}

