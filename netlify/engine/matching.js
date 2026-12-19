/* ===================================================================
   matching.js — who should hear about which book, and why.

   This is the heart of the product. Everything else is a screen around
   it. Two completely different jobs depending on the shop:

   NEW RELEASES (a shop selling new books)
     Look at what someone has bought, then find recent books by those
     same authors, and recent books in the genres they read.

   WANT LIST (a second-hand shop)
     Customers register titles they are hunting for. When second-hand
     stock arrives, see whose list it satisfies.

   Every match carries a `reason` written in plain English. That is not
   decoration: a recommendation a shop owner cannot explain is one they
   will not trust, and "Because you bought X" is the line that makes a
   customer open the email.
   =================================================================== */

import { allBooks, bookById, recentBooks, similarTo } from "./api.js";
import { authorKey, authorLooseKey, resolveAuthor, resolveTitle } from "./import.js";
import { getCustomers, getInventory, saveInventory, getSettings } from "./store.js";
import { purchasedBooks } from "./seed.js";
import { PILOT, SHOP, INTERNAL, fill } from "./copy.js";

/* How many books one person should ever be shown at once. More than a
   handful and an email stops being a recommendation and starts being a
   catalogue. */
const MAX_MATCHES = 5;

/* What counts as news.

   The catalogue calls anything from the last few years "recent", which is
   the right pool to build a demo from. It is the wrong thing to put in a
   subject line that says "has a new one": a reader who likes Murakami read
   his 2024 book in 2024, and being told it is new teaches them that this
   email does not know anything. So the claim is restricted to the current
   and previous calendar year - computed, not typed, so it is still true
   next January. */
const NEWS_FROM = new Date().getFullYear() - 1;
const isNews = (book) => (book.year || 0) >= NEWS_FROM;

/* ---- judging whether a book is worth recommending blind ----

   An author match needs no judgement: the customer already bought that
   writer. A GENRE match has no personal signal behind it, so the only
   question left is whether the book is any good - and a shop owner who
   sees a self-published title they have never heard of stops trusting
   the whole screen.

   Open Library gives us two usable hints: a rating (often missing),
   and how many books by that author are in the catalogue at all.
   An author with several titles is almost always a real published
   writer; a one-off is usually not. */
let authorCounts = null;

/* An average with no votes behind it is a rumour, not a rating. Open
   Library gave "The AI Con" a flat 5.0 off a handful of opinions and
   "Lore Olympus Volume Eight" the same, and the genre email dutifully
   called them the best books on the shelf.

   So a rating is pulled toward the catalogue's own average in
   proportion to how few people stand behind it: thousands of Goodreads
   votes move it hardly at all, six Open Library votes move it most of
   the way back. A book with no votes at all scores the average -
   neither rewarded nor punished for being unknown. */
const VOTE_PRIOR = 25;        // how many votes it takes to be believed
const MEAN_RATING = 3.9;      // what a book scores when nobody has said

function shrink(rating, votes) {
  return (votes * rating + VOTE_PRIOR * MEAN_RATING) / (votes + VOTE_PRIOR);
}

function believableRating(book) {
  /* Goodreads first: its averages come from tens of thousands of
     readers. tools/add_goodreads_ratings.py puts them here. */
  if (book.goodreadsVotes >= 10 && book.goodreadsRating) {
    return shrink(book.goodreadsRating, book.goodreadsVotes);
  }
  if (book.olVotes >= 5 && book.rating) return shrink(book.rating, book.olVotes);
  if (book.rating) return shrink(book.rating, 1);        // barely counts
  return MEAN_RATING;
}

/* How many people have the book on a shelf. For a 2026 release this is
   the only popularity figure that exists anywhere we can legitimately
   reach - Goodreads' API has been shut to new developers since 2020 -
   and it separates the book 1,500 people are waiting for from the one
   nobody has heard of. tools/fetch_popularity.py fills it in. */
function attention(book) {
  const shelved = book.shelved || 0;
  if (!shelved) return 0;
  return Math.min(Math.log10(1 + shelved) / 3, 1) * 1.5;
}

function notability(book) {
  if (!authorCounts) {
    authorCounts = new Map();
    for (const b of allBooks()) {
      authorCounts.set(b.author, (authorCounts.get(b.author) || 0) + 1);
    }
  }
  const established = (authorCounts.get(book.author) || 1) > 1 ? 2.5 : 0;
  return established + believableRating(book) + attention(book);
}

