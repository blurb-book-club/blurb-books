-- ============================================================
-- The welcome email
--
-- PROPOSED. Not yet run. Additive, nothing dropped, safe to run
-- twice. Run it after 003_club_reads.sql.
--
-- Two things, and neither takes anything away:
--
--   1. shelves.welcomed_at  -- so a welcome can only be sent once.
--   2. public.email_templates -- so the words live where you can
--      edit them, instead of inside a function nobody can reach
--      without a pull request.
--
-- Nothing here sends anything. Sending stays behind SENDING in
-- Netlify's environment, exactly as every other email does.
-- ============================================================


-- ------------------------------------------------------------
-- shelves.welcomed_at
--
-- The moment the welcome email went out, or null if it never did.
--
-- This column is the whole reason a welcome email is safe to
-- automate. A webhook is not a promise of exactly once: Supabase
-- retries a call that times out, and a request that succeeded
-- slowly looks exactly like one that failed. Without somewhere to
-- write "already done", a slow network is indistinguishable from a
-- new member, and the second email has already arrived by the time
-- anybody notices.
--
-- It lives on shelves rather than in a table of its own because it
-- is a fact about the member, there is exactly one per member, and
-- a join nobody needs is a join that will eventually be got wrong.
--
-- Nullable with no default, like every other column added since
-- launch: the five people already in the club did not get a welcome
-- email and must not be sent one now.
-- ------------------------------------------------------------
alter table public.shelves add column if not exists welcomed_at timestamptz;

comment on column public.shelves.welcomed_at is
  'When the welcome email was sent. Null means never. Set by the '
  'welcome function, which refuses to send if it is already set.';

-- The function looks up exactly one thing: members with no welcome
-- yet. A partial index is the right shape for that -- it stays small
-- forever, because a row leaves it the moment it is welcomed.
create index if not exists shelves_awaiting_welcome
  on public.shelves (user_id) where welcomed_at is null;


-- ------------------------------------------------------------
-- Backfill: everybody who is already here has already arrived.
--
-- This is the one line in this file that writes to existing rows,
-- and it writes only to the column added four lines ago, which is
-- null everywhere. It cannot touch anything that was here before.
--
-- Without it, switching the welcome email on would mail every
-- existing member a note congratulating them on joining a club they
-- have been in for weeks.
--
-- now() rather than their joined date, because this is not a record
-- of when they were welcomed -- they were not. It is a record of
-- the decision not to.
-- ------------------------------------------------------------
update public.shelves
   set welcomed_at = now()
 where welcomed_at is null;


-- ------------------------------------------------------------
-- public.email_templates
--
-- An email that nobody writes at the moment it is sent still has to
-- be written by somebody, somewhere. The choice is between a string
-- inside netlify/lib and a row in a table, and the string loses:
-- changing it would mean a pull request, a review and a deploy to
-- fix a typo in a sentence that goes to every new member.
--
-- So the words live here, and the console edits them. The send is
-- automatic; the writing stays human.
--
-- Keyed by a name rather than a uuid because there is exactly one
-- welcome email and code has to be able to ask for it by name.
-- ------------------------------------------------------------
create table if not exists public.email_templates (
  key        text        primary key
                         check (key ~ '^[a-z][a-z0-9_]{1,40}$'),

  -- the same four fields the console's composer already writes, so
  -- the same buildEmail() renders this and a hand-written send, and
  -- the preview of one is as true as the preview of the other
  subject    text        not null check (char_length(btrim(subject)) between 1 and 140),
  preheader  text                 check (char_length(preheader) <= 160),
  greeting   text                 check (char_length(greeting)  <= 60),
  body       text        not null check (char_length(btrim(body)) between 1 and 20000),

  -- who last touched it, kept for the same reason public.sends keeps
  -- it: an email that goes out by itself should still be traceable
  -- to a person who wrote the words
  updated_at timestamptz not null default now(),
  updated_by uuid        references auth.users (id) on delete set null
);

alter table public.email_templates enable row level security;

-- Deliberately no policies. With row level security on and nothing
-- granted, the publishable key the browser carries can neither read
-- this table nor write to it, and only the secret key -- which lives
-- in Netlify's environment and never reaches a browser -- can touch
-- it. The console reaches it through a function, like everything
-- else it reads.
--
-- That matters more than it looks: this table is the text of an
-- email that will be sent, by Blurb, to every person who joins. It
-- is the last table in the database that should be writable from a
-- page.


