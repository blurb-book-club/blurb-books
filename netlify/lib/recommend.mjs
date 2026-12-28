/* ===================================================================
   recommend.mjs — who is due a recommendation email, and what goes in it.

   Split out from the function that sends it for one reason: the console
   needs to answer "who would get this, and what would they get?"
   without sending anything. Both read this file, so the dry run and the
   real thing can never drift into two different audiences.

   Nothing in here sends, claims, or writes. It reads.
   =================================================================== */

import { rest, authUsers, blocklist, UNREACHABLE } from "./club.mjs";
import { loadCatalogue } from "./catalogue.mjs";
import { toCustomer } from "../engine/member.mjs";
import { matchesFor, moreInGenre, acclaimedFor } from "../engine/matching.js";
import { allBooks } from "../engine/api.js";

/* "A day after they sign up", with four hours of slack. The run is
   daily and not to the minute, so a strict 24 would mean somebody who
   joined at 09:05 waits until the run after next -- nearly two days. */
export const DUE_AFTER_HOURS = 20;

/* How far back the run will look. This is the second guard, after
   shelves.recommended_at, and it is what stops a member who scores no
   matches from being reconsidered every morning forever.
   006_the_catalogue.sql's backfill refers to this number: nulling
   somebody's recommended_at puts them back in the audience only if they
   joined inside this window. Anyone older gets theirs by hand, from the
   console. */
export const RECENT_DAYS = 30;

/* A ceiling per run. With a club this size the real number is one or
   two, and a run that suddenly has four hundred people in it is a sign
   of something wrong -- most likely recommended_at having been cleared
   by accident. Better to send 25 and leave the rest for tomorrow than
   to find out by having sent four hundred. */
export const MAX_PER_RUN = 25;

/* THREE full cards, not five.

   The engine's own cap is five and the email used to show all five,
   which made a long scroll where the fourth and fifth books were
   strictly worse matches than the first three -- the list is sorted by
   score, so the tail of it is by definition the part the engine is
   least sure about. Three cards is the email; whatever else matched is
   left for the next one.

   The books below the cards ("More in Fantasy", the critics' picks)
   are a different thing: one line each, no blurb, no button, so they
   cost a reader almost nothing to skip and are drawn from a different
   question entirely. */
export const MAX_CARDS = 3;

/* Kept as the old name so nothing that imports it breaks, and still
   what the engine is asked for: scoring more than we show is how a
   card that turns out to be unusable (no cover, no description) can be
   replaced rather than leaving a hole. */
export const MAX_BOOKS = 5;

const hoursAgo = (h) => new Date(Date.now() - h * 3600_000).toISOString();

/**
 * Everybody the run will consider, each with a verdict.
 *
 * Every member who is due is returned, including the ones that will be
 * skipped, each with `ok` and `why`. The console shows the lot: "three
 * due, one sending, two without a reader card" is a useful thing to be
 * able to see, and a filtered list that quietly returns one row is not.
 */
/**
 * @param {object}  [opts]
 * @param {boolean} [opts.needBlocklist] true for a real send, false for a preview.
 *
 * The real sender cannot proceed without the unsubscribe list: emailing
 * somebody who has asked you to stop is the one mistake here that cannot
 * be taken back, and an unreadable list means we do not know. So it
 * refuses, and every member comes back unsendable.
 *
 * The dry run is the opposite case. It sends nothing, and it exists to
 * be useful BEFORE the sending machinery is wired up -- which is exactly
 * when BREVO_API_KEY is most likely to be missing. Blanking out
 * everybody's picks at that moment makes the one tool that could have
 * shown you the engine working show you nothing instead.
 *
 * So the check is skipped there, and each member is marked
 * blocklistUnknown so the console can say plainly that this one
 * condition has not been tested rather than implying it passed.
 */