/* ---------- their answers, read against today's catalogue ----------

   resolvedAuthors and statedBooks were worked out once, when the CSV was
   imported, against whatever the catalogue held that day. Every book
   added since is invisible to them: Ben told us he loved We Solve
   Murders, the book entered the catalogue two weeks later, and his
   record still said he had named nothing we hold.

   So the raw answers - which are what he actually typed - are resolved
   again on every match, and the stored fields are kept only as a
   fallback for the demo customers, who have purchases instead. */

function namedAuthors(customer) {
  const live = (customer.favouriteAuthors || []).map(resolveAuthor).filter(Boolean);
  return [...new Set([...live, ...(customer.resolvedAuthors || [])])];
}

function namedBooks(customer) {
  const out = [];
  const seen = new Set();
  const take = (book, kind) => {
    if (!book || seen.has(book.id)) return;
    seen.add(book.id);
    out.push({ bookId: book.id, kind, title: book.title, author: book.author });
  };
  take(resolveTitle(customer.saidLoved), "loved");
  take(resolveTitle(customer.saidReading), "current");
  for (const said of customer.statedBooks || []) {
    if (!seen.has(said.bookId)) { seen.add(said.bookId); out.push(said); }
  }
  return out;
}

/* ================= what a reader's answers add up to =================

   The genre pick used to sort each genre by how notable the book was,
   which produces the same order for everybody: "Hollywood, Ending" went
   to five of the eight readers who get that email and "Phantom" to the
   same five. A ticked genre is a shelf, not a taste.

   So the shelf stays a filter and the ORDER comes from the reader: the
   subjects of books by the authors they named, the subjects of the books
   they named, and anything they typed into the "other kinds of books"
   box. Open Library's subjects are a mess of Goodreads tags and library
   headings, which is workable as long as the common ones are discounted:
   a subject the whole catalogue carries says nothing about anybody. */

const GENERIC = new Set([
  "fiction", "nonfiction", "non-fiction", "general", "adult", "audiobooks",
  "literature", "english literature", "twenty-first century", "large type books",
  "new york times bestseller", "translations into english", "accessible book",
]);

const subjectKey = (s) => String(s || "").toLowerCase().trim();

let rarity = null;          // subject -> what one match on it is worth

function subjectRarity() {
  if (rarity) return rarity;
  const books = allBooks();
  const seenIn = new Map();
  for (const b of books) {
    for (const s of new Set((b.subjects || []).map(subjectKey))) {
      seenIn.set(s, (seenIn.get(s) || 0) + 1);
    }
  }
  rarity = new Map();
  for (const [s, n] of seenIn) {
    if (!s || GENERIC.has(s)) continue;
    if (n > books.length * 0.15) continue;      // on everything: tells us nothing
    rarity.set(s, 1 / Math.log2(2 + n));        // the rarer the subject, the louder
  }
  return rarity;
}

/** Subject -> how much this reader's own answers point at it. */
function tasteProfile(customer) {
  const weights = new Map();
  const add = (subjects, weight) => {
    for (const s of new Set((subjects || []).map(subjectKey))) {
      if (subjectRarity().has(s)) weights.set(s, (weights.get(s) || 0) + weight);
    }
  };

  const named = new Set(namedAuthors(customer));
  if (named.size) {
    for (const b of allBooks()) if (named.has(b.author)) add(b.subjects, 1);
  }

  /* A book they named outranks an author's whole backlist: it is one
     answer about one book rather than a shelf of everything that author
     ever wrote. */
  for (const said of namedBooks(customer)) {
    const b = bookById(said.bookId);
    if (b) add(b.subjects, 3);
  }

  /* Their own words from the "other" box, matched against subject names
     rather than genre names. Nobody in this pilot used that box, so this
     earns nothing today and everything the day somebody types in it. */
  for (const term of customer.otherInterests || []) {
    const t = subjectKey(term);
    if (t.length < 4) continue;
    for (const s of subjectRarity().keys()) {
      if (s.includes(t) || t.includes(s)) weights.set(s, (weights.get(s) || 0) + 4);
    }
  }
  return weights;
}

function affinity(book, profile) {
  if (!profile.size) return 0;
  let total = 0;
  for (const s of new Set((book.subjects || []).map(subjectKey))) {
    const w = profile.get(s);
    if (w) total += w * subjectRarity().get(s);
  }
  return total;
}

