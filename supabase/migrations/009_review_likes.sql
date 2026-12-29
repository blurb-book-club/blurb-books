-- ============================================================
-- AGREEING WITH A REVIEW
--
-- One row per "this member thumbed up that review". A review is not a
-- row anywhere -- it is an object inside shelves.items -- so there is
-- no foreign key to point at, and review_id is the id the client wrote
-- into that object when the review was saved.
--
-- author_id is carried on the row even though review_id alone would
-- identify the review, for two reasons. It gives the row an owner, so
-- the likes on a shelf disappear with the account that holds them
-- rather than lingering as rows pointing at nothing. And it lets the
-- counts for one shelf be fetched in a single query instead of being
-- picked out of a table-wide scan.
--
-- Readable by everyone, like follows and like every shelf on this
-- site: a count only the person who pressed it can see is not a count.
-- Writing is restricted to the person doing the agreeing, which is
-- what stops anyone inflating their own reviews or taking back
-- somebody else's thumbs up.
--
-- What this cannot enforce: that review_id names a review that really
-- exists. A tampered-with client could insert a row against an invented
-- id. It would be invisible -- nothing renders a count for a review
-- that is not on a shelf -- and the damage is bounded by the member's
-- own account, so the alternative (a trigger scanning the author's
-- items on every insert) is not worth its cost here.
--
-- Additive only. Nothing above this line is altered, nothing is
-- dropped, and re-running the file is a no-op.
-- ============================================================

create table if not exists public.review_likes (
  review_id  text        not null check (char_length(review_id) between 1 and 40),
  author_id  uuid        not null references auth.users (id) on delete cascade,
  liker_id   uuid        not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),

  -- the pair is the key, so agreeing twice is impossible rather than
  -- merely discouraged -- the same shape follows uses
  primary key (review_id, liker_id),

  -- you cannot agree with yourself, mirroring follows_not_yourself
  constraint review_likes_not_your_own check (author_id <> liker_id)
);

-- the likes on one member's shelf, the direction the primary key does
-- not already cover
create index if not exists review_likes_author on public.review_likes (author_id);

alter table public.review_likes enable row level security;

-- Created only if absent, so this file stays safe to run again without
-- dropping a policy that is protecting live rows while it is replaced.
do $$
begin
  if not exists (select 1 from pg_policies
                 where schemaname='public' and tablename='review_likes'
                   and policyname='review likes are readable by everyone') then
    create policy "review likes are readable by everyone"
      on public.review_likes for select using (true);
  end if;

  if not exists (select 1 from pg_policies
                 where schemaname='public' and tablename='review_likes'
                   and policyname='a member agrees only as themselves') then
    create policy "a member agrees only as themselves"
      on public.review_likes for insert to authenticated
      with check (liker_id = auth.uid());
  end if;

  if not exists (select 1 from pg_policies
                 where schemaname='public' and tablename='review_likes'
                   and policyname='a member takes back only their own') then
    create policy "a member takes back only their own"
      on public.review_likes for delete to authenticated
      using (liker_id = auth.uid());
  end if;
end
$$;

-- so a thumbs up given on a phone shows on the same person's laptop
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname='supabase_realtime' and schemaname='public' and tablename='review_likes'
  ) then
    alter publication supabase_realtime add table public.review_likes;
  end if;
end
$$;
