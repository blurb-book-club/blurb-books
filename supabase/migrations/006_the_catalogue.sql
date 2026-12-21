-- ============================================================
-- The catalogue, and the claim that stops a second one going out
--
-- PROPOSED. Not yet run. Additive, nothing dropped, safe to run
-- twice. Run it after 005_more_emails.sql.
--
-- Three things, and none of them takes anything away:
--
--   1. public.catalogue         -- the 1,277 books the recommendation
--      engine scores against.
--   2. public.catalogue_authors -- "readers who love X also love Y",
--      the engine's second signal.
--   3. shelves.recommended_at   -- so the day-after email can only be
--      sent once, the same way welcomed_at works for the welcome.
--
-- Nothing here sends anything, and nothing here fills the two tables:
-- they are created empty and loaded afterwards by tools/push_catalogue.py.
-- Sending stays behind SENDING in Netlify's environment, exactly as
-- every other email does.
--
--
-- WHY THE CATALOGUE IS IN THE DATABASE AND NOT IN THE REPOSITORY
--
-- The engine needs all 1,277 books in memory to score a reader, and a
-- Netlify function can only read what was deployed with it or what it
-- can fetch. The obvious answer -- commit data/books.json -- is the one
-- that cannot be taken: the file's own source line reads "Open Library
-- and Google Books", this repository is public, and Google Books'
-- descriptions may not be redistributed. See .gitignore.
--
-- So it goes here instead. The table is private -- row level security
-- on with no policies, like email_templates, so only the secret key in
-- Netlify's environment can read it and no browser ever can. Nothing is
-- published, and the catalogue can be refreshed by re-running the push
-- script rather than by a deploy.
-- ============================================================