/* Two readers who ticked the same genres and told us nothing else would
   still get the same two books. This breaks that without pretending to
   be a signal: the same reader gets the same answer every time, and two
   readers get different ones. */
function shuffleFor(customerId, bookId) {
  let h = 2166136261;
  const key = `${customerId}:${bookId}`;
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 1000) / 1000;
}

/** Called when the catalogue is reloaded, so the subject index is rebuilt. */
export function forgetTaste() { rarity = null; earliestByAuthor = null; }

/* ================= new releases ================= */

/* The three author-shaped signals, strongest first.

   A shop knows what someone BOUGHT. A questionnaire only knows what
   they SAY, which is weaker — people flatter themselves about their
   reading — so a stated favourite ranks below a receipt. Keeping them
   as separate types is not pedantry: every link in the email carries
   its type, so after a send you can compare the click rate on
   "because you bought" against "because you said". That gap is the
   most useful number the pilot can produce. */
function authorSignals(customer) {
  const signals = [];

  for (const book of purchasedBooks(customer)) {
    signals.push({
      author: book.author, rank: 100, type: "author",
      /* The book THEY named or bought, which is not the book we are
         about to recommend. Carried separately for exactly that reason. */
      sourceTitle: book.title,
      reason: fill(INTERNAL.bought, { title: book.title }),
      reasonForReader: fill(SHOP.reason.bought, { title: book.title }),
    });
  }

  for (const said of namedBooks(customer)) {
    const current = said.kind === "current";
    signals.push({
      author: said.author, rank: 90, type: "statedBook",
      sourceTitle: said.title,
      reason: fill(current ? INTERNAL.statedReading : INTERNAL.statedBook,
                   { title: said.title }),
      reasonForReader: fill(current ? PILOT.reason.statedReading : PILOT.reason.statedBook,
                            { title: said.title }),
    });
  }

  for (const author of namedAuthors(customer)) {
    signals.push({
      author, rank: 80, type: "statedAuthor",
      reason: fill(INTERNAL.statedAuthor, { author }),
      /* No card line here, deliberately. The opening sentence already
         says "you said you would read anything by them, there is a new
         one", and the card sat four lines below saying it again. The
         reason still travels in `reason` above, which is what the
         owner's screen and the click report read. */
      reasonForReader: "",
    });
  }

  return signals.sort((a, b) => b.rank - a.rank);
}

