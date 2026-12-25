-- Varo Aunty site schema (run after schema.sql). Safe to re-run.
-- `people` is a household: one phone number and its text-message consent.

alter table people drop constraint if exists people_status_check;
alter table people add constraint people_status_check check (status in ('pending','subscribed','stopped'));
alter table people alter column status set default 'pending';

create table if not exists profiles (
  id          bigint generated always as identity primary key,
  phone       text not null references people(phone) on update cascade,
  name        text not null,
  gender      text,
  age_band    text,
  can         text[] not null default '{}',     -- self-reported roles they can do
  is_admin    boolean not null default false,
  notes       text,                              -- admin-only
  away_until  date,
  active      boolean not null default true,
  created_at  timestamptz not null default now()
);
create index if not exists profiles_phone on profiles (phone);

create table if not exists day_templates (
  id     bigint generated always as identity primary key,
  name   text not null unique,
  roles  text[] not null default '{}',
  sort   int not null default 0
);

create table if not exists sessions (
  id            bigint generated always as identity primary key,
  date          date not null,
  title         text not null,
  time          text,
  day_of_check  boolean not null default true,
  released      boolean not null default false,  -- visible to volunteers and the public page
  notes         text,                            -- admin-only
  created_at    timestamptz not null default now()
);
create index if not exists sessions_date on sessions (date);

create table if not exists slots (
  id                   bigint generated always as identity primary key,
  session_id           bigint not null references sessions(id) on delete cascade,
  role                 text not null,
  position             int not null default 0,
  assigned_profile_id  bigint references profiles(id) on delete set null,
  confirmed_at         timestamptz
);
create index if not exists slots_session on slots (session_id);

create table if not exists requests (
  id          bigint generated always as identity primary key,
  slot_id     bigint not null references slots(id) on delete cascade,
  profile_id  bigint not null references profiles(id) on delete cascade,
  status      text not null default 'pending' check (status in ('pending','approved','declined','withdrawn')),
  created_at  timestamptz not null default now(),
  decided_at  timestamptz,
  unique (slot_id, profile_id)
);

create table if not exists attendance (
  session_id  bigint not null references sessions(id) on delete cascade,
  profile_id  bigint not null references profiles(id) on delete cascade,
  status      text not null check (status in ('yes','no')),
  source      text not null default 'app',
  updated_at  timestamptz not null default now(),
  primary key (session_id, profile_id)
);

alter table asks add column if not exists slot_id bigint references slots(id) on delete set null;
alter table asks add column if not exists profile_id bigint references profiles(id) on delete set null;
alter table asks add column if not exists kind text not null default 'ask';   -- ask | dayof

alter table messages add column if not exists status text;   -- stub | sent | failed | received
alter table messages add column if not exists kind text;

create table if not exists login_codes (
  phone       text primary key,
  code_hash   text not null,
  expires_at  timestamptz not null,
  attempts    int not null default 0
);

create table if not exists settings (
  key    text primary key,
  value  jsonb not null
);

create table if not exists events (
  id     bigint generated always as identity primary key,
  at     timestamptz not null default now(),
  actor  text,
  type   text not null,
  data   jsonb
);

-- Editable starting points, not rules.
insert into day_templates (name, roles, sort) values
  ('Thursday', '{First dua,Tasbih,Ginan,Firman,Second dua}', 1),
  ('Friday',   '{First dua,Tasbih,Ginan,Firman,Gatpat dua}', 2)
on conflict (name) do nothing;
insert into settings (key, value) values ('day_of_check', 'true'::jsonb) on conflict (key) do nothing;

alter table profiles      enable row level security;
alter table day_templates enable row level security;
alter table sessions      enable row level security;
alter table slots         enable row level security;
alter table requests      enable row level security;
alter table attendance    enable row level security;
alter table login_codes   enable row level security;
alter table settings      enable row level security;
alter table events        enable row level security;
