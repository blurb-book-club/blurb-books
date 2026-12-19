-- ============================================================
-- Emails you can add yourself
--
-- PROPOSED. Not yet run. Additive, nothing dropped, safe to run
-- twice. Run it after 004_welcome_email.sql.
--
-- 004 gave the words a home. It did not give them a NAME: the
-- three emails the console knows about are a hardcoded list in
-- netlify/functions/admin-templates.mjs, and what each one is
-- called, who it goes to and the sentence under it all live in
-- that file. Which is correct for those three, because their
-- behaviour is code -- Supabase sends one, a webhook sends
-- another.
--
-- It is wrong for a fourth. An email Stefan writes in January to
-- announce February's book is not code. It is words, a name and
-- an audience, and nobody should need a pull request to add one.
--
-- So this file moves the describing part into the table, for
-- rows that need it. The three built-in emails ignore every
-- column below and keep their descriptions in code, because the
-- true thing about them -- that Blurb does not send the
-- confirmation -- is not something a row can tell you.
--
-- Nothing here sends anything, and nothing here changes what the
-- existing three rows say.
-- ============================================================


-- ------------------------------------------------------------
-- What it is called, and the line under it.
--
-- Both nullable. A built-in email leaves them null and the
-- console reads its name from code; an email somebody adds fills
-- them in, because otherwise it would appear in the list as its
-- own slug.
-- ------------------------------------------------------------
alter table public.email_templates add column if not exists name text;
alter table public.email_templates add column if not exists note text;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'email_templates_name_len') then
    alter table public.email_templates add constraint email_templates_name_len
      check (name is null or char_length(btrim(name)) between 1 and 60);
  end if;

  if not exists (select 1 from pg_constraint where conname = 'email_templates_note_len') then
    alter table public.email_templates add constraint email_templates_note_len
      check (note is null or char_length(note) <= 300);
  end if;
end
$$;


-- ------------------------------------------------------------
-- Who it is for.
--
-- This is not decoration and it is not the recipient list: the
-- console still never decides who an email goes to. It picks the
-- consent sentence in the footer -- FOOTER_REASON in
-- netlify/lib/email.mjs -- which is the one line in a Blurb email
-- that has to be literally true. The waiting list asked to be
-- told when the club was live and nothing more, and an email to
-- them must say so rather than claiming they ticked a box for
-- recommendations.
--
-- The three names match FOOTER_REASON's keys exactly. A fourth
-- name here would render an email with no consent line at all,
-- so the constraint is the point.
-- ------------------------------------------------------------
alter table public.email_templates add column if not exists audience text;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'email_templates_audience') then
    alter table public.email_templates add constraint email_templates_audience
      check (audience is null or audience in ('members', 'waiting', 'custom'));
  end if;
end
$$;


-- ------------------------------------------------------------
-- What sends it.
--
-- The console has to be able to say, truthfully, whether an email
-- goes out on its own. Getting this wrong in either direction is
-- bad: a row marked automatic that nothing sends is an email
-- nobody notices never arrived, and a row marked manual that a
-- webhook sends is an email going out that nobody thinks is on.
--
--   manual     somebody writes it here and sends it from the
--              Write tab. Everything added through the console is
--              this, because the plus button can write words and
--              cannot write a trigger.
--   automatic  a function sends it with nobody watching. Only the
--              welcome email, and only because welcome.mjs exists
--              and a database webhook calls it.
--   external   Supabase sends it. Only the confirmation, and only
--              because only Supabase can mint the link inside it.
--
-- Defaulted to 'manual' rather than left null, because an unknown
-- answer to "does this send itself" should read as no.
-- ------------------------------------------------------------
alter table public.email_templates
  add column if not exists kind text not null default 'manual';

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'email_templates_kind') then
    alter table public.email_templates add constraint email_templates_kind
      check (kind in ('manual', 'automatic', 'external'));
  end if;
end
$$;


-- ------------------------------------------------------------
-- Who added it, and whether it is still in the list.
--
-- archived_at rather than a delete. These are the words of mail
-- that went out in Blurb's name; a campaign that is finished with
-- should leave the list without leaving the record, and public.sends
-- keeps a copy of what was actually sent anyway. Nothing in the
-- console will offer to delete a row outright.
-- ------------------------------------------------------------
alter table public.email_templates
  add column if not exists created_by uuid references auth.users (id) on delete set null;

alter table public.email_templates add column if not exists archived_at timestamptz;

-- The list is always read as "everything still in it", so that is
-- what gets the index.
create index if not exists email_templates_live
  on public.email_templates (key) where archived_at is null;


-- ------------------------------------------------------------
-- Tell the truth about the three that are already here.
--
-- This is the one statement in this file that writes to existing
-- rows, and like 004's backfill it writes only to columns added
-- above, which are null or defaulted everywhere.
--
-- The console does not read these values for these three keys --
-- it uses the hardcoded descriptions, deliberately. They are set
-- anyway so that anybody reading the table directly is not told
-- that Blurb sends its own confirmation emails, which it does not.
-- ------------------------------------------------------------
update public.email_templates set kind = 'automatic' where key = 'welcome';
update public.email_templates set kind = 'external'  where key = 'confirm';
update public.email_templates set audience = 'waiting' where key = 'live' and audience is null;


-- ------------------------------------------------------------
-- Checks. Nothing below changes data.
--
--   select key, kind, audience, name from public.email_templates
--    where archived_at is null order by key;
--     -- expect three rows: confirm/external, live/manual/waiting,
--     --                    welcome/automatic. name null on all three.
-- ------------------------------------------------------------