function newReleaseMatches(customer) {
  const bought = purchasedBooks(customer);
  /* Books we already know they have: never recommend one of these back. */
  const known = new Set([
    ...bought.map((b) => b.id),
    ...namedBooks(customer).map((s) => s.bookId),
  ]);
  const recent = recentBooks().filter(isNews);
  const matches = [];

  /* ---- 1. authors we have a reason to think they like ----
     The strongest signal a bookshop has. We quote the specific book
     behind it, not just the author's name, because that is what makes
     the email feel like it came from a person. */
  const seenAuthors = new Set();
  for (const signal of authorSignals(customer)) {
    if (seenAuthors.has(signal.author)) continue;
    seenAuthors.add(signal.author);

    const newer = recent
      .filter((b) => b.author === signal.author && !known.has(b.id))
      .sort((a, b) => (b.year || 0) - (a.year || 0))[0];

    if (newer) {
      matches.push({
        book: newer,
        type: signal.type,
        sourceTitle: signal.sourceTitle,
        reason: signal.reason,
        reasonForReader: signal.reasonForReader,
        detail: `${newer.author} · published ${newer.year}`,
        score: signal.rank + (newer.year || 0) / 10000,
      });
    }
  }

  /* ---- 1b. what readers like them go on to love ----

     The signals above all rest on one person's own words. This one rests
     on six million other people's ratings: everybody in the goodbooks-10k
     data who liked this author, and what else that group liked unusually
     often. It is the only signal here that can tell somebody about a book
     they have never heard of, which is the whole point of a bookshop.

     It sits below the author matches because it is a recommendation
     rather than news, and above the genre fallback because "readers who
     love Ishiguro love this" is a reason, and "new in Literary fiction"
     is a shelf. */
  const already1 = new Set(matches.map((m) => m.book.id));

  /* Every author they named votes, and the votes are added up.

     This used to take each author's single best book and stop there,
     which threw away the most useful thing in the data: a book that the
     readers of TWO of their authors both love is a far better bet than
     one book one author's readers love, and in a bare list of ids those
     two looked identical. Now the scores pool per book, so the pooled
     list can be sorted by how many of their authors point at it. */
  const pooled = new Map();          // book id -> { book, score, from[], share }

  for (const name of customer.favouriteAuthors || []) {
    const entry = similarTo(authorKey(name)) || similarTo(authorLooseKey(name));
    if (!entry) continue;

    for (const rec of entry.books) {
      /* similar.json held a bare list of ids before it held scores. Both
         shapes are read, so the app keeps working either way. */
      const id = typeof rec === "string" ? rec : rec.id;
      const score = typeof rec === "string" ? 0 : rec.score || 0;
      const share = typeof rec === "string" ? null : rec.share || null;

      const book = bookById(id);
      if (!book || known.has(id) || already1.has(id)) continue;

      const seen = pooled.get(id);
      if (!seen) {
        pooled.set(id, { book, score, from: [entry.author], share });
        continue;
      }
      seen.score += score;
      seen.from.push(entry.author);
      if (share && (!seen.share || share > seen.share)) seen.share = share;
    }
  }

  const perSource = new Map();
  const order = [...pooled.values()]
    .sort((a, b) => b.from.length - a.from.length || b.score - a.score);

  for (const hit of order) {
    /* At most two from any one author, so somebody who named five
       writers hears about more than one of them. */
    const used = perSource.get(hit.from[0]) || 0;
    if (used >= 2) continue;
    perSource.set(hit.from[0], used + 1);

    const both = hit.from.length > 1;
    /* The authors THEY named, kept separately from book.author, which is
       the person being recommended. "If you like Ishiguro" and
       "Atonement by Ian McEwan" are two different names and swapping
       them makes the sentence nonsense. */
    const blanks = { author: hit.from[0], other: hit.from[1] };

    matches.push({
      book: hit.book,
      type: "similar",
      sourceAuthor: hit.from[0],
      sourceAuthors: hit.from,
      share: hit.share,
      reasonKey: both ? "reason.similarBoth" : "reason.similar",
      reason: fill(both ? INTERNAL.similarBoth : INTERNAL.similar, blanks),
      reasonForReader: fill(both ? PILOT.reason.similarBoth : PILOT.reason.similar, blanks),
      detail: `${hit.book.author}${hit.book.year ? " \u00b7 " + hit.book.year : ""}`,
      /* Two authors agreeing outranks one, and the pooled score settles
         the rest. Kept under the 1-point gap to the author matches
         above, which are news rather than a recommendation. */
      score: 65 + (both ? 0.5 : 0) + notability(hit.book) / 200,
    });
    if (matches.filter((m) => m.type === "similar").length >= 6) break;
  }

  /* ---- 2. recent books in the genres they read ----
     Weaker, so it ranks below author matches and only fills the gaps.
     Ordered by what their own answers point at (see tasteProfile), not
     by which book in the genre is most famous - that produced one
     shortlist for everybody. */
  const already = new Set(matches.map((m) => m.book.id));
  const profile = tasteProfile(customer);

  const genreAuthors = new Set();

  for (const genre of customer.favouriteGenres) {
    /* Attention is not approval. "The Calamity Club" is rated 2.5 and
       has been shelved by 75 people, which was enough to beat better
       books once shelvings counted - so anything that looks worse than
       an average book is out, unless the shelf has nothing else. */
    const pool = recent
      .filter((b) => b.genre === genre && !known.has(b.id) && !already.has(b.id));
    const decent = pool.filter((b) => believableRating(b) >= MEAN_RATING);

    const scored = (decent.length ? decent : pool)
      .map((book) => {
        const fit = affinity(book, profile);
        return {
          book, fit,
          /* Their answers carry most of it, and how good the book is
             still counts. The shuffle only separates books that are
             otherwise within about two points of each other, so it
             adds variety without handing anyone the weakest book on
             the shelf - and it is switched off entirely for a reader
             whose answers tell us nothing, because then the best book
             in the genre is the best we can honestly do. */
          rank: fit * 10 + notability(book)
                + (profile.size ? shuffleFor(customer.id, book.id) * 2.5 : 0),
        };
      })
      .sort((a, b) => b.rank - a.rank);

    let taken = 0;
    for (const { book, fit } of scored) {
      if (taken >= 2) break;
      /* One book per author here. Kimberly named Freida McFadden, so her
         profile is made of McFadden subjects and the top three were all
         McFadden - an email of one author under a sentence that says
         "new in Crime & thriller". */
      if (genreAuthors.has(book.author)) continue;
      genreAuthors.add(book.author);
      taken++;
      already.add(book.id);
      matches.push({
        book,
        type: "genre",
        fit: Math.round(fit * 100) / 100,
        reason: fill(INTERNAL.genre, { genre }),
        reasonForReader: fill(
          customer.source === "Questionnaire" ? PILOT.reason.genre : SHOP.reason.genre,
          { genre }),
        detail: `${book.author} · published ${book.year}`,
        /* Capped so a strong subject match can order the genre picks
           among themselves but never climbs over a recommendation (65)
           or a new book by an author they named (80+). */
        score: 50 + Math.min(fit, 8) + notability(book) / 10,
      });
    }
  }

  return matches.sort((a, b) => b.score - a.score).slice(0, MAX_MATCHES);
}