/* Enough of a reader card to build an email from.

   The engine's own cardComplete() wants genres AND at least one named
   author, and this used to use it. That cost Luca his email. He ticked
   Biography & memoir, History & politics, Literary fiction and Science
   & ideas and named nobody, and the engine builds him three cards, two
   tail sections and a critics list out of the genres alone -- a whole
   email, already, sitting unsent because of a field he left blank.

   Of eleven members, three named an author. Holding the other eight
   back until they fill in a box they have already walked past is a
   rule that protects nobody and silences the thing the club is for.

   Genres alone are a weaker signal and the email says so rather than
   hiding it: the subject names the shelf instead of an author, the
   opening is "a few new arrivals from the shelves you said you read",
   and every card reason is genre-shaped. Nothing in it claims to know
   more about them than they told us.

   cardComplete() is NOT changed. It lives in netlify/engine, which is
   a copy of the CRM's and is not edited here, and it is still exactly
   right for what admin-test.mjs asks it: which admin's card is rich
   enough to stand in for somebody else's in a test send. The question
   "can this card carry an email" and the question "is this card
   filled in" are different questions, and they now have different
   functions. */
export function cardUsable(shelf) {
  const genres = Array.isArray(shelf.genres) ? shelf.genres : [];
  return genres.length > 0;
}

export async function audience({ needBlocklist = true } = {}) {
  const due = await rest.select(
    "shelves",
    "?select=user_id,name,username,genres,fav_authors,rec_book,items,joined"
    + `&recommended_at=is.null`
    + `&joined=lte.${encodeURIComponent(hoursAgo(DUE_AFTER_HOURS))}`
    + `&joined=gte.${encodeURIComponent(hoursAgo(RECENT_DAYS * 24))}`
    + `&order=joined.asc&limit=${MAX_PER_RUN}`,
  );
  if (!due || !due.length) return { members: [], blockComplete: true };

  /* One read each for the three things every member is checked against,
     rather than three reads per member. */
  const [users, prefs, block] = await Promise.all([
    authUsers(),
    rest.select("member_prefs", "?select=user_id,email_ok&email_ok=is.true"),
    blocklist(),
  ]);

  const addressOf = new Map(users.map((u) => [u.id, (u.email || "").trim()]));
  const optedIn = new Set((prefs || []).map((p) => p.user_id));

  const members = due.map((shelf) => {
    const address = addressOf.get(shelf.user_id) || "";
    const verdict = (why) => ({ shelf, address, ok: false, why });

    /* The order of these is the order of certainty, not the order of
       importance: a missing address is a fact, a missing tick is a
       choice, and saying "they have not ticked the box" about somebody
       whose account cannot even be read would be a lie. */
    if (!address) return verdict("no address on the account yet");
    if (UNREACHABLE.test(address)) return verdict("a test address");
    if (!block.complete && needBlocklist) {
      return verdict("the unsubscribe list could not be read");
    }
    if (block.complete && block.set.has(address.toLowerCase())) {
      return verdict("has unsubscribed");
    }

    /* The two conditions you asked for, and they are not the same
       condition. A filled-in reader card says what they like; it does
       not say they want email. member_prefs.email_ok is the only thing
       that says that, and it is the one that has to be true. */
    if (!optedIn.has(shelf.user_id)) return verdict("did not tick the box for recommendations");
    if (!cardUsable(shelf)) return verdict("reader card has no genres");

    return {
      shelf, address, ok: true, why: "",
      /* True only in a preview that skipped the check. The sender never
         produces this, because it never gets past the branch above. */
      blocklistUnknown: !block.complete,
    };
  });

  return { members, blockComplete: block.complete };
}


/* ===================================================================
   WHAT GOES IN ONE READER'S EMAIL

   Three full cards, a short list under them, the critics' picks, and
   enough about each book that the email builder has to make no
   decisions of its own. The builder draws; this file decides.

   The split matters because of the test send and the dry run: all
   three paths -- the daily send, "send it to me", and "who would get
   this?" -- come through here, so what you preview is what arrives.
   =================================================================== */

import { REC, reasonLine, fill } from "./reccopy.mjs";

/* ---------- the one-line hook ----------

   The first sentence of the book's own description, not the first 120
   characters of it. A description cut mid-clause reads as broken
   software; a first sentence reads as a blurb, because that is what it
   is -- publishers write the first sentence to do this job.

   Then trimmed, at a word boundary, if that sentence is long. */
const HOOK_CHARS = 120;

