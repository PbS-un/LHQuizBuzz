import { useEffect, useRef, useState } from 'react';
import { describeError, guest, link, rpc } from './api';
import { Header, Message, QR, QuestionCard, Scores, Status, Winner } from './components';
import { useGame } from './useGame';

export function Display({ gameId, displayKey }: { gameId: string; displayKey: string }) {
  const [ready, setReady] = useState(false);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    if (!gameId || !displayKey) return;
    void guest('display')
      .then(() => rpc('display', 'quiz_view', { p_game: gameId, p_key: displayKey }))
      .then(() => { if (active) setReady(true); })
      .catch(reason => { if (active) setError(describeError(reason)); });
    return () => { active = false; };
  }, [gameId, displayKey, attempt]);

  if (ready) return <Projection gameId={gameId} />;
  return <div className="projection"><Header role="投影顯示端" /><main className="center-layout"><section className="panel entry">
    <h1>投影顯示端</h1>
    <p>{gameId && displayKey ? '正在連接比賽…' : '請開啟由主持分享的投影連結。'}</p>
    <Message error={error} />
    {error && <button type="button" onClick={() => { setError(''); setAttempt(value => value + 1); }}>重試</button>}
  </section></main></div>;
}

function Projection({ gameId }: { gameId: string }) {
  const { state, live } = useGame('display', gameId);
  const [sound, setSound] = useState(false);
  const audio = useRef<AudioContext | null>(null);
  const heard = useRef('');
  const eventKey = state?.phase === 'locked' ? state.questionNo + ':' + state.roundNo : '';

  useEffect(() => {
    if (!eventKey || heard.current === eventKey) return;
    heard.current = eventKey;
    const context = audio.current;
    if (!sound || !context || context.state !== 'running') return;
    const oscillator = context.createOscillator();
    const volume = context.createGain();
    oscillator.frequency.setValueAtTime(660, context.currentTime);
    oscillator.frequency.setValueAtTime(880, context.currentTime + 0.1);
    volume.gain.setValueAtTime(0.13, context.currentTime);
    volume.gain.exponentialRampToValueAtTime(0.001, context.currentTime + 0.35);
    oscillator.connect(volume);
    volume.connect(context.destination);
    oscillator.start();
    oscillator.stop(context.currentTime + 0.36);
  }, [eventKey, sound]);

  useEffect(() => () => { void audio.current?.close(); }, []);

  async function toggleSound() {
    if (sound) { setSound(false); return; }
    try {
      audio.current ??= new AudioContext();
      await audio.current.resume();
      setSound(true);
    } catch {
      setSound(false);
    }
  }

  const question = state?.phase !== 'finished' ? state?.question : null;

  return <div className="projection">
    <Header role="投影顯示端" />
    <main className="layout">
      {!state ? <p role="status">正在載入比賽…</p> : <>
        <div className="game-header">
          <div>{!question && <Status phase={state.phase} live={live} />}<h1>{state.title}</h1></div>
          <div className="projection-actions">
            <button type="button" onClick={toggleSound}>{sound ? '關閉音效' : '開啟音效'}</button>
            {document.fullscreenEnabled && <button type="button" onClick={() => {
              const action = document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen();
              void action.catch(() => {});
            }}>切換全螢幕</button>}
          </div>
        </div>
        <div className={'projection-grid ' + (state.phase === 'finished' ? 'projection-final' : '')}>
          {state.phase === 'lobby' && <section className="panel projection-code">
            <QR href={link('play', { code: state.code })} />
            <div><h2>掃碼加入比賽</h2><p>房間碼</p><strong>{state.code}</strong></div>
          </section>}
          {question && <div className="projection-question">
            <QuestionCard question={question} number={state.questionNo} status={<Status phase={state.phase} live={live} />} />
          </div>}
          <Scores teams={state.teams} final={state.phase === 'finished'}>
            {question && <Winner state={state} />}
          </Scores>
        </div>
      </>}
    </main>
  </div>;
}