/* ================= more in the same genre =================

   The tail of every email: a few books on the same shelf as the one the
   email is about, by other writers. The cards above are the reason the
   email exists; this is the part that can hand somebody an author they
   have never read, which is the whole job of a bookshop.

   Ordered the same way as everything else - their own answers first,
   then a rating with real votes behind it - and capped at one book per
   author so three slots mean three writers. */

/* Two that plenty of people are reading, and one that hardly anybody
   is. The first two earn their place; the third is the only slot in the
   whole email that can hand somebody a book they would never otherwise
   hear of, which is the thing a shop assistant does and an algorithm
   usually will not. */
const TAIL_FROM_YEAR  = 2000;     // older than this is not news to anybody
const TOO_FAMOUS      = 200000;   // Goodreads votes: everyone has read it
/* Measured against this catalogue: at 200-20,000 votes most shelves had
   one candidate or none, so the same book was everybody's "hidden gem".
   100-40,000 gives six on the fantasy shelf - Emperor of Thorns, Gemina,
   Promise of Blood - which is the right kind of book: known to its
   readers, unknown to everyone else. */
const GEM_MAX_VOTES   = 40000;
const GEM_MIN_VOTES   = 100;
const GEM_MIN_RATING  = 4;        // and they thought well of it

/* A 2023 printing of stories from 1927 is not a recent book, and the
   catalogue's `year` cannot tell the difference - Open Library files a
   reprint under the year it was reprinted. What it can tell us is that
   everything else this author wrote is a century old. Dead writers do
   not publish, so their "2023" books are reprints, and reprints of
   famous old books are exactly what this list is meant to skip. */
let earliestByAuthor = null;

function stillLiving(book) {
  if (!earliestByAuthor) {
    earliestByAuthor = new Map();
    for (const b of allBooks()) {
      if (!b.year) continue;
      const seen = earliestByAuthor.get(b.author);
      earliestByAuthor.set(b.author, seen ? Math.min(seen, b.year) : b.year);
    }
  }
  return (earliestByAuthor.get(book.author) || book.year || 0) >= 1950;
}

/* Two slots are for books people are actually reading, so a title
   nobody has picked up does not belong in them. */
function hasAudience(b) {
  return b.goodreadsVotes >= 1000 || b.shelved >= 25;
}

/* Nothing goes in this list on no evidence at all. Below this a book is
   either too new for anyone to have read it or self-published noise,
   and neither belongs under your name.

   A book a publication or a prize singled out is vouched for by that,
   and by better judges: the New York Times' ten best of the year were
   three weeks old when this was written, so nobody had rated them
   anywhere. That is the point of the signal. */
function vouchedFor(b) {
  return Boolean(b.acclaim) || b.goodreadsVotes >= 200 || b.shelved >= 20;
}

/* A gem has to be corroborated, and only Goodreads can corroborate it.

   The first version let a book qualify on an Open Library rating and a
   handful of shelvings, on the grounds that a 2026 book cannot be in a
   dataset that stops in 2017. What that actually selected for was
   obscurity, and the catalogue's obscure end is full of self-published
   titles nobody has vetted - one of which has a name that cannot go out
   under somebody's own name. Rewarding "hardly anybody has read this"
   without asking "and was it any good" is how that happens.

   So: hundreds of real readers, not hundreds of thousands, and they
   liked it. That means gems come from 2000-2017, which is the right
   shape for the slot anyway - a book that has had time to be forgotten. */
