-- 008_copier.sql
-- Tables for our own trade copier (docs/superpowers/specs/2026-12-23-trade-copier-design.md §7.2).
--
-- NOT APPLIED YET. Phase 2 ships the /copier tab behind COPIER_ENABLED, which
-- is off in production, so nothing calls these tables. Apply this BEFORE the
-- phase 3 addon or the flag is switched on, then confirm PostgREST sees the new
-- tables (CLAUDE.md rule 14).
--
-- No anon access: RLS is on and there are NO policies, so only the service
-- role (the server-side API routes and the addon) can read or write.
--
-- Config is ONE jsonb document rather than separate groups/members tables, so
-- a save is a single atomic write, versioned for conflict detection
-- (dashboard writes version N+1 only if it read N), and the addon reads one row.

create table if not exists copier_config (
  id          int primary key check (id = 1),
  version     bigint not null default 0,
  config      jsonb not null,
  updated_at  timestamptz not null default now()
);
insert into copier_config (id, version, config)
values (1, 0, '{"groups":[],"skipFlattenAll":[]}'::jsonb)
on conflict (id) do nothing;

-- Written only by the NT8 addon.
create table if not exists copier_heartbeat (
  id               int primary key check (id = 1),
  seen_at          timestamptz,
  applied_version  bigint,
  mode_note        text
);

-- Written only by the NT8 addon, one row per account.
create table if not exists copier_state (
  account_id      text primary key,
  armed           boolean not null default false,
  expected_pos    integer,
  actual_pos      integer,
  working_orders  integer,
  flatten_status  text,
  last_error      text,
  updated_at      timestamptz not null default now()
);

-- Dashboard inserts, addon applies and writes status/reason.
create table if not exists copier_commands (
  id          uuid primary key default gen_random_uuid(),
  kind        text not null check (kind in ('ArmGroup','DisarmGroup','DisarmAll','ArmFollower','DisarmFollower','Flatten','FlattenAll','FlattenPA')),
  group_id    text,
  account_id  text,
  created_at  timestamptz not null default now(),
  status      text not null default 'pending' check (status in ('pending','applied','rejected','expired')),
  reason      text,
  applied_at  timestamptz
);
create index if not exists copier_commands_created_at on copier_commands (created_at desc);

-- Every alert the addon raises is saved here, so a failed push is never a lost alert (§7.7).
create table if not exists copier_alerts (
  id          bigserial primary key,
  kind        text not null,
  account_id  text,
  message     text not null,
  urgent      boolean not null default false,
  created_at  timestamptz not null default now(),
  read_at     timestamptz
);
create index if not exists copier_alerts_unread on copier_alerts (created_at desc) where read_at is null;

-- Every copied order, refusal and mismatch (written by the addon from phase 3).
create table if not exists copier_log (
  id          bigserial primary key,
  at          timestamptz not null default now(),
  kind        text not null,
  account_id  text,
  group_id    text,
  detail      jsonb
);

alter table copier_config    enable row level security;
alter table copier_heartbeat enable row level security;
alter table copier_state     enable row level security;
alter table copier_commands  enable row level security;
alter table copier_alerts    enable row level security;
alter table copier_log       enable row level security;
