-- ============================================================
-- Phase 3 — the want-to-read shelf, and why you recommended it
--
-- PROPOSED. Nothing here has been run. Read it, then run it in the
-- Supabase SQL editor.
--
-- RUN THIS BEFORE MERGING THE PHASE 3 PULL REQUEST. The page asks for
-- things that do not exist yet. It is written to survive arriving
-- first -- a missing table reads as an empty shelf and a missing
-- column is retried without it -- but that is a safety net, not a
-- plan: until this runs, nobody can save a want-to-read book and no
-- "why" is kept.
--
-- Two additions, both additive. No existing row is touched, nothing is
-- dropped, and running it twice is safe.
-- ============================================================


-- ------------------------------------------------------------
-- public.want_to_read
--
-- A book somebody means to get to. Deliberately NOT a flag on an
-- existing row: a want-to-read book is usually one nobody here has
-- reviewed or recommended yet, so there is no row to flag. It is its
-- own small record of a title, an author and a jacket.
--
-- The same shape as public.recommendations on purpose -- title,
-- author, cover_id -- so the cover lookup built in Phase 1 works here
-- unchanged instead of needing a second version of itself.
--
-- One row per member per book, enforced by the unique index rather
-- than by the page: without it, pressing the button twice on a slow
-- connection puts the same book on the shelf twice.
-- ------------------------------------------------------------
create table if not exists public.want_to_read (
  id         uuid        primary key default gen_random_uuid(),
  user_id    uuid        not null references auth.users (id) on delete cascade,
  title      text        not null check (char_length(btrim(title)) between 1 and 120),
  author     text                 check (char_length(author) <= 80),
  cover_id   text                 check (char_length(cover_id) <= 20),
  created_at timestamptz not null default now()
);

create unique index if not exists want_to_read_one_per_book
  on public.want_to_read
     (user_id, lower(btrim(title)), lower(btrim(coalesce(author, ''))));

-- the shelf is always read as "everything of this member's, newest first"
create index if not exists want_to_read_by_member
  on public.want_to_read (user_id, created_at desc);

alter table public.want_to_read enable row level security;

do $$
begin
  -- Readable by everyone, because it is shown on public profiles. A
  -- want-to-read shelf is a thing you put out for other people to
  -- see, like the rest of this site; nothing here is private.
  if not exists (select 1 from pg_policies
                 where schemaname='public' and tablename='want_to_read'
                   and policyname='want to read is readable by everyone') then
    create policy "want to read is readable by everyone"
      on public.want_to_read for select using (true);
  end if;

  if not exists (select 1 from pg_policies
                 where schemaname='public' and tablename='want_to_read'
                   and policyname='a member shelves only for themselves') then
    create policy "a member shelves only for themselves"
      on public.want_to_read for insert to authenticated
      with check (user_id = auth.uid());
  end if;

  if not exists (select 1 from pg_policies
                 where schemaname='public' and tablename='want_to_read'
                   and policyname='a member unshelves only their own') then
    create policy "a member unshelves only their own"
      on public.want_to_read for delete to authenticated
      using (user_id = auth.uid());
  end if;
end
$$;

-- There is no UPDATE policy, and that is not an oversight. A
-- want-to-read entry has nothing to edit: you either mean to read the
-- book or you do not. Changing your mind is a delete.

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname='supabase_realtime' and schemaname='public' and tablename='want_to_read'
  ) then
    alter publication supabase_realtime add table public.want_to_read;
  end if;
end
$$;


-- ------------------------------------------------------------
-- recommendations.why
--
-- One optional line about why. Nullable with no default, so all
-- twenty recommendations already in the table keep exactly what they
-- have and simply have no reason attached.
--
-- 200 characters. Long enough for the actual reason, short enough
-- that it stays a caption under a cover rather than becoming a second
-- review -- reviews have their own page and their own form.
-- ------------------------------------------------------------
alter table public.recommendations add column if not exists why text;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'recommendations_why_length') then
    alter table public.recommendations add constraint recommendations_why_length
      check (why is null or char_length(why) <= 200);
  end if;
end
$$;


-- ------------------------------------------------------------
-- Checks you can run straight after. Nothing below changes data.
--
--   -- expect 0: the shelf starts empty
--   select count(*) from public.want_to_read;
--
--   -- expect every existing recommendation, all with why = NULL
--   select title, author, why from public.recommendations order by created_at;
--
--   -- expect the three policies above
--   select policyname, cmd from pg_policies
--    where schemaname='public' and tablename='want_to_read';
-- ------------------------------------------------------------
