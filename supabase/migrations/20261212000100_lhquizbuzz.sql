begin;

create schema quiz_private;
revoke all on schema quiz_private from public, anon, authenticated;

create table quiz_private.hosts (
  user_id uuid primary key references auth.users(id) on delete cascade
);

create table quiz_private.games (
  id uuid primary key default gen_random_uuid(),
  host_id uuid not null references auth.users(id),
  title text not null,
  code text not null unique,
  display_key uuid not null default gen_random_uuid(),
  phase text not null default 'lobby'
    check (phase in ('lobby', 'reading', 'open', 'locked', 'retry', 'resolved', 'finished')),
  question_no integer not null default 0,
  round_no integer not null default 0,
  created_at timestamptz not null default now()
);

create unique index quiz_one_active_game on quiz_private.games ((true)) where phase <> 'finished';

create table quiz_private.teams (
  id uuid primary key default gen_random_uuid(),
  game_id uuid not null references quiz_private.games(id),
  user_id uuid not null,
  name text not null,
  last_seen timestamptz not null default now(),
  unique (game_id, user_id)
);

create unique index quiz_unique_team_name on quiz_private.teams (game_id, lower(name));

create table quiz_private.viewers (
  game_id uuid not null references quiz_private.games(id),
  user_id uuid not null,
  primary key (game_id, user_id)
);

create table quiz_private.questions (
  game_id uuid not null references quiz_private.games(id),
  position integer not null,
  prompt text not null,
  options jsonb not null,
  primary key (game_id, position)
);

create table quiz_private.rounds (
  game_id uuid not null references quiz_private.games(id),
  question_no integer not null,
  round_no integer not null,
  round_key uuid not null default gen_random_uuid(),
  winner uuid references quiz_private.teams(id),
  verdict text check (verdict in ('correct', 'wrong')),
  primary key (game_id, question_no, round_no)
);

create table quiz_private.score_log (
  id bigint generated always as identity primary key,
  game_id uuid not null references quiz_private.games(id),
  team_id uuid not null references quiz_private.teams(id),
  delta integer not null check (delta in (-10, 10)),
  reverses bigint unique references quiz_private.score_log(id)
);
create index quiz_scores_by_game on quiz_private.score_log (game_id, id);

create table quiz_private.operations (
  game_id uuid not null references quiz_private.games(id),
  id uuid not null,
  primary key (game_id, id)
);

create table public.quiz_state (
  game_id uuid primary key references quiz_private.games(id),
  version bigint not null,
  snapshot jsonb not null
);

alter table public.quiz_state enable row level security;
revoke all on public.quiz_state from public, anon, authenticated;
grant select on public.quiz_state to authenticated;

create function quiz_private.can_read(p_game uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from quiz_private.games g join quiz_private.hosts h on h.user_id = g.host_id
                 where g.id = p_game and g.host_id = (select auth.uid()))
      or exists (select 1 from quiz_private.teams t where t.game_id = p_game and t.user_id = (select auth.uid()))
      or exists (select 1 from quiz_private.viewers v where v.game_id = p_game and v.user_id = (select auth.uid()));
$$;

create policy quiz_read_state on public.quiz_state for select to authenticated
using (quiz_private.can_read(game_id));

alter publication supabase_realtime add table public.quiz_state;

create function quiz_private.require_host()
returns uuid language plpgsql set search_path = '' as $$
declare
  actor uuid := auth.uid();
begin
  if actor is null or not exists (select 1 from quiz_private.hosts where user_id = actor) then
    raise exception 'host_required';
  end if;
  return actor;
end;
$$;

