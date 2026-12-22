import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { configured } from './api';
import { Header } from './components';
import { Host } from './Host';
import { Play } from './Play';
import { Display } from './Display';
import './style.css';
import './student.css';
import './projection.css';

function App() {
  const [hash, setHash] = useState(location.hash);
  useEffect(() => {
    const sync = () => setHash(location.hash);
    window.addEventListener('hashchange', sync);
    return () => window.removeEventListener('hashchange', sync);
  }, []);
  const [path, search] = hash.slice(1).split('?', 2);
  const params = new URLSearchParams(search);
  if (['/play', '/host', '/display'].includes(path) && !configured) {
    return <><Header /><main className="center-layout"><section className="panel entry">
      <h1>連線設定未完成</h1><p>請按專案 README 設定 Supabase，再重新建置 LHQuizBuzz。</p>
      <a href="#/" className="button">返回首頁</a>
    </section></main></>;
  }
  switch (path) {
    case '/play': return <Play key={search} initialCode={params.get('code') ?? ''} />;
    case '/host': return <Host />;
    case '/display': return <Display key={search} gameId={params.get('game') ?? ''} displayKey={params.get('key') ?? ''} />;
    default: return <Landing />;
  }
}

function Landing() {
  return <><Header /><main className="layout landing">
    <section className="hero">
      <div className="hero-copy">
        <p className="eyebrow">搶答比賽</p>
        <h1>LH<span>Quiz</span>Buzz</h1>
        <div className="controls"><a className="button primary" href="#/play">加入比賽 <span aria-hidden="true">↗</span></a>
          <a className="button" href="#/host">主持登入</a></div>
      </div>
      <div className="hero-art" aria-hidden="true">
        <div className="signal-ring"></div><div className="signal-ring"></div><div className="signal-ring"></div>
        <div className="signal-core"><img src={import.meta.env.BASE_URL + 'school-crest.png'} alt="" /></div>
      </div>
    </section>
  </main></>;
}

createRoot(document.getElementById('root')!).render(<App />);

