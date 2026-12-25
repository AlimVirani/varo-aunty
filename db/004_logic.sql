-- Away ranges, wants that reset after you do the varo, no-shows, reminders, SMS follow-up questions, demo data flag.
alter table profiles add column if not exists away_from date;
alter table profiles add column if not exists want_since jsonb not null default '{}';  -- {"Ginan":"2026-12-25"}
alter table slots    add column if not exists no_show boolean not null default false;
alter table slots    add column if not exists reminded_at timestamptz;
alter table asks     add column if not exists closed boolean not null default false;     -- said yes, not used, thanked
alter table people   add column if not exists pending jsonb;                             -- a text waiting on "who is this for?"
alter table sessions add column if not exists demo boolean not null default false;
update sessions set demo = true where date in ('2026-12-31','2027-01-01');
