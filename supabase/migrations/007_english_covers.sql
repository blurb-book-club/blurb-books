-- ============================================================
-- 007 — an English cover for every book we can find one for
--
-- PROPOSED. Not yet run. Read it before you run it.
--
-- ADDITIVE AND NOTHING IS DROPPED. Three new nullable columns on
-- public.catalogue and one index. No existing column is touched, no
-- row is deleted, no default changes. Safe to run twice.
--
-- Run it after 006_the_catalogue.sql.
--
-- ------------------------------------------------------------
-- WHY
--
-- catalogue.cover_id is whatever Open Library serves as a WORK's
-- default cover, and a work is every edition of a book in every
-- language. For Raymond E. Feist's Magician that default is the German
-- jacket. A reader sent to an English book from a German cover has been
-- told something small but untrue about what they are being handed.
--
-- The language is a property of the EDITION, not of the work, and
-- nothing in the catalogue has ever recorded which edition a cover came
-- from -- so there was no way to tell a wrong cover from a right one
-- without asking Open Library again. These columns are that record.
--
--   cover_id_en      the cover of an edition Open Library files under
--                    English. NULL means "we looked and found none",
--                    or "we have not looked yet" -- cover_checked_at
--                    is what tells those two apart.
--   cover_edition    which edition it came from (e.g. OL44095969M), so
--                    a cover that turns out to be wrong can be traced
--                    to the record that produced it rather than argued
--                    about.
--   cover_checked_at when we last asked. Without it the script cannot
--                    resume, and a run that stops at book 600 of 1,292
--                    would have to start again from the beginning.
--
-- The email prefers cover_id_en and falls back to cover_id, so a book
-- nobody has checked keeps exactly the cover it has today. Nothing gets
-- worse while the script runs, and nothing gets worse if it never does.
-- ------------------------------------------------------------

alter table public.catalogue
  add column if not exists cover_id_en      integer,
  add column if not exists cover_edition    text,
  add column if not exists cover_checked_at timestamptz;

-- An Open Library edition key: OL followed by digits and an M.
-- Checked rather than trusted because this column is written by a
-- script over the network, and a mangled value here would be copied
-- into a cover URL and show as a broken image in an email.
do $$
begin
  if not exists (select 1 from pg_constraint
                 where conname = 'catalogue_cover_edition_shape') then
    alter table public.catalogue
      add constraint catalogue_cover_edition_shape
      check (cover_edition is null or cover_edition ~ '^OL[0-9]+M$');
  end if;
end
$$;

-- A cover id is a positive integer. Open Library's edition records
-- occasionally carry a covers array of [-1], which means "there is no
-- cover" and would otherwise be stored as one.
do $$
begin
  if not exists (select 1 from pg_constraint
                 where conname = 'catalogue_cover_id_en_positive') then
    alter table public.catalogue
      add constraint catalogue_cover_id_en_positive
      check (cover_id_en is null or cover_id_en > 0);
  end if;
end
$$;

-- What tools/english_covers.py asks for on every run: the books it has
-- not looked at yet, oldest first. Partial, because once the whole
-- catalogue is checked this index is empty and costs nothing.
create index if not exists catalogue_cover_unchecked
  on public.catalogue (id)
  where cover_checked_at is null;

comment on column public.catalogue.cover_id_en is
  'Cover of an edition Open Library files under English. The email '
  'prefers this over cover_id, which is the work default and can be '
  'any language. NULL + cover_checked_at NULL means not looked at yet; '
  'NULL + a timestamp means looked at and none found.';

comment on column public.catalogue.cover_edition is
  'The Open Library edition key cover_id_en came from, e.g. OL44095969M.';

comment on column public.catalogue.cover_checked_at is
  'When Open Library was last asked about this book''s editions. Lets '
  'tools/english_covers.py resume rather than restart.';


-- ------------------------------------------------------------
-- Checks. Nothing below changes data.
--
--   -- the three columns exist and are nullable
--   select column_name, data_type, is_nullable
--     from information_schema.columns
--    where table_schema='public' and table_name='catalogue'
--      and column_name in ('cover_id_en','cover_edition','cover_checked_at');
--   -- expect 3 rows, all is_nullable = YES
--
--   -- nothing has been checked yet
--   select count(*) from public.catalogue where cover_checked_at is not null;
--   -- expect 0 before the script runs
--
--   -- no book lost its existing cover
--   select count(*) from public.catalogue where cover_id is not null;
--   -- expect 1289, the same as before this migration
-- ------------------------------------------------------------
