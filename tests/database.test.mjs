import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';

const migration = new URL('../supabase/migrations/20261212000100_lhquizbuzz.sql', import.meta.url);

test('migration enforces room permissions, rounds, roster, and score transactions', async () => {
  const db = new PGlite();
  try {
    await db.exec([
      'create role anon; create role authenticated;',
      'create schema auth; create table auth.users (id uuid primary key);',
      "create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;",
      'grant usage on schema auth to authenticated;',
      'create publication supabase_realtime;',
    ].join('\n'));
    await db.exec(await readFile(migration, 'utf8'));
    const host = randomUUID();
    const secondHost = randomUUID();
    await db.query('insert into auth.users values ($1), ($2)', [host, secondHost]);
    await db.query('insert into quiz_private.hosts values ($1), ($2)', [host, secondHost]);
    const users = Array.from({ length: 31 }, () => randomUUID());
    const viewer = randomUUID();
    const outside = randomUUID();
    async function as(id, sql, args = []) {
      return db.transaction(async tx => {
        await tx.exec('set local role authenticated');
        await tx.query("select set_config('request.jwt.claim.sub', $1, true)", [id]);
        return (await tx.query(sql, args)).rows;
      });
    }
    const [{ game }] = await as(host, 'select public.quiz_create($1) as game', ['測試比賽']);
    const gameId = game.gameId;
    const state = async (id = host) => (await as(id, 'select * from public.quiz_state where game_id = $1', [gameId]))[0];
    const control = (action, team = null, operation = randomUUID(), id = host) =>
      as(id, 'select public.quiz_control($1, $2, $3, $4)', [gameId, operation, action, team]);
    const buzz = async (id, number, round, key) =>
      (await as(id, 'select public.quiz_buzz($1, $2, $3, $4) as won', [gameId, number, round, key]))[0].won;
    await assert.rejects(() => as(outside, 'select public.quiz_create($1)', ['假冒主持']), /host_required/);
    await assert.rejects(() => as(host, 'select public.quiz_create($1)', ['第二場']), /active_game_exists/);
    assert.equal(await state(outside), undefined);
    assert.equal(await state(secondHost), undefined);
    await assert.rejects(() => control('finish', null, randomUUID(), secondHost), /host_required/);
    await assert.rejects(() => as(outside, 'select public.quiz_view($1, $2)', [gameId, randomUUID()]), /display_invalid/);
    await as(viewer, 'select public.quiz_view($1, $2)', [gameId, game.displayKey]);
    assert.equal((await state(viewer)).snapshot.phase, 'lobby');
    await assert.rejects(() => as(viewer, 'select * from quiz_private.questions'), /permission denied/);
    await assert.rejects(() => control('finish', null, randomUUID(), viewer), /host_required/);
    await assert.rejects(() => as(viewer, 'update public.quiz_state set version = 500'), /permission denied/);

    const code = (await state()).snapshot.code;
    const join = async (id, name) =>
      (await as(id, 'select public.quiz_join($1, $2) as seat', [code, name]))[0].seat;
    const teams = [];
    for (let index = 0; index < 30; index++) teams.push(await join(users[index], '隊 ' + (index + 1)));
    assert.deepEqual(await join(users[0], ''), teams[0]);
    await assert.rejects(() => join(users[30], '候補隊'), /room_full/);
    const questions = [{ prompt: '第一題', options: ['A', 'B'] }, { prompt: '第二題', options: ['1', '2'] }];
    await as(host, 'select public.quiz_upload($1, $2)', [gameId, JSON.stringify(questions)]);
    await assert.rejects(() => as(host, 'select public.quiz_upload($1, $2)', [gameId, '[{"prompt":"invalid","options":null}]']), /invalid_questions/);
    assert.equal((await state(viewer)).snapshot.question, null);

    await control('next');
    assert.equal((await state(users[0])).snapshot.question.prompt, '第一題');
    assert.equal(await buzz(users[0], 1, 1, randomUUID()), false);
    await assert.rejects(() => join(users[30], '候補隊'), /entry_closed/);
    await control('open');
    const first = (await state()).snapshot;
    assert.equal(await buzz(viewer, 1, 1, first.roundKey), false);
    assert.equal(await buzz(users[0], 1, 1, randomUUID()), false);
    assert.equal(await buzz(users[0], 1, 1, first.roundKey), true);
    assert.equal(await buzz(users[1], 1, 1, first.roundKey), false);
    assert.equal(await buzz(users[0], 1, 1, first.roundKey), true);
    await control('wrong');
    const debit = randomUUID();
    await control('minus', teams[0].teamId, debit);
    await control('minus', teams[0].teamId, debit);
    assert.equal((await state(viewer)).snapshot.teams.find(team => team.id === teams[0].teamId).score, -10);
    await control('open');
    const second = (await state()).snapshot;
    assert.notEqual(first.roundKey, second.roundKey);
    assert.equal(await buzz(users[0], 1, 2, second.roundKey), false);
    assert.equal(await buzz(users[1], 1, 1, first.roundKey), false);
    assert.equal(await buzz(users[1], 1, 2, second.roundKey), true);
    await control('correct');
    await control('plus', teams[1].teamId);
    await control('undo');
    assert.equal((await state(viewer)).snapshot.teams.find(team => team.id === teams[1].teamId).score, 0);
    await control('next');
    assert.deepEqual((await state()).snapshot.excluded, []);
    assert.deepEqual((await state(viewer)).snapshot, (await state(users[1])).snapshot);
    await control('open');
    await control('stop');
    assert.equal((await state()).snapshot.phase, 'retry');
    await control('finish');
    assert.equal((await state()).snapshot.phase, 'finished');
    await as(secondHost, 'select public.quiz_create($1)', ['新比賽']);
  } finally {
    await db.close();
  }
});