create function quiz_private.publish(p_game uuid)
returns void language sql set search_path = '' as $$
  insert into public.quiz_state as s (game_id, version, snapshot)
  select g.id, 1, jsonb_build_object(
    'title', g.title, 'code', g.code, 'phase', g.phase,
    'questionNo', g.question_no, 'roundNo', g.round_no,
    'questionCount', (select count(*) from quiz_private.questions where game_id = g.id),
    'question', case when q.position is null then null
                     else jsonb_build_object('prompt', q.prompt, 'options', q.options) end,
    'roundKey', case when g.phase = 'open' then r.round_key else null end,
    'winnerId', r.winner, 'verdict', r.verdict,
    'excluded', coalesce((select jsonb_agg(winner)
                          from quiz_private.rounds
                          where game_id = g.id and question_no = g.question_no and verdict = 'wrong'), '[]'::jsonb),
    'teams', coalesce((select jsonb_agg(
                        jsonb_build_object('id', t.id, 'name', t.name, 'score', totals.score)
                        order by totals.score desc, lower(t.name), t.id)
                      from quiz_private.teams t
                      cross join lateral (select coalesce(sum(delta), 0) as score
                                          from quiz_private.score_log
                                          where game_id = g.id and team_id = t.id) totals
                      where t.game_id = g.id), '[]'::jsonb),
    'canUndo', exists (select 1 from quiz_private.score_log a
                       where a.game_id = g.id and a.reverses is null
                       and not exists (select 1 from quiz_private.score_log b where b.reverses = a.id))
  )
  from quiz_private.games g
  left join quiz_private.questions q on (q.game_id, q.position) = (g.id, g.question_no)
  left join quiz_private.rounds r on (r.game_id, r.question_no, r.round_no) = (g.id, g.question_no, g.round_no)
  where g.id = p_game
  on conflict (game_id) do update set snapshot = excluded.snapshot, version = s.version + 1;
$$;

create function public.quiz_host_session()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := quiz_private.require_host();
  game quiz_private.games%rowtype;
begin
  select * into game from quiz_private.games where host_id = actor order by created_at desc limit 1;
  if not found then return null; end if;
  return jsonb_build_object('gameId', game.id, 'displayKey', game.display_key, 'phase', game.phase);
end;
$$;

