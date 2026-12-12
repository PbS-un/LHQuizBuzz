import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { createClient } from '@supabase/supabase-js';

const { TEST_SUPABASE_URL, TEST_SUPABASE_KEY, TEST_HOST_EMAIL, TEST_HOST_PASSWORD } = process.env;
if (!TEST_SUPABASE_URL || !TEST_SUPABASE_KEY || !TEST_HOST_EMAIL || !TEST_HOST_PASSWORD) {
  throw new Error('請設定 TEST_SUPABASE_URL、TEST_SUPABASE_KEY、TEST_HOST_EMAIL、TEST_HOST_PASSWORD。');
}
const makeClient = () => createClient(TEST_SUPABASE_URL, TEST_SUPABASE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
});
async function checked(call) {
  const result = await call;
  if (result.error) throw new Error(result.error.message);
  return result.data;
}

const host = makeClient();
await checked(host.auth.signInWithPassword({ email: TEST_HOST_EMAIL, password: TEST_HOST_PASSWORD }));
const existing = await checked(host.rpc('quiz_host_session'));
if (existing && existing.phase !== 'finished') throw new Error('測試需要沒有進行中比賽的環境。');
const { gameId, displayKey } = await checked(host.rpc('quiz_create', { p_title: 'LHQuizBuzz 併發驗收' }));
const teams = Array.from({ length: 30 }, makeClient);
const watcher = makeClient();
const control = action => checked(host.rpc('quiz_control', { p_game: gameId, p_operation: randomUUID(), p_action: action }));
const state = (client = host) => checked(client.from('quiz_state').select('*').eq('game_id', gameId).single());
const elapsed = [];
const versions = new Set();

try {
  const { snapshot: { code } } = await state();
  await Promise.all(teams.map(async (client, index) => {
    await checked(client.auth.signInAnonymously());
    await checked(client.rpc('quiz_join', { p_code: code, p_name: '隊伍 ' + (index + 1) }));
  }));
  await checked(watcher.auth.signInAnonymously());
  await checked(watcher.rpc('quiz_view', { p_game: gameId, p_key: displayKey }));
  await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('Realtime subscription timed out')), 10000);
    watcher.channel('load-' + gameId)
      .on('postgres_changes', { schema: 'public', table: 'quiz_state', event: 'UPDATE', filter: 'game_id=eq.' + gameId },
        event => versions.add(event.new.version))
      .subscribe(status => {
        if (status === 'SUBSCRIBED') { clearTimeout(timeout); resolve(); }
      });
  });
  const questions = Array.from({ length: 100 }, (_, index) => ({ prompt: '測試題 ' + (index + 1), options: ['A', 'B'] }));
  await checked(host.rpc('quiz_upload', { p_game: gameId, p_questions: questions }));
  for (let index = 0; index < questions.length; index++) {
    await control('next');
    await control('open');
    const open = await state();
    const { questionNo, roundNo, roundKey } = open.snapshot;
    const start = performance.now();
    const results = await Promise.all(teams.map(client => checked(client.rpc('quiz_buzz', {
      p_game: gameId, p_question: questionNo, p_round: roundNo, p_key: roundKey,
    }))));
    elapsed.push(performance.now() - start);
    assert.equal(results.filter(Boolean).length, 1, 'Round ' + (index + 1));
    const won = await state(watcher);
    assert.equal(won.version, open.version + 1);
    assert.equal(won.snapshot.phase, 'locked');
    assert.ok(won.snapshot.winnerId);
    for (let wait = 0; !versions.has(won.version) && wait < 100; wait++) {
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    assert.ok(versions.has(won.version), 'Realtime missed committed result in round ' + (index + 1));
    await control('correct');
  }
  elapsed.sort((a, b) => a - b);
  console.log('30 teams × 100 rounds passed; exactly one winner and one published winning state per round.');
  console.log('All 30 requests settled, p95: ' + Math.round(elapsed[94]) + ' ms.');
} finally {
  await watcher.removeAllChannels();
  await control('finish');
}