-- ------------------------------------------------------------
-- public.catalogue
--
-- One row per book, column for column with data/books.json in the
-- bookshop CRM, because the engine's scoring was written against that
-- shape and must not be asked to read a second one. The names are
-- snake_case to match the rest of this schema; netlify/lib/catalogue.mjs
-- does the one mapping back to the camelCase the engine expects, in one
-- place, so a renamed column fails loudly in a file rather than quietly
-- in a score.
--
-- Note what is NOT here: no user_id, no foreign key, no reference to a
-- member. This table is a reference work. It is the only table in the
-- database that holds nothing about anybody.
-- ------------------------------------------------------------
create table if not exists public.catalogue (
  -- Open Library's work key, which is what the CRM uses as an id and
  -- what similar-author recommendations point at. Text, not a uuid:
  -- it is somebody else's identifier and inventing our own would mean
  -- a translation table nobody needs.
  id               text        primary key check (id ~ '^OL[0-9]+W$'),
  work_key         text,

  title            text        not null check (char_length(btrim(title)) between 1 and 400),
  author           text,
  -- Open Library's own author identifier, e.g. OL2379926A. Carried for
  -- fidelity with books.json; the engine does not read it. The key into
  -- catalogue_authors below is a DIFFERENT thing -- a flattened author
  -- NAME ("janeausten"), computed from book.author by authorKey() in
  -- netlify/engine/import.js, so that "HP Lovecraft" and
  -- "H. P. Lovecraft" land on the same entry. The two must not be
  -- confused: joining this column to that table matches nothing.
  author_key       text,
  year             integer,
  published        text,
  series           text,

  -- Open Library's cover id. Null is meaningful and common: the email
  -- shows no jacket rather than a broken one.
  cover_id         bigint,

  -- One of the thirteen. Deliberately the same constraint as
  -- shelves.genres from 001_reader_card.sql, because the whole reason
  -- this engine can read a Blurb member is that the reader card's
  -- thirteen genres and the catalogue's thirteen are the same thirteen
  -- spelled the same way. If they ever drift, this check is where it
  -- gets caught -- at the point of loading, not at the point of
  -- recommending nothing to somebody.
  genre            text        not null,

  -- Open Library's subject tags: the raw material of the taste profile
  -- in matching.js. text[] rather than jsonb for the same reason
  -- shelves.genres is -- it is the thing the database can check.
  subjects         text[]      not null default '{}',

  rating           numeric(4,2) check (rating is null or rating between 0 and 5),
  goodreads_id     text,
  goodreads_rating numeric(4,2) check (goodreads_rating is null or goodreads_rating between 0 and 5),

  -- The corroboration the engine will not recommend a book without.
  -- not null with a default of zero rather than nullable: every
  -- comparison in matching.js is ">=", and null >= 200 is null, which
  -- is not false. A missing vote count must read as "nobody has read
  -- it", not as "skip this test".
  goodreads_votes  integer     not null default 0 check (goodreads_votes >= 0),
  ol_votes         integer     not null default 0 check (ol_votes >= 0),
  shelved          integer     not null default 0 check (shelved >= 0),

  recent           boolean     not null default false,

  -- A blurb from somewhere. The engine reads this in exactly one place
  -- and only asks whether it exists -- a book with nothing written
  -- about it anywhere does not go in a recommendation. Blurb never
  -- shows the text.
  description      text,

  -- A prize or a list: {"source": "...", "label": "...", "announced": "..."}.
  -- The engine treats it as a vouch, which is the point -- the New York
  -- Times' ten best of the year were three weeks old when the CRM was
  -- written, so nobody had rated them anywhere yet.
  acclaim          jsonb,

  -- Why this book is held back from recommendations, or null if it is
  -- not held back. A sentence, not a flag, because the useful question
  -- is never "is it excluded" but "why is that excluded".
  --
  -- This exists because of one real book. On 2026-12-10 a reader whose
  -- only answers were three genres was recommended "Educart CBSE Class
  -- 10 Science Question Bank 2026-27". Nothing in the engine was wrong:
  -- the book is tagged "Science & ideas", 204 people have it on a shelf,
  -- it is from 2026, and it has a description. Every test it was given,
  -- it passed. It is simply not a book you recommend to a reader.
  --
  -- That is a fact about the catalogue, not about the scoring, so it is
  -- fixed here rather than in matching.js -- which stays byte for byte
  -- the code that has been tested on real readers.
  --
  -- Nothing is deleted. The row stays, with its reason recorded, so the
  -- list of what has been held back can be read at any time:
  --
  --   select title, author, excluded_reason from public.catalogue
  --    where excluded_reason is not null order by title;
  --
  -- and so letting one back in is one UPDATE setting it to null, rather
  -- than a re-import of something that was thrown away.
  excluded_reason  text        check (excluded_reason is null
                               or char_length(btrim(excluded_reason)) between 1 and 200),

  refreshed_at     timestamptz not null default now()
);

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'catalogue_genre_allowed') then
    alter table public.catalogue add constraint catalogue_genre_allowed
      check (
        genre = any (array[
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
        ])
      );
  end if;
end
$$;

alter table public.catalogue enable row level security;

-- Deliberately no policies, for the same reason email_templates has
-- none: with row level security on and nothing granted, the publishable
-- key the browser carries can neither read this table nor write to it,
-- and only the secret key -- which lives in Netlify's environment and
-- never reaches a browser -- can touch it. Nothing in a page needs it;
-- the recommendations arrive by email, already chosen.
--
-- It also means the descriptions stay unpublished, which is the
-- condition this data is here under at all.

comment on table public.catalogue is
  'The 1,277 books the recommendation engine scores against. Loaded by '
  'tools/push_catalogue.py from the bookshop CRM. Private: no RLS '
  'policies, so only the secret key can read it. Holds no member data.';

-- The engine reads the whole table once per run and filters in
-- JavaScript, so it needs no index for its own sake. This one is for
-- the push script, which upserts by id, and for anybody looking a book
-- up by hand in the SQL editor.
create index if not exists catalogue_by_genre on public.catalogue (genre);