function isGem(b) {
  return b.goodreadsVotes >= GEM_MIN_VOTES
      && b.goodreadsVotes < GEM_MAX_VOTES
      && b.goodreadsRating >= GEM_MIN_RATING;
}

export function moreInGenre(customer, lead, shownAlready = []) {
  if (!lead) return [];

  const skip = new Set(shownAlready.map((b) => b.id));
  for (const said of namedBooks(customer)) skip.add(said.bookId);
  for (const bought of purchasedBooks(customer)) skip.add(bought.id);

  const profile = tasteProfile(customer);
  const authors = new Set([lead.author]);   // never the author we just wrote about

  const pool = allBooks().filter((b) =>
    b.genre === lead.genre
    && !skip.has(b.id)
    && b.author !== lead.author
    /* A card needs a cover and a blurb; this list is one line of text,
       so a book with neither can still be named here. Five of the
       eleven acclaimed books have no blurb anywhere yet. */
    && (b.description || b.acclaim)
    && (b.year || 0) >= TAIL_FROM_YEAR
    && stillLiving(b)                       // not a reprint of a classic
    && vouchedFor(b)                        // somebody has actually read it
    && !(b.goodreadsVotes > TOO_FAMOUS)     // Harry Potter is not a suggestion
    && believableRating(b) >= MEAN_RATING);

  /* Being named by the New York Times outranks a rating, because it is
     a reason rather than a number - and it is the only reason here that
     came from somebody whose job is reading. */
  const rank = (b) => affinity(b, profile) * 5 + notability(b)
                    + (b.acclaim ? 3 : 0)
                    + shuffleFor(customer.id, b.id);
  pool.sort((a, b) => rank(b) - rank(a));

  const take = (where, kind) => {
    for (const book of where) {
      if (authors.has(book.author)) continue;
      authors.add(book.author);
      out.push({ book, kind });
      return true;
    }
    return false;
  };

  const out = [];
  const left = () => pool.filter((b) => !out.some((o) => o.book.id === b.id));

  /* Read books first for the two popular slots; anything else only if
     the shelf is too thin to fill them. */
  const read = pool.filter(hasAudience);
  take(read, "popular");
  take(left().filter(hasAudience), "popular");
  while (out.length < 2 && take(left(), "popular")) { /* thin shelf */ }

  /* The quiet slot is rated first and shuffled second. Without the
     shuffle one book wins it forever: the same Sherlock collection was
     the "hidden gem" for five of the seven crime readers, which is the
     opposite of hidden. */
  const quiet = left().filter(isGem).sort((a, b) =>
    (believableRating(b) + shuffleFor(customer.id, b.id) * 1.2)
    - (believableRating(a) + shuffleFor(customer.id, a.id) * 1.2));

  /* Some shelves have no gem at all - there is no horror novel in the
     catalogue between a hundred and forty thousand votes. Then a third
     well-read book fills the slot, and if there is not one of those
     either the list is two books long. Two good suggestions beat three
     with a dud in it. */
  if (!take(quiet, "gem")) take(left().filter(hasAudience), "popular");
  return out;
}

/* ================= what the critics picked =================

   The list above is filtered to the shelf the email is about, which is
   right for it and wrong for this: ten of the eleven books a publication
   or a prize named this year are literary fiction or history, so a
   crime reader's tail never showed one. These get their own line, drawn
   from the genres the READER ticked rather than from the book we happen
   to be writing about.

   It is the only signal in the system that comes from somebody whose
   job is reading, so it does not have to beat a rating to be worth
   saying - it is a different claim. */

const CRITICS_PICKS = 2;

export function acclaimedFor(customer, shownAlready = []) {
  const genres = new Set(customer.favouriteGenres || []);
  if (!genres.size) return [];

  const skip = new Set(shownAlready.map((b) => b.id));
  for (const said of namedBooks(customer)) skip.add(said.bookId);
  for (const bought of purchasedBooks(customer)) skip.add(bought.id);

  const profile = tasteProfile(customer);
  const picks = allBooks()
    .filter((b) => b.acclaim && genres.has(b.genre) && !skip.has(b.id))
    .sort((a, b) => (affinity(b, profile) + shuffleFor(customer.id, b.id))
                  - (affinity(a, profile) + shuffleFor(customer.id, a.id)));

  const authors = new Set();
  const out = [];
  for (const book of picks) {
    if (out.length >= CRITICS_PICKS) break;
    if (authors.has(book.author)) continue;
    authors.add(book.author);
    out.push(book);
  }
  return out;
}

