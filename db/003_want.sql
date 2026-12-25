-- "I want to do Ginan soon": a request not tied to a day. Cleared when the admin assigns it.
alter table profiles add column if not exists want text[] not null default '{}';
