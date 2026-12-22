import { useEffect, useRef } from 'react';
import type { CSSProperties, ReactNode } from 'react';

import type { Phase, Question, Snapshot, Team } from './api';

export const phases: Record<Phase, string> = {
  lobby: '等候入場', reading: '讀題中', open: '搶答開放', locked: '作答中',
  retry: '等待主持重開', resolved: '本題結束', finished: '比賽結束',
};

export function Brand() {
  return <a className="brand" href="#/" aria-label="LHQuizBuzz 首頁">
    <img className="brand-mark" src={import.meta.env.BASE_URL + 'school-crest.png'} alt="" />
    <span>LH<span className="brand-accent">Quiz</span>Buzz</span>
  </a>;
}

export function Header({ role, children }: { role?: string; children?: ReactNode }) {
  const label = role && <span className="role-label">{role}</span>;
  return <header className="topbar">
    <Brand />
    {children ? <div className="topbar-tools">{label}{children}</div> : label}
  </header>;
}

export function Status({ phase, live }: { phase: Phase; live: boolean }) {
  return <span className={'status ' + (live && phase === 'open' ? 'status-open' : '')} role="status">
    <i aria-hidden="true" />{live ? phases[phase] : '同步中'}
  </span>;
}

export function Message({ error }: { error: string }) {
  return error ? <p className="notice" role="alert">{error}</p> : null;
}

export function QuestionCard({ question, number, status }: { question: Question; number?: number; status?: ReactNode }) {
  const compact = question.prompt.length > 120 || question.options.some(option => option.length > 55);
  const dense = question.prompt.length > 235 || question.options.some(option => option.length > 78);
  return <section className={'question-card' + (compact ? ' question-compact' : '') + (dense ? ' question-dense' : '')} aria-label="題目">
    <div className="question-meta">
      {number ? <span className="eyebrow">第 {number} 題</span> : null}
      {status}
    </div>
    <div className="question-main">
      <h2>{question.prompt}</h2>
      <ol className="options">
        {question.options.map((option, index) => <li key={index}>
          <span className="option-letter">{String.fromCharCode(65 + index)}</span><span>{option}</span>
        </li>)}
      </ol>
    </div>
  </section>;
}

export function Winner({ state }: { state: Snapshot }) {
  const name = state.teams.find(team => team.id === state.winnerId)?.name;
  if (!name) return null;
  const verdict = state.verdict === 'correct' ? '答對' : state.verdict === 'wrong' ? '答錯' : '取得作答權';
  return <div className={'winner ' + (state.verdict === 'wrong' ? 'winner-wrong' : '')} role="status">
    <span>{verdict}</span><strong>{name}</strong>
  </div>;
}

export function Scores({ teams, final = false, children }: { teams: Team[]; final?: boolean; children?: ReactNode }) {
  let rank = 0;
  return <section className={'panel scores' + (teams.length > 12 ? ' scores-dense' : '')} aria-label={final ? '最終排名' : '隊伍比分'}>
    <h2>{final ? '最終排名' : '隊伍比分'}</h2>
    {teams.length ? <ol>{teams.map((team, index) => {
      if (index === 0 || teams[index - 1].score !== team.score) rank = index + 1;
      const hue = Number.parseInt(team.id.slice(0, 8), 16) % 360;
      return <li key={team.id} style={{ '--team-hue': hue } as CSSProperties}>
        <span className="rank">{rank}</span><span className="score-team" title={team.name}>{team.name}</span><strong>{team.score}</strong>
      </li>;
    })}</ol> : <p className="muted">等待隊伍加入</p>}
    {children}
  </section>;
}

export function QR({ href }: { href: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    let active = true;
    void import('qrcode').then(({ default: QRCode }) => {
      if (active && canvas.current) return QRCode.toCanvas(canvas.current, href, { width: 224, margin: 3 });
    }).catch(() => {});
    return () => { active = false; };
  }, [href]);
  return <canvas className="qr" ref={canvas} role="img" aria-label="掃碼加入比賽" />;
}

