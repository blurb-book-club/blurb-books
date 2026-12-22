-- ============================================================
-- 008 — who a book is for
--
-- PROPOSED. Not yet run. Read it before you run it.
--
-- ADDITIVE AND NOTHING IS DROPPED. One new nullable column on
-- public.catalogue, one check constraint, one partial index. No
-- existing column is touched, no row is deleted, no default changes.
-- Safe to run twice.
--
-- Run it after 007_english_covers.sql.
--
-- ------------------------------------------------------------
-- WHY
--
-- Stefan's reader card says Fantasy & sci-fi. The engine's third pick
-- for him was Skippyjon Jones, which is a picture book about a Siamese
-- kitten who thinks he is a chihuahua.
--
-- Nothing scored it wrongly. It is filed under Fantasy & sci-fi, it is
-- well rated, people have read it, and every test the engine applies
-- asks whether a book is any good -- not who it is for. The Educart
-- question bank reached André the same way, and the fix is the same
-- one: it belongs in the CATALOGUE, one step before scoring, rather
-- than as a fourteenth condition inside scoring that has already been
-- tested on real readers.
--
--   audience = 'children'  a picture book or an early reader
--   audience = 'ya'        young adult
--   audience IS NULL       an adult book, or nobody has looked
--
-- The classification is not made here. It is ~/bookstore-crm's, by
-- tools/clean_catalogue.py, which separates children's books from
-- classics by AGE rather than by subject tags or popularity -- A
-- Christmas Carol has 441,000 Goodreads votes and Uglies has 464,000,
-- so neither subject nor popularity tells them apart, and a cutoff at
-- 1950 does. tools/push_audience.py copies the answers across by work
-- id. 249 of the 1,292 books have one; the rest stay NULL, which the
-- loader reads as "an adult book", because that is what the other
-- 1,043 are.
--
-- WHAT THE EMAIL DOES WITH IT. netlify/lib/catalogue.mjs stops loading
-- children's books at all. 'ya' is kept: Blurb's thirteen genres do not
-- distinguish young adult from adult and several members plainly read
-- it, so excluding it would quietly remove books people want. Picture
-- books are a different claim -- nobody filling in a reader card means
-- them.
-- ------------------------------------------------------------

alter table public.catalogue
  add column if not exists audience text;

do $$
begin
  if not exists (select 1 from pg_constraint
                 where conname = 'catalogue_audience_known') then
    alter table public.catalogue
      add constraint catalogue_audience_known
      check (audience is null or audience in ('children', 'ya'));
  end if;
end
$$;

-- The loader asks for everything that is NOT a children's book, which
-- is almost the whole table, so the index worth having is on the small
-- side of the split.
create index if not exists catalogue_audience_held_back
  on public.catalogue (audience)
  where audience is not null;

comment on column public.catalogue.audience is
  '''children'' = a picture book or early reader, held back from '
  'recommendations entirely. ''ya'' = young adult, which IS '
  'recommended: Blurb''s genres do not distinguish it and members read '
  'it. NULL = an adult book, or not classified. Set by '
  'tools/push_audience.py from ~/bookstore-crm''s clean_catalogue.py.';


-- ------------------------------------------------------------
-- Checks. Nothing below changes data.
--
--   select column_name, is_nullable from information_schema.columns
--    where table_schema='public' and table_name='catalogue'
--      and column_name='audience';            -- expect 1 row, YES
--
--   select audience, count(*) from public.catalogue
--    group by audience order by 2 desc;
--   -- before push_audience.py:  NULL 1292
--   -- after it:                 NULL 1043, ya 119, children 130
--
--   -- the one this is for
--   select title, genre, audience from public.catalogue
--    where title = 'Skippyjon Jones';         -- expect audience = children
--
--   -- how many books the email can still see
--   select count(*) from public.catalogue
--    where excluded_reason is null and (audience is null or audience = 'ya');
--   -- expect 1162, comfortably over catalogue.mjs's MIN_BOOKS of 500
-- ------------------------------------------------------------