/* ================= want list ================= */

function wantListMatches(customer) {
  const inventory = getInventory();
  const boughtIds = new Set(customer.purchases.map((p) => p.bookId));
  const wantedIds = new Set(customer.wantList.map((w) => w.bookId));
  const wantedAuthors = new Set([
    ...customer.wantList.map((w) => w.author),
    ...customer.favouriteAuthors,
  ]);

  const matches = [];
  for (const item of inventory) {
    const book = bookById(item.bookId);
    if (!book || boughtIds.has(book.id)) continue;

    /* An exact title on their list is the real prize. */
    if (wantedIds.has(book.id)) {
      matches.push({
        book, item, type: "wantlist",
        reason: "On their want list",
        reasonForReader: SHOP.reason.wantlist,
        detail: `${item.condition} · €${item.price.toFixed(2)}`,
        score: 100 + item.arrivedAt / 1e13,
      });
    } else if (wantedAuthors.has(book.author)) {
      matches.push({
        book, item, type: "author",
        reason: fill(INTERNAL.collected, { author: book.author }),
        reasonForReader: fill(SHOP.reason.collected, { author: book.author }),
        detail: `${item.condition} · €${item.price.toFixed(2)}`,
        score: 60 + item.arrivedAt / 1e13,
      });
    }
  }

  return matches.sort((a, b) => b.score - a.score).slice(0, MAX_MATCHES);
}

/* ================= the public bit ================= */

/** Every book we would tell this one customer about. */
export function matchesFor(customer) {
  return getSettings().mode === "wantList"
    ? wantListMatches(customer)
    : newReleaseMatches(customer);
}

/** The same thing for everyone, as a Map of customer id -> matches. */
export function allMatches(customers = getCustomers()) {
  const out = new Map();
  for (const c of customers) out.set(c.id, matchesFor(c));
  return out;
}

/** Headline numbers for the dashboard. */
export function matchSummary(customers = getCustomers()) {
  const byCustomer = allMatches(customers);
  const flat = [...byCustomer.values()].flat();
  const weekAgo = Date.now() - 7 * 24 * 60 * 60 * 1000;

  const tally = (values) => {
    const counts = {};
    values.forEach((v) => { counts[v] = (counts[v] || 0) + 1; });
    return Object.entries(counts).sort((a, b) => b[1] - a[1]);
  };

  return {
    byCustomer,
    total: flat.length,
    reached: [...byCustomer.values()].filter((m) => m.length).length,
    thisWeek: flat.filter((m) => m.item && m.item.arrivedAt > weekAgo).length,
    byGenre: tally(flat.map((m) => m.book.genre)),
    byAuthor: tally(flat.map((m) => m.book.author)),
  };
}

/* ================= simulated second-hand stock ================= */

const CONDITIONS = ["Like new", "Very good", "Good", "Well read"];

/**
 * Pretends a crate of second-hand books just came in.
 *
 * Deliberately rigged, exactly like the demo customers: roughly two
 * thirds of each crate is drawn from books somebody is actually
 * waiting for. A truly random ten books out of 396 would match almost
 * nobody, and you would be left demonstrating an empty screen.
 */
export function simulateStockArrival(count = 10) {
  const customers = getCustomers();
  const wanted = [...new Set(customers.flatMap((c) => c.wantList.map((w) => w.bookId)))];
  const inStock = new Set(getInventory().map((i) => i.bookId));

  const pickFrom = (pool) => pool[Math.floor(Math.random() * pool.length)];
  const wantedTarget = Math.round(count * 0.6);
  const chosen = [];

  const take = (pool, howMany) => {
    let guard = 0;
    while (chosen.length < howMany && guard++ < 400) {
      const id = pickFrom(pool);
      if (!id || inStock.has(id) || chosen.includes(id)) continue;
      chosen.push(id);
    }
  };

  if (wanted.length) take(wanted, wantedTarget);
  take(allBooks().map((b) => b.id), count);

  const arrivals = chosen.map((bookId) => ({
    bookId,
    arrivedAt: Date.now(),
    condition: CONDITIONS[Math.floor(Math.random() * CONDITIONS.length)],
    price: Math.round((4 + Math.random() * 9) * 2) / 2,   // €4.00–€13.00, to the 50c
  }));

  /* Newest first, and the shelf only holds so much. */
  saveInventory([...arrivals, ...getInventory()].slice(0, 80));
  return arrivals;
}
