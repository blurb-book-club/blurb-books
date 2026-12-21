/* ===================================================================
   admin-test.mjs — send one email to yourself, and only to yourself.

   Until this existed, the only way to find out what an email looked
   like in a real inbox was to set SENDING=on -- which arms every send
   path for every member at once. Testing by first removing the safety
   catch is the wrong way round, and it is how somebody ends up
   discovering a broken layout from a member rather than from Brevo.

   So this one send works while the lock is on. That is a deliberate
   hole in SENDING, and it is safe for exactly one reason:

       THE ADDRESS IS NEVER TAKEN FROM THE REQUEST.

   It comes from requireAdmin(), which is Supabase's answer to "whose
   session token is this". A caller cannot name a recipient, cannot
   pass a list, and cannot override it. The worst an attacker with a
   stolen admin session can do here is email themselves.

   Everything else is the real thing: the same buildEmail(), the same
   template row, the same footer sentence, the same signed unsubscribe
   link. A preview that renders differently from the send is a preview
   of nothing.

   It does NOT write to public.sends. That table answers "what has
   Blurb sent to its members", and a test to yourself is not an answer
   to that question -- it would make the history lie in the direction
   of looking busier than it is.
   =================================================================== */

import {
  requireAdmin, rest, json, env, sendOne, unsubUrlFor,
  blocklist, UNREACHABLE, readJson,
} from "../lib/club.mjs";
import { buildEmail, FOOTER_REASON, sender, BLURB } from "../lib/email.mjs";
import { picksFor } from "../lib/recommend.mjs";

/* Sample books, for testing the recommendation email as somebody whose
   own reader card is empty. Real picks are used whenever they exist --
   see below -- because a layout that only ever gets three tidy sample
   titles has not been tested against a 60-character one. */
const SAMPLE = [
  { title: "The Black Prism", author: "Brent Weeks", coverId: 6459308,
    reason: "Readers who love Brandon Sanderson and Robin Hobb both love this" },
  { title: "A Wizard of Earthsea", author: "Ursula K. Le Guin", coverId: 13617691,
    reason: "Readers who love Tolkien love this" },
  { title: "The Secret of Secrets", author: "Dan Brown", coverId: 15200463,
    reason: "New in Crime & thriller, which you read a lot of" },
];

export default async (request) => {
  if (request.method !== "POST") return json({ error: "POST only" }, 405);

  const gate = await requireAdmin(request);
  if (gate.error) return gate.error;

  /* The one address this function can reach. Read from the verified
     session and never from the body, which is the whole safety
     argument for working while SENDING is off. */
  const to = (gate.user.email || "").trim();
  if (!to) return json({ error: "That account has no email address." }, 400);
  if (UNREACHABLE.test(to)) {
    return json({ error: `${to} is a test domain; Brevo will not deliver to it.` }, 400);
  }

  const e = env();
  if (!e.brevo) return json({ error: "BREVO_API_KEY is not set." }, 503);
  if (!e.unsub) return json({ error: "UNSUB_SECRET is not set." }, 503);

  const body = await readJson(request);
  const key = String(body.key || "").trim();
  if (!/^[a-z][a-z0-9_]{1,40}$/.test(key)) return json({ error: "Which email?" }, 400);

  /* Your own unsubscribe still counts. Somebody who has unsubscribed and
     then presses "send me a test" has said two things, and Brevo would
     refuse it anyway -- better to say why than to show them an error
     from an API they have never heard of. */
  const block = await blocklist();
  if (block.complete && block.set.has(to.toLowerCase())) {
    return json({ error: `${to} is on the unsubscribe list, so nothing was sent.` }, 400);
  }

  const rows = await rest.select(
    "email_templates", `?select=*&key=eq.${encodeURIComponent(key)}&limit=1`);
  const tpl = rows && rows[0];
  if (!tpl) return json({ error: "Nothing is written for that one yet." }, 400);

  /* The recommendation email is the only one whose contents differ per
     person, so a test of it should contain YOUR five books rather than
     three samples -- that is the thing worth looking at. Falls back to
     samples when the engine returns nothing, so the layout can still be
     checked by somebody whose reader card is empty. */
  let books = null;
  let booksNote = "";
  if (/\{\{\s*books\s*\}\}/i.test(String(tpl.body || ""))) {
    const shelves = await rest.select(
      "shelves",
      "?select=user_id,name,username,genres,fav_authors,rec_book,items,joined"
      + `&user_id=eq.${encodeURIComponent(gate.user.id)}&limit=1`);
    const shelf = shelves && shelves[0];
    if (shelf) {
      try {
        const real = await picksFor(shelf, to);
        if (real.length) { books = real; booksNote = `your own ${real.length} picks`; }
      } catch (err) {
        booksNote = `the engine could not run (${String(err.message || err).slice(0, 120)}), so`;
      }
    }
    if (!books) { books = SAMPLE; booksNote = (booksNote || "your reader card produced nothing, so") + " three sample books"; }
  }

  const name = "";
  const unsubUrl = await unsubUrlFor(to);
  const html = buildEmail({
    subject:   tpl.subject,
    preheader: tpl.preheader || "",
    greeting:  (tpl.greeting || "Hello,").replace(/\{\{\s*name\s*\}\}/gi, name),
    body:      String(tpl.body || "").replace(/\{\{\s*name\s*\}\}/gi, name),
    footerReason: FOOTER_REASON[tpl.audience || key] || FOOTER_REASON.custom,
    unsubUrl,
    books,
  });

  const res = await sendOne({
    to, name: "", subject: `[test] ${tpl.subject}`, html,
    replyTo: BLURB.replyTo, sender, unsubUrl, tag: "blurb-test",
  });
  if (!res.ok) return json({ error: `Brevo refused it: ${res.error}` }, 502);

  return json({
    ok: true, to, subject: tpl.subject,
    books: books ? books.length : 0,
    note: booksNote,
  });
};