-- ------------------------------------------------------------
-- public.catalogue_authors
--
-- "Readers who loved Jane Austen also loved these." Built offline by
-- the CRM's tools/fetch_recommendations.py from Open Library's reading
-- logs, 24 authors deep at the time of writing.
--
-- The payload is jsonb rather than a table of its own, and this is the
-- one place in the schema where that is the right answer: it is a
-- ranked list of {id, score, co, share} that only matching.js reads,
-- it is replaced wholesale every time it is rebuilt, and nothing will
-- ever query inside it in SQL. Modelling it as rows would buy a join
-- nobody needs and a migration every time the scorer gains a field.
-- ------------------------------------------------------------
create table if not exists public.catalogue_authors (
  -- The flattened author NAME, lowercased with everything but letters
  -- and digits removed: "Jane Austen" -> "janeausten". Not Open
  -- Library's author id, and not catalogue.author_key. matching.js
  -- looks entries up with authorKey(name) from import.js, so the
  -- spelling has to be that function's, which is what this check
  -- enforces.
  author_key   text        primary key check (author_key ~ '^[a-z0-9]{2,80}$'),
  author       text        not null,
  fans         integer     not null default 0 check (fans >= 0),

  -- [{ "id": "OL20867W", "score": 0.0253, "co": 704, "share": 0.05 }, ...]
  books        jsonb       not null default '[]'::jsonb
                           check (jsonb_typeof(books) = 'array'),

  refreshed_at timestamptz not null default now()
);

alter table public.catalogue_authors enable row level security;
-- No policies, same as public.catalogue above.

comment on table public.catalogue_authors is
  'Author-to-author affinity, the engine''s second signal. Optional: '
  'without it the engine produces no "similar" matches and says so by '
  'simply not producing them.';


-- ------------------------------------------------------------
-- shelves.recommended_at
--
-- The moment the day-after recommendation email went out, or null if
-- it never did.
--
-- This is welcomed_at again, for the same reason and with the same
-- mechanism: the send is claimed with a conditional UPDATE, so the
-- database decides who got there first rather than the function. A
-- scheduled function is no more a promise of exactly once than a
-- webhook is -- Netlify can run one twice, and two overlapping runs
-- would otherwise both read null and both send.
--
-- Nullable with no default, like every column added since launch.
-- ------------------------------------------------------------
alter table public.shelves add column if not exists recommended_at timestamptz;

comment on column public.shelves.recommended_at is
  'When the day-after recommendation email was sent. Null means never. '
  'Set by the recommend function, which claims the row before sending '
  'and puts the claim back if it does not.';

-- The function asks for exactly one thing: members with no
-- recommendation yet who joined more than a day ago. A partial index is
-- the right shape -- it stays small forever, because a row leaves it
-- the moment it is sent.
create index if not exists shelves_awaiting_recommendation
  on public.shelves (joined) where recommended_at is null;


-- ------------------------------------------------------------
-- Backfill: everybody who is already here joined weeks ago.
--
-- This is the one statement in this file that writes to existing rows,
-- and it writes only to the column added nine lines ago, which is null
-- everywhere. It cannot touch anything that was here before.
--
-- Without it, switching the recommendation email on would send all six
-- existing members a note timed to a day after a signup that happened
-- in November.
--
-- now() rather than their joined date, because this is not a record of
-- when they were recommended to -- they were not. It is a record of the
-- decision not to.
--
-- Reversible, with one caveat worth knowing: setting somebody's
-- recommended_at back to null puts them in the next run's audience only
-- if they joined inside RECENT_DAYS (30, in netlify/lib/recommend.mjs).
-- That window is the second guard -- it is what stops a member who
-- scores no matches from being reconsidered every morning forever. All
-- six existing members are older than it, so nulling their column does
-- nothing. They get a recommendation email by hand, from the console,
-- if you want them to have one.
-- ------------------------------------------------------------
update public.shelves
   set recommended_at = now()
 where recommended_at is null;


-- ------------------------------------------------------------
-- Checks. Nothing below changes data.
--
--   select count(*) from public.catalogue;
--     -- expect 0 now, 1277 after tools/push_catalogue.py has run
--
--   select title, author, excluded_reason from public.catalogue
--    where excluded_reason is not null;
--     -- what is being held back, and why. Expect one row after the
--     -- first push: the CBSE question bank.
--
--   select count(*) from public.catalogue_authors;
--     -- expect 0 now, 24 after the push
--
--   select count(*) filter (where recommended_at is null) as awaiting,
--          count(*)                                       as members
--     from public.shelves;
--     -- expect awaiting = 0: everybody here now is accounted for
--
--   select count(*) from public.catalogue where genre not in (
--     select unnest(genres) from public.shelves where genres is not null);
--     -- not a test, just interesting: genres in the catalogue that
--     -- nobody in the club has ticked
-- ------------------------------------------------------------