/* Finding the full stop is easy. Knowing WHICH full stops end a
   sentence is the whole problem: "Mr. Norrell has a secret." has two,
   and only the second one is the end of anything.

   A length floor was the first attempt and it was wrong. It threw away
   every genuinely short opening sentence -- "Mr. Norrell has a secret."
   is twenty-five characters and is a better hook than anything that
   could follow it -- and it kept the abbreviations anyway whenever
   they happened to fall far enough into the paragraph. So the test is
   on the WORD before the stop, which is the thing that actually
   distinguishes the two cases. */
const ABBREV = /^(mr|mrs|ms|dr|prof|st|jr|sr|vs|etc|no|vol|eg|ie|ca|op|ed)$/i;

function firstSentence(text) {
  const t = String(text || "").replace(/\s+/g, " ").trim();
  if (!t) return "";

  const re = /[.!?](?=\s|$)/g;
  let m;
  while ((m = re.exec(t))) {
    const word = t.slice(0, m.index).split(" ").pop().replace(/[^A-Za-z]/g, "");
    if (ABBREV.test(word)) continue;
    /* A single capital before the stop is an initial: J. R. R. Tolkien,
       A. S. Byatt, M. John Harrison. */
    if (/^[A-Z]$/.test(word)) continue;
    return t.slice(0, m.index + 1);
  }
  /* No sentence end anywhere: some descriptions are one long clause. */
  return t;
}

/* Below this, cutting at the last space would leave a stub rather than
   a phrase, so the hard character cut is the lesser evil. */
const MIN_PHRASE = 40;

export function hook(text, limit = HOOK_CHARS) {
  const sentence = firstSentence(text);
  if (!sentence) return "";
  if (sentence.length <= limit) return sentence;

  /* Cut one character past the limit so that a word ending exactly on
     it is kept whole rather than losing its last letter. */
  const cut = sentence.slice(0, limit + 1);
  const space = cut.lastIndexOf(" ");
  const kept = space > MIN_PHRASE ? cut.slice(0, space) : sentence.slice(0, limit);
  /* Trailing punctuation before an ellipsis reads as a stutter. */
  return kept.replace(/[\s,;:.!?—-]+$/, "") + "…";
}

/* ---------- the rating line ----------

   "4.24 from 65,873 ratings", and only when enough people have said
   so. 786 of the catalogue's 1,292 books carry a Goodreads rating, and
   the ones that do not are mostly this year's releases -- the exact
   books this email is about -- so a missing rating is normal and the
   line is simply absent rather than apologised for.

   Ten is low as a floor, but it is the floor the bookshop email uses
   and these are the same numbers; what it excludes is the handful of
   books with two ratings and an average of 5.00, which is the case
   that would mislead. */
const MIN_VOTES = 10;

function ratingOf(book) {
  const votes = Number(book.goodreadsVotes) || 0;
  const value = Number(book.goodreadsRating) || 0;
  if (votes < MIN_VOTES || !value) return null;
  return { value, votes };
}

/* ---------- one engine match -> one card ----------

   The engine speaks in its own vocabulary ("statedAuthor", "similar",
   "genre"); reccopy.mjs speaks in sentences. This is the only place
   the two meet, so a renamed signal breaks here loudly rather than
   quietly producing a card with no reason on it.

   `nth` counts how many cards of this same kind have been drawn
   already, which is what makes two similar-match cards read
   differently. */
function reasonFor(match, nth) {
  const b = match.book;

  switch (match.type) {
    case "statedAuthor":
      return { kind: "statedAuthor", nth,
               values: { author: b.author, title: b.title } };

    case "statedBook":
      return { kind: "statedBook", nth,
               /* THEIR book, never the one being recommended. */
               values: { title: match.sourceTitle || "" } };

    case "similar": {
      const from = Array.isArray(match.sourceAuthors) ? match.sourceAuthors : [];
      const both = from.length > 1;
      return { kind: both ? "similarBoth" : "similar", nth,
               values: { author: match.sourceAuthor || from[0] || b.author,
                         other: from[1] || "" } };
    }

    case "genre":
      return { kind: "genre", nth, values: { genre: b.genre || "" } };

    /* Not an engine type: the fill-in below invents it. */
    case "club":
      return { kind: "club", nth, values: {} };

    default:
      /* An unknown signal still gets a card, just an unexplained one.
         Better a book with no line under it than no email. */
      return { kind: "", nth, values: {} };
  }
}

