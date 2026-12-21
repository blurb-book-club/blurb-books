-- ============================================================
-- Phase 6 — "I read this one"
--
-- PROPOSED. Not yet run. Additive, nothing dropped, safe to run twice.
-- Run it after 002_want_to_read_and_why.sql.
--
-- The badges on a profile are all computed from data that already
-- exists -- reviews come from shelves, the voting streak from
-- public.votes -- with exactly one exception. "Read 3 club picks"
-- needs somebody to say they read the club pick, and nothing on the
-- site has ever asked. This table is that answer, and it is the only
-- new thing Phase 6 needs.
-- ============================================================


-- ------------------------------------------------------------
-- public.club_reads
--
-- One row: this member read the club's book for this month.
--
-- Keyed by MONTH rather than by title, for the same reason the ballot
-- is. The month is the fact -- one book per month, chosen in advance
-- -- while the title is copy, and copy gets edited. A row keyed on
-- "Sula" would come loose the first time somebody corrected a typo in
-- the banner; a row keyed on "2026-12" never does.
--
-- The title is not stored at all. It is on the page, in the markup,
-- where it is already maintained.
-- ------------------------------------------------------------
create table if not exists public.club_reads (
  id         uuid        primary key default gen_random_uuid(),
  user_id    uuid        not null references auth.users (id) on delete cascade,
  month      text        not null check (month ~ '^\d{4}-\d{2}$'),
  created_at timestamptz not null default now()
);

-- One member, one month, one answer. Pressing twice on a slow
-- connection must not count as reading it twice.
create unique index if not exists club_reads_one_per_month
  on public.club_reads (user_id, month);

-- the badge counts rows per member, so that is what gets the index
create index if not exists club_reads_by_member
  on public.club_reads (user_id);

alter table public.club_reads enable row level security;

do $$
begin
  -- Readable by everyone, because the badge it feeds is on a public
  -- profile. Nothing here is private: it is a book club saying who
  -- kept up.
  if not exists (select 1 from pg_policies
                 where schemaname='public' and tablename='club_reads'
                   and policyname='club reads are readable by everyone') then
    create policy "club reads are readable by everyone"
      on public.club_reads for select using (true);
  end if;

  if not exists (select 1 from pg_policies
                 where schemaname='public' and tablename='club_reads'
                   and policyname='a member marks only their own') then
    create policy "a member marks only their own"
      on public.club_reads for insert to authenticated
      with check (user_id = auth.uid());
  end if;

  -- Taking it back is a delete. There is no UPDATE policy because
  -- there is nothing in the row to change: you either read it or you
  -- did not.
  if not exists (select 1 from pg_policies
                 where schemaname='public' and tablename='club_reads'
                   and policyname='a member unmarks only their own') then
    create policy "a member unmarks only their own"
      on public.club_reads for delete to authenticated
      using (user_id = auth.uid());
  end if;
end
$$;

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname='supabase_realtime' and schemaname='public' and tablename='club_reads'
  ) then
    alter publication supabase_realtime add table public.club_reads;
  end if;
end
$$;


-- ------------------------------------------------------------
-- Checks. Nothing below changes data.
--
--   select count(*) from public.club_reads;              -- expect 0
--   select policyname, cmd from pg_policies
--    where schemaname='public' and tablename='club_reads'; -- expect 3
-- ------------------------------------------------------------
