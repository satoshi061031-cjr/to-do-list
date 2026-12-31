-- After 005. Bridge authority is separate from browser-editable snapshots.
begin;
create schema if not exists ghostly_private;
revoke all on schema ghostly_private from public, anon, authenticated;
create table ghostly_private.bridge_state (
  owner_key bytea primary key,
  owner_id text,
  revision bigint not null check (revision > 0),
  state jsonb,
  cleanup_at bigint,
  pulse bigint,
  has_queue boolean generated always as (
    jsonb_path_exists(state,'$.bridge_jobs[*] ? (@.state == "queued")') or
    jsonb_path_exists(state,'$.planner_runs[*] ? (@.state == "queued")')
  ) stored,
  link jsonb generated always as (state #> '{bridge_links,0}') stored,
  check ((owner_id is null) = (state is null)),
  check (owner_id is null or owner_key = sha256(convert_to(owner_id,'UTF8'))),
  check (link is null or link->>'owner' = owner_id)
);
alter table ghostly_private.bridge_state enable row level security;
revoke all on ghostly_private.bridge_state from public, anon, authenticated, service_role;
create unique index bridge_pairing on ghostly_private.bridge_state ((link->>'pairing'));
create unique index bridge_bearer on ghostly_private.bridge_state ((link->>'credential'));
create unique index bridge_device on ghostly_private.bridge_state ((link->>'device'));
create unique index bridge_identity on ghostly_private.bridge_state ((link->>'identity'));
create unique index bridge_project on ghostly_private.bridge_state ((link->>'project'));
create index bridge_cleanup on ghostly_private.bridge_state (cleanup_at) where cleanup_at is not null;

-- A cleared account keeps only a one-way identifier and revision fence. Neither
-- a delayed CAS nor a repeated legacy import can resurrect an old grant.
create function public.bridge_read_v1(p_kind text,p_key text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  r ghostly_private.bridge_state;
begin
  if p_kind='clock' then
    return jsonb_build_object('time',floor(extract(epoch from clock_timestamp())*1000)::bigint);
  elsif p_kind='owner' then
    select * into r from ghostly_private.bridge_state where owner_key=sha256(convert_to(p_key,'UTF8'));
  elsif p_kind='pairing' then
    select * into r from ghostly_private.bridge_state where link->>'pairing'=p_key;
  elsif p_kind='credential' then
    select * into r from ghostly_private.bridge_state where link->>'credential'=p_key;
  else raise exception 'Invalid lookup';
  end if;
  if r.pulse is not null then
    r.state:=jsonb_set(r.state,'{bridge_links,0,seen}',to_jsonb(r.pulse));
  end if;
  return jsonb_build_object('owner',case when p_kind='owner' then p_key else r.owner_id end,
    'revision',coalesce(r.revision,0),'rows',r.state,'cleared',r.revision is not null and r.state is null,
    'time',floor(extract(epoch from clock_timestamp())*1000)::bigint);
end;
$$;

-- The worker polls twice per cycle. With no queue, look up the indexed
-- credential and refresh a small heartbeat at most once per four seconds.
-- No history crosses the network and no work can be returned by this RPC.
create function public.bridge_idle_v1(p_credential text,p_identity text) returns text
language plpgsql security definer set search_path = '' as $$
declare
  r record;
  t bigint;
begin
  select owner_key,link,has_queue,cleanup_at,pulse into r
    from ghostly_private.bridge_state where link->>'credential'=p_credential for update;
  if not found then return 'load'; end if;
  t:=floor(extract(epoch from clock_timestamp())*1000)::bigint;
  if r.has_queue is distinct from false or r.cleanup_at is null or r.cleanup_at<=t or
     r.link->>'identity' is distinct from p_identity or p_identity is null or
     r.link->>'verification' is not null or r.link->>'pairing' is not null or
     coalesce((r.link->>'sessionUntil')::bigint,(r.link->>'expires')::bigint,0)<=t
  then return 'load'; end if;
  if coalesce(r.pulse,(r.link->>'seen')::bigint,0)<=t-4000 then
    update ghostly_private.bridge_state set pulse=t,revision=revision+1 where owner_key=r.owner_key;
  end if;
  return 'idle';
end;
$$;

create function public.bridge_due_v1() returns jsonb
language sql security definer set search_path = '' as $$
  select coalesce(jsonb_agg(b.owner_id),'[]'::jsonb) from (
    select owner_id from ghostly_private.bridge_state
    where cleanup_at<=floor(extract(epoch from statement_timestamp())*1000)::bigint
    order by cleanup_at limit 100
  ) b;
$$;

create function public.bridge_commit_v1(p_owner text,p_revision bigint,p_rows jsonb,p_cleanup bigint,
    p_snapshot bigint,p_import boolean,p_observed bigint) returns text
language plpgsql security definer set search_path = '' as $$
declare
  k bytea := sha256(convert_to(p_owner,'UTF8'));
  prev ghostly_private.bridge_state;
  l jsonb := p_rows #> '{bridge_links,0}';
  ids jsonb := coalesce((p_rows #>> '{planner_grants,0,threads}')::jsonb,'[]');
  old_ids jsonb;
  t bigint;
  empty_state boolean;
begin
  if p_owner is null or p_owner in ('','guest') or p_revision is null or p_revision<0
     or p_rows is null or jsonb_typeof(p_rows)<>'object'
     or jsonb_array_length(p_rows->'bridge_links')>1 or jsonb_array_length(p_rows->'planner_grants')>1
     or (l is not null and l->>'owner' is distinct from p_owner)
     or exists(select 1 from jsonb_array_elements((p_rows->'planner_runs') || (p_rows->'planner_defaults')) x
                 where x->>'owner' is distinct from p_owner)
     or exists(select 1 from jsonb_array_elements((p_rows->'bridge_jobs') || (p_rows->'bridge_spent') || (p_rows->'planner_grants')) x
                 where l is null or x->>'link' is distinct from l->>'id')
  then raise exception 'Invalid Bridge scope'; end if;

  -- Use the same lock order as project publication. Do not enqueue work for
  -- a renamed, private, deleted or concurrently shared card.
  if p_snapshot is not null then
    perform 1 from public.user_snapshots where user_id=p_owner and revision=p_snapshot for update;
    if not found then return 'snapshot'; end if;
  end if;
  perform pg_advisory_xact_lock(hashtextextended('ghostly.bridge.owner.'||p_owner,0));
  select * into prev from ghostly_private.bridge_state where owner_key=k for update;
  if p_import and prev.revision is not null then return 'protected'; end if;
  if coalesce(prev.revision,0)<>p_revision then return 'conflict'; end if;

  old_ids:=coalesce((prev.state #>> '{planner_grants,0,threads}')::jsonb,'[]');
  -- Serialize grant acquisition only. Normal polling never takes this global lock.
  if p_import or (l is not null and ((l->>'identity') is distinct from (prev.link->>'identity') or ids<>old_ids)) then
    perform pg_advisory_xact_lock(19540217,9);
    if exists(select 1 from ghostly_private.bridge_state s where s.owner_key<>k and (
      s.link->>'identity'=l->>'identity' or s.link->>'device'=l->>'device' or
      s.link->>'project'=l->>'project' or (s.link->>'parents')::jsonb ? (l->>'project') or
      (l->>'parents')::jsonb ? (s.link->>'project'))) then return 'scope'; end if;
    if exists(
      select 1 from ghostly_private.bridge_state s where s.owner_key<>k and
      (coalesce((s.state #>> '{planner_grants,0,threads}')::jsonb,'[]') ||
         jsonb_path_query_array(s.state,'$.planner_runs[*].threadId')) ?|
      array(select jsonb_array_elements_text(ids) union
            select x->>'threadId' from jsonb_array_elements(p_rows->'planner_runs') x where x->>'threadId'<>'')
    ) then return 'thread'; end if;
  end if;

  t:=floor(extract(epoch from clock_timestamp())*1000)::bigint;
  -- Do not extend an expired grant, consume a stale challenge or finish
  -- a run whose lease elapsed between read and CAS. Recheck with DB time.
  if p_observed is not null and exists (
    select 1 from unnest(array[prev.cleanup_at,(prev.link->>'sessionUntil')::bigint,
      (prev.link->>'challengeUntil')::bigint]) as deadline
    where deadline>p_observed and deadline<=t
  ) then return 'conflict'; end if;
  if l is not null and (l->>'expires')::bigint<=t then return 'conflict'; end if;
  if p_cleanup is not null and p_cleanup<=t then return 'conflict'; end if;
  empty_state:=not exists(select 1 from jsonb_each(p_rows) where jsonb_array_length(value)>0);
  insert into ghostly_private.bridge_state(owner_key,owner_id,revision,state,cleanup_at)
    values(k,case when not empty_state then p_owner end,p_revision+1,
      case when not empty_state then p_rows end,p_cleanup)
    on conflict(owner_key) do update set owner_id=excluded.owner_id, revision=excluded.revision,
      state=excluded.state,cleanup_at=excluded.cleanup_at,pulse=null;
  return 'ok';
end;
$$;

-- Serialize a project MCP publication/claim with a concurrent planstart even
-- during a rolling deploy with two independent web processes.
create function public.bridge_publish_v1(p_user_id text,p_payload jsonb,p_base_revision bigint,p_board text,p_card text)
returns setof public.user_snapshots language plpgsql security definer set search_path = '' as $$
declare current_state text;
begin
  perform 1 from public.user_snapshots where user_id=p_user_id and revision=p_base_revision for update;
  if not found then return; end if;
  select x->>'state' into current_state from ghostly_private.bridge_state s,
    jsonb_array_elements(s.state->'planner_runs') with ordinality as runs(x,n)
    where s.owner_key=sha256(convert_to(p_user_id,'UTF8')) and x->>'board'=p_board and x->>'card'=p_card
      and x->>'state'<>'forgotten' order by n desc limit 1;
  if current_state in ('queued','running','cancelling','unknown','review','accepted') then return; end if;
  return query select * from public.save_user_snapshot(p_user_id,p_payload,p_base_revision);
end;
$$;

revoke all on function public.bridge_read_v1(text,text), public.bridge_due_v1(),
  public.bridge_idle_v1(text,text), public.bridge_commit_v1(text,bigint,jsonb,bigint,bigint,boolean,bigint),
  public.bridge_publish_v1(text,jsonb,bigint,text,text) from public, anon, authenticated;
grant execute on function public.bridge_read_v1(text,text), public.bridge_due_v1(),
  public.bridge_idle_v1(text,text), public.bridge_commit_v1(text,bigint,jsonb,bigint,bigint,boolean,bigint),
  public.bridge_publish_v1(text,jsonb,bigint,text,text) to service_role;
commit;