/** One catalogue book, in the shape the email builder draws. */
function toCard(book, reason) {
  return {
    id:          book.id,
    title:       book.title || "",
    author:      book.author || "",
    year:        book.year || null,
    genre:       book.genre || "",

    /* Two cover ids. coverIdEn is an English edition, filled in by
       tools/english_covers.py; coverId is whatever Open Library serves
       as the work's default, which for Magician is the German jacket.
       The builder prefers the first and falls back to the second. */
    coverId:     book.coverId || null,
    coverIdEn:   book.coverIdEn || null,

    goodreadsId: book.goodreadsId || "",
    hook:        hook(book.description || ""),
    rating:      ratingOf(book),

    reason:      reasonLine(reason.kind, reason.nth, reason.values),
    reasonKind:  reason.kind,

    /* Carried, not rendered: the console's dry run shows which signal
       produced each book, which is the thing worth looking at when a
       recommendation reads oddly. */
    type:        book.__type || reason.kind,
  };
}

/* ---------- the club's own favourites ----------

   The fill-in, for a reader the engine found fewer than three books
   for. An email with one card and a lot of white space reads as
   broken; three cards where the third says plainly "loved by other
   Blurb readers" reads as a book club.

   Highest-rated by MEMBERS, from their shelves -- not the catalogue's
   own ratings, which are Goodreads' and have nothing to do with Blurb.
   A book two members both gave five stars beats a book one member gave
   five stars, because agreement is the signal; the average breaks the
   tie.

   Only books the catalogue knows are used, because a card needs a
   cover and a hook and the shelf carries neither. */
const CLUB_LIKED = 4;

const authorKey = (s) => String(s || "").trim().toLowerCase();
const titleKey  = (t, a) => `${authorKey(t)}|${authorKey(a)}`;

export async function clubFavourites({ skipIds = new Set(), skipAuthors = new Set(), want = 1 } = {}) {
  if (want <= 0) return [];

  const shelves = await rest.select("shelves", "?select=user_id,items");
  const tally = new Map();

  for (const row of shelves || []) {
    const items = Array.isArray(row.items) ? row.items : [];
    /* One member, one vote per book. A shelf should not carry the same
       title twice, but it is cheap to not depend on that. */
    const seen = new Set();
    for (const it of items) {
      if (!it || typeof it !== "object") continue;
      const stars = Number(it.s) || 0;
      const title = String(it.t || "").trim();
      const author = String(it.a || "").trim();
      if (stars < CLUB_LIKED || !title || !author) continue;
      const key = titleKey(title, author);
      if (seen.has(key)) continue;
      seen.add(key);
      const at = tally.get(key) || { title, author, readers: 0, stars: 0 };
      at.readers += 1;
      at.stars += stars;
      tally.set(key, at);
    }
  }

  if (!tally.size) return [];

  /* Resolve against the catalogue, which is already in memory. */
  const byTitle = new Map();
  for (const b of allBooks()) {
    const key = titleKey(b.title, b.author);
    if (!byTitle.has(key)) byTitle.set(key, b);
  }

  const ranked = [...tally.values()]
    .sort((a, b) => (b.readers - a.readers)
                 || ((b.stars / b.readers) - (a.stars / a.readers)));

  const out = [];
  for (const row of ranked) {
    if (out.length >= want) break;
    const book = byTitle.get(titleKey(row.title, row.author));
    if (!book) continue;                         // not in the catalogue
    if (skipIds.has(book.id)) continue;
    if (skipAuthors.has(authorKey(book.author))) continue;
    skipAuthors.add(authorKey(book.author));     // one author per email
    out.push(book);
  }
  return out;
}

/* ---------- the lead signal ----------

   Which of the two subject lines is true, and which opening sentence
   goes under the greeting. Both come from the SAME place -- the
   strongest match -- so the inbox and the first line of the email
   cannot tell a reader two different stories.

   `author` is always somebody they actually named. That is the whole
   care in this function: "If you like Robin Hobb" is a claim, and it
   is only allowed to appear for a reader with Robin Hobb on their
   card. When the lead itself does not name an author -- a genre match,
   or the club fill-in -- it falls back to the first author on their
   reader card, which they did name. */
