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
import { buildRecEmail } from "../lib/recemail.mjs";
import { clubNow } from "../lib/clubnow.mjs";
import { packageFor } from "../lib/recommend.mjs";
import { cardComplete } from "../engine/member.mjs";

/* ---------- the allow-list ----------

   You asked for two hard-coded addresses: yours and Alex's. The
   addresses themselves are NOT in this file, because
   blurb-book-club/blurb-books is a public repository and a personal
   email address committed to one is scraped within the day.

   So the list lives in a Netlify environment variable, TEST_ONLY_TO,
   as comma-separated addresses, and this function refuses anything
   that is not on it.

   WITH THE VARIABLE UNSET THIS IS STILL NOT OPEN. The address has
   never come from the request -- it comes from requireAdmin(), which is
   Supabase's answer to "whose session token is this" -- so the list is
   a second lock on top of the first, not the only one. An empty list
   means "whichever admin is signed in, to their own address", which is
   what this function did before the list existed.

   Set it in Netlify -> Site configuration -> Environment variables:
       TEST_ONLY_TO = you@example.com,alex@example.com */
function allowedToTest(address) {
  const raw = String(process.env.TEST_ONLY_TO || "").trim();
  if (!raw) return { ok: true, why: "", listed: false };

  const list = raw.split(/[,;\s]+/).map((a) => a.trim().toLowerCase()).filter(Boolean);
  if (list.includes(address.toLowerCase())) return { ok: true, why: "", listed: true };

  /* Deliberately does not print the list. Somebody who has got this
     far already holds an admin session; there is no reason to hand
     them two more addresses on the way out. */
  return { ok: false, why: `${address} is not on the test allow-list.`, listed: true };
}

/* Sample books, for testing the recommendation email as somebody whose
   own reader card is empty AND who is the only admin with a card. Real
   picks are used whenever they exist -- see below -- because a layout
   that only ever gets three tidy sample titles has not been tested
   against a sixty-character one. */
const SAMPLE = {
  cards: [
    { id: "s1", title: "The Black Prism", author: "Brent Weeks", year: 2010,
      genre: "Fantasy", coverId: 6459308, coverIdEn: null, goodreadsId: "7165935",
      hook: "Guile is the Prism, the most powerful man in the world.",
      rating: { value: 4.12, votes: 180216 },
      reason: "Loved by readers of both Brandon Sanderson and Robin Hobb",
      reasonKind: "similarBoth" },
    { id: "s2", title: "A Wizard of Earthsea", author: "Ursula K. Le Guin", year: 1968,
      genre: "Fantasy", coverId: 13617691, coverIdEn: null, goodreadsId: "13642",
      hook: "Ged was the greatest sorcerer in all Earthsea, but once he was called Sparrowhawk.",
      rating: { value: 4.02, votes: 332651 },
      reason: "A favourite with Tolkien readers", reasonKind: "similar" },
    { id: "s3", title: "The Secret of Secrets", author: "Dan Brown", year: 2025,
      genre: "Crime & thriller", coverId: 15200463, coverIdEn: null, goodreadsId: "",
      hook: "Robert Langdon travels to Prague to attend a lecture given by Katherine Solomon.",
      rating: null,
      reason: "New in Crime & thriller, which you read a lot of", reasonKind: "genre" },
  ],
  lead: { kind: "statedAuthorNone", author: "Robin Hobb", title: "The Black Prism" },
  genre: "Fantasy",
  alsoRead: [],
  critics: [],
  filledWithClubFavourites: 0,
};

/* ---------- whose reader card the test is built from ----------

   The signed-in admin's own, whenever they have one. That is the whole
   point of the test: Alex pressing "send it to me" should see Alex's
   books, scored from Alex's authors and genres.

   When they have no shelf row at all -- an admin account that never
   joined the club -- it falls back to another admin who does have a
   complete card, oldest first. Deliberately not a hard-coded user id:
   an id in a public repository is one more thing to keep correct, and
   "the founding admin" is a fact the database already knows. In
   practice this resolves to Stefan, who joined first.

   The address stays the signed-in admin's either way. Only the TASTE is
   borrowed, never the recipient. */
