/* ===================================================================
   member.mjs — a Blurb member, in the shape the engine reads.

   The engine was written for a bookshop's customers, which arrived
   from a Google Form with an explicit list of favourite authors and
   favourite genres. A Blurb member arrives from a shelf row in
   Supabase. This turns one into the other.

   The CRM already had a version of this, in
   tools/fetch_blurb_members.py, and the shape below is deliberately
   the same one so that a member scored here and a member scored there
   cannot disagree. What that file could NOT do is the reader card: it
   was written before the card existed and still says

       # Blurb never asks about genres, so the genre campaign simply
       # has nothing to work with for these readers.
       "favouriteGenres": [],

   which has not been true since 001_reader_card.sql. shelves.genres
   holds the member's own answer, from the same thirteen names the
   catalogue files its books under -- so the genre half of the engine,
   dark for every Blurb member until now, lights up here.
   =================================================================== */

/* Both constants are the CRM's, kept identical on purpose: the two
   audiences should arrive at the engine looking alike. */
const LIKED        = 4;   // stars at which a review counts as "liked"
const MAX_AUTHORS  = 5;   // the questionnaire's own cap

/** "Ada Lovelace" -> { firstName: "Ada", lastName: "Lovelace" } */
function splitName(name) {
  const parts = String(name || "").trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return { firstName: "", lastName: "" };
  return { firstName: parts[0], lastName: parts.slice(1).join(" ") };
}

/* Writers this member rated well, newest first, no repeats. The shelf
   is already newest-first, so the order says something: the writer they
   liked last week outranks the one they liked in March. */
function authorsFromShelf(items) {
  const seen = new Set();
  const out = [];
  for (const it of items) {
    if (!it || typeof it !== "object") continue;
    const stars = Number(it.s) || 0;
    const author = String(it.a || "").trim();
    if (stars < LIKED || !author) continue;
    const key = author.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(author);
  }
  return out;
}

/* What to put in "a book you loved": their own words at sign-up first,
   because they chose that one on purpose; otherwise the best thing on
   the shelf. */
function bestLoved(items, recBook) {
  const stated = String(recBook || "").trim();
  if (stated) return stated;
  let best = null;
  for (const it of items) {
    if (!it || typeof it !== "object") continue;
    const stars = Number(it.s) || 0;
    const title = String(it.t || "").trim();
    if (stars >= LIKED && title && (!best || stars > best[0])) best = [stars, title];
  }
  return best ? best[1] : "";
}

/**
 * A shelf row (plus the address behind it) as a customer the engine reads.
 *
 * @param {object} shelf  a row of public.shelves, reader card included
 * @param {string} email  from auth.users; the shelf does not carry it
 */
export function toCustomer(shelf, email) {
  const items = Array.isArray(shelf.items) ? shelf.items : [];
  const { firstName, lastName } = splitName(shelf.name);

  /* The card first, the shelf second.
     Naming somebody as a favourite author is a flat statement about
     taste. Giving a book four stars is a statement about one book, and
     only implies the author. So the five names from the card go in
     front, and well-rated writers from the shelf fill whatever room is
     left -- which means a member who filled in the card gets scored on
     what they said, and one who did not still gets scored on what they
     did. Deduplicated case-insensitively, because "Le Guin" typed into
     the card and "le guin" typed into a review are one writer. */
  const fromCard = (Array.isArray(shelf.fav_authors) ? shelf.fav_authors : [])
    .map((a) => String(a || "").trim())
    .filter(Boolean);

  const authors = [];
  const seen = new Set();
  for (const name of [...fromCard, ...authorsFromShelf(items)]) {
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    authors.push(name);
    if (authors.length >= MAX_AUTHORS) break;
  }

  return {
    id: shelf.user_id,                 // the Supabase uuid
    firstName,
    lastName,
    email: String(email || "").trim(),

    /* The reader card, straight through. The thirteen names it offers
       are checked against a constraint in 001_reader_card.sql and are
       the same thirteen the catalogue files books under, so no mapping
       is needed or wanted -- a mapping here would be a place for the
       two lists to drift apart. */
    favouriteGenres: Array.isArray(shelf.genres) ? shelf.genres : [],
    otherInterests: [],

    favouriteAuthors: authors,
    resolvedAuthors: [],               // matching.js resolves these live
    purchases: [],                     // seed.js maps over this; never absent
    statedBooks: [],                   // matching.js resolves saidLoved live
    saidReading: "",                   // Blurb does not ask
    saidLoved: bestLoved(items, shelf.rec_book),
    wantList: [],

    notes: `${items.length} book(s) shelved on Blurb`
         + (authors.length ? `, reads ${authors.slice(0, 3).join(", ")}` : ""),
    frequency: "either",
    frequencyLabel: "Not asked on Blurb",

    source: "Blurb",                   // js/brand.js keys the Blurb brand off this
    signedUpAt: shelf.joined,
    lastEmailAt: null,

    shelf: items,
  };
}

/* ---------- who this email is for ----------
   The audience Stefan asked for: a member who finished the reader card.
   Both halves, because the email's whole claim is that it was built
   from what they said about themselves, and a member who named five
   authors but no genres has only told us half of that.

   Checked on the card alone and never on the shelf: somebody can fill
   the card in the minute they join, and this email goes out the next
   day. Requiring shelved books as well would quietly make it an email
   for people who had already been active, which is not what it is. */
export function cardComplete(shelf) {
  const genres = Array.isArray(shelf.genres) ? shelf.genres : [];
  const authors = Array.isArray(shelf.fav_authors) ? shelf.fav_authors : [];
  return genres.length > 0 && authors.length > 0;
}