function leadFrom(match, customer) {
  const named = (customer.favouriteAuthors || [])[0] || "";

  if (!match) return { kind: "club", author: named, title: "" };
  const b = match.book;

  switch (match.type) {
    case "statedAuthor":
      return { kind: "statedAuthorNew", author: b.author, title: b.title };
    case "statedBook":
      return { kind: "lovedBook", author: b.author, title: match.sourceTitle || b.title };
    case "similar":
      return { kind: "statedAuthorNone",
               author: match.sourceAuthor || named || b.author, title: b.title };
    case "genre":
      /* author stays EMPTY when the reader named nobody, and the genre
         comes with it.

         It used to fall back to b.author -- the author of whichever
         book happened to score first -- and the subject line then read
         "If you like John Green, Luca…" to a reader who has never
         mentioned John Green in his life. That template means "you
         told us about this author". Filling it with an author we chose
         ourselves turns a personal line into a false one, and a reader
         who notices has been given a reason to distrust every other
         sentence in the email.

         subjectFor() now writes a genre subject when this is empty. */
      return { kind: "genre", author: named, title: b.title, genre: b.genre || "" };
    default:
      return { kind: "club", author: named || b.author, title: b.title };
  }
}

/* Which opening sentences already name the thing a card's reason line
   would name. A reader told "Robin Hobb has a new one out: Assassin's
   Fate." does not need "Robin Hobb's newest" six lines below it. */
/* An opening that already said what the first card's line would say,
   so the line is dropped and the email does not say it twice.

   Both author kinds used to be in here. They came out when the author
   openings changed: "Since you love {author}, we think you'll enjoy
   these recommendations:" no longer carries the particular claim the
   card line carries, so dropping the card line stopped removing a
   repeat and started removing information -- the newest book's "{author}'s
   newest" being the clearest loss. One sentence apiece now: the opening
   says why the email, the card says why this book.

   lovedBook stays, because its opening still names the reader's own
   book and the card line under it would be the same sentence again. */
const ECHOES = {
  lovedBook: "statedBook",
};

/* ---------- the whole email, as data ----------

   Split into three on purpose: two pure functions with a database read
   between them. pickCards() and finish() touch nothing, which is the
   only reason the whole assembly can be run on a laptop against a dump
   of the real catalogue -- see tools/check_rec_package.mjs. An
   untestable assembler is one that gets tested in somebody's inbox.
   =================================================================== */

/** Which matches become cards. Pure. */
export function pickCards(matches) {
  const counted = new Map();          // reason kind -> how many drawn
  const cards = [];
  const usedIds = new Set();
  const usedAuthors = new Set();
  const usedMatches = [];

  for (const m of matches) {
    if (cards.length >= MAX_CARDS) break;
    const b = m.book;
    if (!b || usedIds.has(b.id)) continue;
    /* One author per email, counted across every section. Two cards by
       the same writer is the email arguing with itself about which of
       their books to read. */
    if (usedAuthors.has(authorKey(b.author))) continue;

    const nth = counted.get(m.type) || 0;
    const reason = reasonFor(m, nth);
    counted.set(m.type, nth + 1);

    usedIds.add(b.id);
    usedAuthors.add(authorKey(b.author));
    usedMatches.push(m);
    cards.push(toCard({ ...b, __type: m.type }, reason));
  }

  return { cards, usedIds, usedAuthors, usedMatches, counted };
}

