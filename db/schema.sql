-- Varo Aunty SMS schema. Run once in the Supabase SQL editor.
-- Row Level Security is on with no policies, so only the server (service key) can read or write.

create table if not exists people (
  phone          text primary key,            -- E.164, e.g. +15125550123
  name           text,
  status         text not null default 'subscribed' check (status in ('subscribed','stopped')),
  subscribed_at  timestamptz,
  stopped_at     timestamptz,
  created_at     timestamptz not null default now()
);

create table if not exists consent_log (
  id     bigint generated always as identity primary key,
  phone  text not null,
  event  text not null,                        -- join | stop | start
  body   text,                                 -- exactly what they texted
  at     timestamptz not null default now()
);

create table if not exists asks (
  id           bigint generated always as identity primary key,
  phone        text not null references people(phone),
  name         text,
  role         text not null,
  day          text not null,                  -- label as sent, e.g. "Fri 9 Jan"
  status       text not null default 'sent' check (status in ('sent','yes','no')),
  sid          text,
  sent_at      timestamptz not null default now(),
  answered_at  timestamptz
);
create index if not exists asks_open on asks (phone, sent_at desc) where status = 'sent';

create table if not exists messages (
  id         bigint generated always as identity primary key,
  direction  text not null check (direction in ('in','out')),
  phone      text not null,
  body       text,
  sid        text,
  at         timestamptz not null default now()
);

alter table people      enable row level security;
alter table consent_log enable row level security;
alter table asks        enable row level security;
alter table messages    enable row level security;