async function shelfToScore(gate) {
  const COLS = "?select=user_id,name,username,genres,fav_authors,rec_book,items,joined";

  const own = await rest.select(
    "shelves", COLS + `&user_id=eq.${encodeURIComponent(gate.user.id)}&limit=1`);
  if (own && own[0]) return { shelf: own[0], borrowed: false };

  try {
    const admins = await rest.select("club_admins", "?select=user_id");
    const ids = (admins || []).map((a) => a.user_id).filter(Boolean);
    if (!ids.length) return { shelf: null, borrowed: false };
    const rows = await rest.select(
      "shelves",
      COLS + `&user_id=in.(${ids.map(encodeURIComponent).join(",")})`
           + "&order=joined.asc&limit=5");
    for (const row of rows || []) {
      if (cardComplete(row)) return { shelf: row, borrowed: true, who: row.username || row.name };
    }
  } catch { /* fall through to the samples */ }

  return { shelf: null, borrowed: false };
}

/** Builds and sends the recommendation email to one admin, themselves. */
async function sendRecommendationTest(gate, to) {
  const found = await shelfToScore(gate);

  let pack = null;
  let note = "";
  if (found.shelf) {
    try {
      pack = await packageFor(found.shelf, to);
      if (!pack.cards.length) { pack = null; note = "that reader card produced nothing, so "; }
    } catch (err) {
      pack = null;
      note = `the engine could not run (${String(err.message || err).slice(0, 120)}), so `;
    }
  }
  if (!pack) {
    pack = SAMPLE;
    note = (note || "there is no reader card to score, so ") + "three sample books";
  } else {
    note = (found.borrowed ? `${found.who}'s reader card` : "your own reader card")
         + ` produced ${pack.cards.length} `
         + (pack.cards.length === 1 ? "book" : "books")
         + (pack.filledWithClubFavourites
             ? ` (${pack.filledWithClubFavourites} of them the club's favourites)` : "");
  }

  /* The real thing: the same club lookup the daily send does. */
  const club = await clubNow();

  const name = (found.shelf && !found.borrowed ? found.shelf.name : "") || "";
  const firstName = String(name).trim().split(/\s+/)[0] || "";

  const unsubUrl = await unsubUrlFor(to);
  const built = buildRecEmail(pack, { firstName, unsubUrl, club });

  const res = await sendOne({
    to, name, subject: `[test] ${built.subject}`, html: built.html,
    replyTo: BLURB.replyTo, sender, unsubUrl, tag: "blurb-test",
  });
  if (!res.ok) return json({ error: `Brevo refused it: ${res.error}` }, 502);

  return json({
    ok: true, to, subject: built.subject, preheader: built.preheader,
    books: pack.cards.length, note,
    club: club ? `${club.title} \u2014 ${club.author}` : "(the front page could not be read)",
  });
}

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

  /* The second lock. See allowedToTest() above: the first lock is that
     `to` came from the session and not from the request. */
  const allow = allowedToTest(to);
  if (!allow.ok) return json({ error: allow.why }, 403);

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

  /* ---------- the recommendation email takes a different road ----------

     Its words are netlify/lib/reccopy.mjs and its layout is
     netlify/lib/recemail.mjs, so there is no template row to read and
     no body to render. What there IS, and what makes this test worth
     doing at all, is that it is built from THE SIGNED-IN PERSON'S OWN
     READER CARD -- so when Alex presses "send it to me" he gets Alex's
     books, scored from Alex's authors and genres, not a copy of mine.

     Everything else is the real thing: the same packageFor(), the same
     buildRecEmail(), the same footer sentence, the same signed
     unsubscribe link. A preview that renders differently from the send
     is a preview of nothing. */
  if (key === "recommend") {
    const outcome = await sendRecommendationTest(gate, to);
    return outcome;
  }

  const rows = await rest.select(
    "email_templates", `?select=*&key=eq.${encodeURIComponent(key)}&limit=1`);
  const tpl = rows && rows[0];
  if (!tpl) return json({ error: "Nothing is written for that one yet." }, 400);

  /* Any other email that happens to carry {{books}} renders it as
     nothing, which is exactly what it will do when sent. */
  const books = null;
  const booksNote = "";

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
