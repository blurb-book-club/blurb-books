-- ============================================================
-- Phase 2 — the reader card
--
-- PROPOSED. Nothing here has been run. Read it, then run it in the
-- Supabase SQL editor when you are happy with it.
--
-- What this does: adds five optional things a member may say about
-- themselves. What it does NOT do: touch a single row that already
-- exists. Every column is nullable with no default, so the five
-- members who are already here keep exactly what they have and simply
-- have nothing in the new fields until they fill them in.
--
-- There is no DROP, no UPDATE and no DELETE in this file. Running it
-- twice is safe: every statement is guarded.
--
-- Row level security needs nothing new. The existing policy
-- "a member edits only their shelf" is an UPDATE policy on the whole
-- row, so it already covers columns added later. Nobody can write
-- these fields on anybody else's shelf, and that is enforced in the
-- database rather than in the page.
-- ============================================================


-- ------------------------------------------------------------
-- A short bio
--
-- 140 characters, which is a deliberate limit rather than a round
-- number: it is long enough for a sentence about what you read and
-- short enough that nobody writes an essay nobody reads. The page
-- shows a live counter; this is the backstop, because a limit that
-- lives only in the browser is not a limit.
-- ------------------------------------------------------------
alter table public.shelves add column if not exists bio text;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'shelves_bio_length') then
    alter table public.shelves add constraint shelves_bio_length
      check (bio is null or char_length(bio) <= 140);
  end if;
end
$$;


-- ------------------------------------------------------------
-- Genres they read
--
-- A fixed list, not free text. Free text would give us "sci-fi",
-- "Sci Fi", "science fiction" and "SF" as four different genres, and
-- then "top genre" on the stats row would be meaningless. The list is
-- the thirteen from the brief, spelled once, here.
--
-- A text[] rather than jsonb, because an array is the thing the
-- database can actually check: the constraint below is what stops a
-- fourteenth genre appearing because somebody typed one into the
-- console. The existing `items` column is jsonb for a different
-- reason — it holds whole book records with no fixed shape.
-- ------------------------------------------------------------
alter table public.shelves add column if not exists genres text[];

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'shelves_genres_allowed') then
    alter table public.shelves add constraint shelves_genres_allowed
      check (
        genres is null
        or (
          genres <@ array[
            'Literary fiction',
            'Crime & thriller',
            'Fantasy & sci-fi',
            'Romance',
            'Comics & graphic novels',
            'Classics',
            'Biography & memoir',
            'Science & ideas',
            'Self-help & psychology',
            'Horror',
            'Young adult',
            'History & politics',
            'Poetry'
          ]::text[]
          and array_length(genres, 1) is not null
          and array_length(genres, 1) <= 13
        )
      );
  end if;
end
$$;


-- ------------------------------------------------------------
-- Favourite authors
--
-- Up to five. The cap is the point: a list of twenty favourites is a
-- list of none, and five fits on a profile header at 375px without
-- the chips wrapping into a wall.
--
-- Free text, because there is no fixed list of authors in the world
-- and inventing one would be worse than letting people spell names
-- themselves. 80 characters each matches the author field already on
-- public.recommendations.
-- ------------------------------------------------------------
alter table public.shelves add column if not exists fav_authors text[];

-- A note on how this one is written, because the obvious version does
-- not work. The natural way to say "every entry is between 1 and 80
-- characters" is
--
--     (select bool_and(char_length(btrim(a)) between 1 and 80)
--        from unnest(fav_authors) as a)
--
-- and Postgres rejects it: "cannot use subquery in check constraint".
-- A CHECK may only contain expressions over the row, and unnest()
-- needs a subquery to get back to one value.
--
-- The options were a helper function (precise, but it puts a new
-- function in the database to police a text box) or plain array
-- expressions. These are the plain ones: at most five entries, none of
-- them empty, and 400 characters across the lot. A single 300-character
-- author would technically slip through where four others are short.
-- That is accepted knowingly: the point of this constraint is to stop
-- junk and runaway size, not to be the only gate. The form caps each
-- entry at 80 before it ever gets here.
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'shelves_fav_authors_shape') then
    alter table public.shelves add constraint shelves_fav_authors_shape
      check (
        fav_authors is null
        or (
          array_length(fav_authors, 1) is not null
          and array_length(fav_authors, 1) <= 5
          and not ('' = any(fav_authors))
          and char_length(array_to_string(fav_authors, '')) <= 400
        )
      );
  end if;
end
$$;


-- ------------------------------------------------------------
-- Two single books: what they are reading, and the one that started it
--
-- Three columns each rather than one jsonb blob, for the same reason
-- public.recommendations is laid out that way: title, author and
-- cover_id are what the Phase 1 cover lookup reads and writes, and
-- keeping the shape identical means that lookup works here unchanged
-- instead of needing a second version of itself.
--
-- cover_id is the Open Library cover number as text. It is allowed to
-- be null for a book with no jacket — that is what the fallback cover
-- built in Phase 1 is for.
-- ------------------------------------------------------------
alter table public.shelves add column if not exists reading_title    text;
alter table public.shelves add column if not exists reading_author   text;
alter table public.shelves add column if not exists reading_cover_id text;

alter table public.shelves add column if not exists starter_title    text;
alter table public.shelves add column if not exists starter_author   text;
alter table public.shelves add column if not exists starter_cover_id text;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'shelves_reading_shape') then
    alter table public.shelves add constraint shelves_reading_shape
      check (
        (reading_title    is null or char_length(btrim(reading_title))  between 1 and 120)
        and (reading_author   is null or char_length(reading_author)   <= 80)
        and (reading_cover_id is null or char_length(reading_cover_id) <= 20)
        -- an author or a cover with no title is a record of nothing
        and (reading_title is not null or (reading_author is null and reading_cover_id is null))
      );
  end if;

  if not exists (select 1 from pg_constraint where conname = 'shelves_starter_shape') then
    alter table public.shelves add constraint shelves_starter_shape
      check (
        (starter_title    is null or char_length(btrim(starter_title))  between 1 and 120)
        and (starter_author   is null or char_length(starter_author)   <= 80)
        and (starter_cover_id is null or char_length(starter_cover_id) <= 20)
        and (starter_title is not null or (starter_author is null and starter_cover_id is null))
      );
  end if;
end
$$;


-- ------------------------------------------------------------
-- Nothing below this line changes data. These are checks you can run
-- straight after, to see for yourself that the five existing members
-- are untouched.
--
--   select user_id, name, username, bio, genres, fav_authors,
--          reading_title, starter_title
--     from public.shelves
--    order by joined;
--
-- Every new column should read NULL for everybody. If any of them
-- does not, something in this file is not what it claims to be.
-- ------------------------------------------------------------