create function public.quiz_create(p_title text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := quiz_private.require_host();
  game quiz_private.games%rowtype;
begin
  if p_title is null or char_length(btrim(p_title)) not between 1 and 80 then
    raise exception 'invalid_title';
  end if;
  begin
    insert into quiz_private.games (host_id, title, code)
    values (actor, btrim(p_title), upper(left(replace(gen_random_uuid()::text, '-', ''), 8)))
    returning * into game;
  exception when unique_violation then
    raise exception 'active_game_exists';
  end;
  perform quiz_private.publish(game.id);
  return jsonb_build_object('gameId', game.id, 'displayKey', game.display_key, 'phase', game.phase);
end;
$$;

create function public.quiz_join(p_code text, p_name text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  game quiz_private.games%rowtype;
  team uuid;
begin
  if actor is null then raise exception 'join_required'; end if;
  select * into game from quiz_private.games where code = upper(btrim(p_code)) for update;
  if not found then raise exception 'room_missing'; end if;
  select id into team from quiz_private.teams where game_id = game.id and user_id = actor;
  if team is null then
    if game.phase <> 'lobby' then raise exception 'entry_closed'; end if;
    if p_name is null or char_length(btrim(p_name)) not between 1 and 30 then
      raise exception 'invalid_team';
    end if;
    if (select count(*) from quiz_private.teams where game_id = game.id) >= 30 then
      raise exception 'room_full';
    end if;
    begin
      insert into quiz_private.teams (game_id, user_id, name) values (game.id, actor, btrim(p_name))
      returning id into team;
    exception when unique_violation then
      raise exception 'team_exists';
    end;
    perform quiz_private.publish(game.id);
  end if;
  return jsonb_build_object('gameId', game.id, 'teamId', team);
end;
$$;

create function public.quiz_view(p_game uuid, p_key uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null or not exists (
    select 1 from quiz_private.games where id = p_game and display_key = p_key
  ) then raise exception 'display_invalid'; end if;
  insert into quiz_private.viewers (game_id, user_id) values (p_game, auth.uid()) on conflict do nothing;
end;
$$;

create function public.quiz_heartbeat(p_game uuid)
returns void language sql security definer set search_path = '' as $$
  update quiz_private.teams set last_seen = now()
  where game_id = p_game and user_id = auth.uid() and last_seen < now() - interval '8 seconds';
$$;

create function public.quiz_online(p_game uuid)
returns uuid[] language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from quiz_private.games where id = p_game and host_id = quiz_private.require_host()) then
    raise exception 'host_required';
  end if;
  return array(select id from quiz_private.teams
               where game_id = p_game and last_seen > now() - interval '40 seconds');
end;
$$;

create function public.quiz_upload(p_game uuid, p_questions jsonb)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  game quiz_private.games%rowtype;
  item jsonb;
  position integer := 0;
begin
  select * into game from quiz_private.games where id = p_game and host_id = quiz_private.require_host() for update;
  if not found then raise exception 'host_required'; end if;
  if game.phase <> 'lobby' then raise exception 'entry_closed'; end if;
  if jsonb_typeof(p_questions) is distinct from 'array' then raise exception 'invalid_questions'; end if;
  if jsonb_array_length(p_questions) not between 1 and 250 then raise exception 'invalid_questions'; end if;

  delete from quiz_private.questions where game_id = game.id;
  for item in select value from jsonb_array_elements(p_questions) loop
    if jsonb_typeof(item -> 'prompt') is distinct from 'string'
       or char_length(btrim(item ->> 'prompt')) not between 1 and 350
       or jsonb_typeof(item -> 'options') is distinct from 'array' then
      raise exception 'invalid_questions';
    end if;
    if jsonb_array_length(item -> 'options') not between 2 and 4 or exists (
      select 1 from jsonb_array_elements(item -> 'options') o(value)
      where jsonb_typeof(o.value) <> 'string' or char_length(btrim(o.value #>> '{}')) not between 1 and 100
    ) then raise exception 'invalid_questions'; end if;
    position := position + 1;
    insert into quiz_private.questions (game_id, position, prompt, options)
    values (game.id, position, btrim(item ->> 'prompt'), item -> 'options');
  end loop;
  perform quiz_private.publish(game.id);
  return position;
end;
$$;

create function public.quiz_buzz(p_game uuid, p_question integer, p_round integer, p_key uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  game quiz_private.games%rowtype;
  team uuid;
begin
  if auth.uid() is null then return false; end if;
  select id into team from quiz_private.teams where game_id = p_game and user_id = auth.uid();
  if not found then return false; end if;
  select * into game from quiz_private.games where id = p_game for update;
  if game.question_no is distinct from p_question or game.round_no is distinct from p_round then return false; end if;
  if not exists (select 1 from quiz_private.rounds
                 where (game_id, question_no, round_no, round_key) = (p_game, p_question, p_round, p_key)) then return false; end if;
  if game.phase <> 'open' then
    return exists (select 1 from quiz_private.rounds
                   where (game_id, question_no, round_no, winner) = (p_game, p_question, p_round, team));
  end if;
  if exists (select 1 from quiz_private.rounds
             where (game_id, question_no, winner, verdict) = (p_game, p_question, team, 'wrong')) then
    return false;
  end if;
  update quiz_private.rounds set winner = team
    where (game_id, question_no, round_no) = (p_game, p_question, p_round);
  update quiz_private.games set phase = 'locked' where id = p_game;
  perform quiz_private.publish(game.id);
  return true;
end;
$$;

create function public.quiz_control(p_game uuid, p_operation uuid, p_action text, p_team uuid default null)
returns void language plpgsql security definer set search_path = '' as $$
declare
  game quiz_private.games%rowtype;
begin
  select * into game from quiz_private.games where id = p_game and host_id = quiz_private.require_host() for update;
  if not found then raise exception 'host_required'; end if;
  insert into quiz_private.operations (game_id, id) values (p_game, p_operation) on conflict do nothing;
  if not found then return; end if;
  if game.phase = 'finished' then raise exception 'wrong_phase'; end if;

  case p_action
  when 'next' then
    if game.phase not in ('lobby', 'retry', 'resolved') then raise exception 'wrong_phase'; end if;
    if not exists (select 1 from quiz_private.questions where game_id = p_game and position = game.question_no + 1)
      then raise exception 'no_next_question';
    end if;
    if game.phase = 'lobby' and not exists (select 1 from quiz_private.teams where game_id = p_game)
      then raise exception 'no_teams';
    end if;
    update quiz_private.games set phase = 'reading', question_no = question_no + 1, round_no = 0 where id = p_game;
  when 'open' then
    if game.phase not in ('reading', 'retry') then raise exception 'wrong_phase'; end if;
    if not exists (
      select 1 from quiz_private.teams t where t.game_id = p_game and not exists (
        select 1 from quiz_private.rounds r
        where (r.game_id, r.question_no, r.winner, r.verdict) = (p_game, game.question_no, t.id, 'wrong')
      )
    ) then raise exception 'no_eligible_teams'; end if;
    insert into quiz_private.rounds (game_id, question_no, round_no)
    values (p_game, game.question_no, game.round_no + 1);
    update quiz_private.games set phase = 'open', round_no = round_no + 1 where id = p_game;
  when 'stop' then
    if game.phase <> 'open' then raise exception 'wrong_phase'; end if;
    update quiz_private.games set phase = 'retry' where id = p_game;
  when 'skip' then
    if game.phase not in ('reading', 'open', 'retry') then raise exception 'wrong_phase'; end if;
    update quiz_private.games set phase = 'resolved' where id = p_game;
  when 'correct', 'wrong' then
    if game.phase <> 'locked' then raise exception 'wrong_phase'; end if;
    update quiz_private.rounds set verdict = p_action
    where (game_id, question_no, round_no) = (p_game, game.question_no, game.round_no);
    update quiz_private.games set phase = case when p_action = 'correct' then 'resolved' else 'retry' end where id = p_game;
  when 'plus', 'minus' then
    if not exists (select 1 from quiz_private.teams where id = p_team and game_id = p_game)
      then raise exception 'team_missing';
    end if;
    insert into quiz_private.score_log (game_id, team_id, delta)
    values (p_game, p_team, case when p_action = 'plus' then 10 else -10 end);
  when 'undo' then
    insert into quiz_private.score_log (game_id, team_id, delta, reverses)
    select a.game_id, a.team_id, -a.delta, a.id from quiz_private.score_log a
    where a.game_id = p_game and a.reverses is null
    and not exists (select 1 from quiz_private.score_log b where b.reverses = a.id)
    order by a.id desc limit 1;
    if not found then raise exception 'no_score_to_undo'; end if;
  when 'finish' then
    update quiz_private.games set phase = 'finished' where id = p_game;
  else
    raise exception 'invalid_action';
  end case;
  perform quiz_private.publish(game.id);
end;
$$;

revoke all on all functions in schema quiz_private from public, anon, authenticated;
grant execute on function quiz_private.can_read(uuid) to authenticated;
revoke all on function public.quiz_host_session(), public.quiz_create(text), public.quiz_join(text, text),
  public.quiz_view(uuid, uuid), public.quiz_heartbeat(uuid), public.quiz_online(uuid), public.quiz_upload(uuid, jsonb),
  public.quiz_buzz(uuid, integer, integer, uuid), public.quiz_control(uuid, uuid, text, uuid) from public, anon, authenticated;
grant execute on function public.quiz_host_session(), public.quiz_create(text), public.quiz_join(text, text),
  public.quiz_view(uuid, uuid), public.quiz_heartbeat(uuid), public.quiz_online(uuid), public.quiz_upload(uuid, jsonb),
  public.quiz_buzz(uuid, integer, integer, uuid), public.quiz_control(uuid, uuid, text, uuid) to authenticated;

commit;