/** The cards, the lead and the bottom half. Pure. */
export function finish(customer, picked, clubBooks = []) {
  const { cards, usedIds, usedMatches, counted } = picked;

  /* The fill-in: fewer than three, so the club's favourites make up the
     number rather than sending a half-empty email. */
  let filled = 0;
  for (const b of clubBooks) {
    if (cards.length >= MAX_CARDS) break;
    const nth = counted.get("club") || 0;
    counted.set("club", nth + 1);
    usedIds.add(b.id);
    cards.push(toCard({ ...b, __type: "club" }, { kind: "club", nth, values: {} }));
    filled++;
  }

  if (!cards.length) {
    return { cards: [], lead: null, alsoRead: [], critics: [], genre: "",
             filledWithClubFavourites: 0 };
  }

  const lead = leadFrom(usedMatches[0], customer);
  /* The first card is the only one whose reason the opening can repeat. */
  if (cards[0] && ECHOES[lead.kind] === cards[0].reasonKind) cards[0].echoesOpening = true;

  /* moreInGenre takes the lead BOOK, not the lead signal: "more in
     Fantasy" is about the shelf the first card sits on. acclaimedFor
     takes the reader's own ticked genres instead, because ten of the
     eleven books a prize named this year are literary fiction and a
     crime reader's tail would otherwise never show one. */
  const shownBooks = cards.map((c) => ({ id: c.id, author: c.author }));
  const leadBook = usedMatches[0] ? usedMatches[0].book : null;

  /* ONE AUTHOR PER EMAIL, and this is where it has to be enforced.

     The engine's moreInGenre() excludes only the LEAD book's author,
     and acclaimedFor() excludes only books already shown by id -- not
     their authors. That is right for the bookshop email the engine was
     written for, where the sections are read as separate lists. It is
     wrong here, and the check in tools/check_rec_package.mjs caught it
     on three of the four sendable members: Freida McFadden appeared on
     a card AND four lines below it in "More in Crime & thriller", which
     reads as the email having run out of things to say.

     The fix is here rather than in netlify/engine/matching.js, which is
     a byte-for-byte copy of the CRM's and is not edited in this
     repository. This file is the Blurb half of that bargain and this is
     a Blurb rule. */
  const spoken = new Set(cards.map((c) => authorKey(c.author)));
  const fresh = (item) => {
    const key = authorKey(item.author);
    if (!key || spoken.has(key)) return false;
    spoken.add(key);
    return true;
  };

  let alsoRead = [];
  let critics = [];
  try {
    alsoRead = (moreInGenre(customer, leadBook, shownBooks) || [])
      .map(({ book, kind }) => tailItem(book, kind))
      .filter(fresh);
  } catch { alsoRead = []; }
  try {
    critics = (acclaimedFor(customer,
      [...shownBooks, ...alsoRead.map((t) => ({ id: t.id, author: t.author }))]) || [])
      .map((book) => tailItem(book, "acclaim"))
      .filter(fresh);
  } catch { critics = []; }

  return {
    cards,
    lead,
    alsoRead,
    critics,
    /* The heading over the short list: the lead card's shelf, because
       that is the shelf moreInGenre drew from. */
    genre: (cards[0] && cards[0].genre) || "",
    filledWithClubFavourites: filled,
  };
}

/**
 * Everything netlify/lib/recemail.mjs needs and nothing it has to work
 * out for itself. Returns no cards rather than throwing when a reader
 * matches nothing at all; the caller decides what that means.
 */
export async function packageFor(shelf, address) {
  await loadCatalogue();

  const customer = toCustomer(shelf, address);
  const matches = (matchesFor(customer) || []).slice(0, MAX_BOOKS);
  const picked = pickCards(matches);

  const clubBooks = picked.cards.length < MAX_CARDS
    ? await clubFavourites({
        skipIds: picked.usedIds, skipAuthors: picked.usedAuthors,
        want: MAX_CARDS - picked.cards.length,
      })
    : [];

  return finish(customer, picked, clubBooks);
}

/* One line in the bottom half. No hook and no button: these are one
   line each by design, and five of the eleven acclaimed books have no
   description anywhere to hook from. */
function tailItem(book, kind) {
  return {
    id:          book.id,
    title:       book.title || "",
    author:      book.author || "",
    coverId:     book.coverId || null,
    coverIdEn:   book.coverIdEn || null,
    goodreadsId: book.goodreadsId || "",
    rating:      ratingOf(book),
    /* Being named by a publication outranks a rating, because it is a
       reason rather than a number. */
    tag:         book.acclaim ? String(book.acclaim.label || "")
               : kind === "gem" ? REC.gemTag : "",
    kind,
  };
}

/**
 * The books for one member, flat, in the order they appear.
 *
 * Kept because the console's dry run asks "what would this person
 * get?" and wants a list, not a layout. The daily send and the test
 * send use packageFor().
 */
export async function picksFor(shelf, address) {
  const pack = await packageFor(shelf, address);
  return pack.cards;
}

/* Re-exported so the email builder has one import rather than two. */
export { REC, fill };
