-- Run once before deploying server-managed MCP keys. Freeze existing registrations,
-- including gzip-encoded connections, at the migration boundary.
begin;
create table public.mcp_keys (
  user_id text primary key,
  key_id text,
  legacy_connection text
);
alter table public.mcp_keys enable row level security;
revoke all on public.mcp_keys from public, anon, authenticated;
grant select, insert, update, delete on public.mcp_keys to service_role;
insert into public.mcp_keys (user_id, legacy_connection)
  select user_id, payload ->> 'dayfly-connections-v1' from public.user_snapshots
  where jsonb_typeof(payload -> 'dayfly-connections-v1') = 'string';
commit;