-- ------------------------------------------------------------
-- The starting words.
--
-- on conflict do nothing, so running this file again never
-- overwrites what somebody has since written in the console. The
-- draft below is a placeholder with the right shape, not finished
-- copy -- it is meant to be rewritten before sending is switched on.
-- ------------------------------------------------------------
insert into public.email_templates (key, subject, preheader, greeting, body)
values (
  'welcome',
  'Welcome to Blurb',
  'Your shelf is ready.',
  'Hello,',
  'You have a shelf now. It is empty, which is the only problem with it.' || E'\n\n'
  || '## Put something on it' || E'\n\n'
  || 'Write down what you thought of the last book you finished. Three stars with '
  || 'a reason is worth more than five out of politeness, and it is the reason '
  || 'people will read.' || E'\n\n'
  || '## One book a month, chosen together' || E'\n\n'
  || 'Everyone nominates, everyone votes, and the winner is what the club reads. '
  || 'You can see what is on the ballot right now.' || E'\n\n'
  || '[Open your shelf](https://blurb-books.com)'
)
on conflict (key) do nothing;


-- ------------------------------------------------------------
-- The announcement.
--
-- Unlike the other two this one is sent by a person, once, from the
-- Write tab. It is kept here anyway for a duller reason: it gets
-- written weeks before it is sent, by two people, and a draft that
-- lives in one browser's local storage is a draft that is one cleared
-- cache away from gone.
--
-- Dollar-quoted rather than concatenated, because the copy has
-- apostrophes in it and ''doubling'' every one of them is how a typo
-- gets into an email that goes to everybody at once.
-- ------------------------------------------------------------
insert into public.email_templates (key, subject, preheader, greeting, body)
values (
  'live',
  'Blurb is open',
  'You asked to hear when the book club was live. It is.',
  'Hello,',
  $body$A while ago you left your email on a nearly empty page and asked to hear when Blurb was ready. Thank you for waiting.

## What it is

You get a shelf. You put books on it and write down what you honestly thought — three stars with a reason is worth more than five out of politeness, and it is the reason people will read.

Everyone else has a shelf too, and you can read theirs.

## One book a month, chosen together

Anyone can nominate a book. Everyone votes. Whatever wins is what the club reads that month.

[Claim your shelf](https://blurb-books.com)$body$
)
on conflict (key) do nothing;


-- ------------------------------------------------------------
-- The confirmation email.
--
-- This one is NOT sent by Blurb. Supabase sends it, because only
-- Supabase can mint the link inside it, and that link is the entire
-- point of the email. Nothing in netlify/functions will ever send
-- this row.
--
-- It lives here anyway so that the words are written in the same
-- place as every other Blurb email instead of in a dashboard
-- somebody has to remember exists. The console renders it with the
-- same buildEmail() as the rest, and hands back HTML to paste into
-- Supabase -> Authentication -> Email Templates -> Confirm signup.
--
-- {{ .ConfirmationURL }} is Supabase's placeholder, not Blurb's. It
-- must survive into the HTML exactly as written or the link in the
-- email goes nowhere.
-- ------------------------------------------------------------
insert into public.email_templates (key, subject, preheader, greeting, body)
values (
  'confirm',
  'Confirm your email address',
  'One link and your shelf is ready.',
  'Hello,',
  'Nearly there. Press the button and your Blurb account is yours.' || E'\n\n'
  || '[Confirm your email]({{ .ConfirmationURL }})' || E'\n\n'
  || 'If you did not try to join Blurb, you can ignore this — nothing was '
  || 'created and nobody has your address.'
)
on conflict (key) do nothing;


-- ------------------------------------------------------------
-- Checks. Nothing below changes data.
--
--   select key, subject, updated_at from public.email_templates;
--     -- expect one row, 'welcome'
--
--   select count(*) filter (where welcomed_at is null) as awaiting,
--          count(*)                                    as members
--     from public.shelves;
--     -- expect awaiting = 0: everybody here now is already accounted for
-- ------------------------------------------------------------
