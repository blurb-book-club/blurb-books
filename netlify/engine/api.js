/* ===================================================================
   api.js — the catalogue, with no browser underneath it.

   This file REPLACES the bookshop CRM's js/api.js. Everything else in
   this folder -- matching.js, import.js, seed.js, copy.js -- is the
   CRM's own code, copied across byte for byte and deliberately left
   alone, because the scoring in matching.js is the part that has been
   tested on real readers and must not quietly drift into a second
   version of itself.

   Two things had to change to run on a server, and they are the only
   two: the CRM loads the catalogue with fetch("data/books.json")
   against its own page, and it caches live Open Library answers in
   localStorage. Neither exists here.

   So the catalogue is INJECTED rather than fetched. Whoever is running
   the engine reads the file however their runtime reads files and calls
   setCatalogue(). That keeps this module free of node:fs, which in turn
   is what lets the whole engine run under jsc on a laptop for testing
   and under Node on Netlify in production, from the same source.

   WHERE THE CATALOGUE ITSELF LIVES is still open, and deliberately not
   answered here. data/books.json is not committed: its own source line
   reads "descriptions from Open Library and Google Books", and this
   repository is public. Open Library's data may be redistributed freely;
   Google Books' descriptions may not. So the file is in .gitignore until
   it has somewhere better to live -- most likely a table in Supabase,
   which is private, is where the rest of Blurb's data already is, and
   would let the catalogue be refreshed without a deploy.

   Nothing in this file assumes an answer. setCatalogue() takes parsed
   JSON from wherever the caller found it.

   Every export below is one the CRM's api.js also had, with the same
   name and the same return shape. The DOM half of that file -- cover
   images, placeholder cards -- is simply absent: matching.js never
   touched it, and a server has nothing to draw on.
   =================================================================== */

let catalogue = null;
let similar = {};

/* Linear .find over 1,277 books is what the CRM does, and bookById is
   called inside loops. A Map is the same answer, found sooner.

   Built skipping ids already seen, so a duplicated id resolves to the
   first one exactly as .find would have. The catalogue should not have
   duplicates; this is here so that if it ever does, the engine's
   answers do not change shape on the day it happens. */
let byId = new Map();

/**
 * Hands the engine its data. Call once, before anything else.
 *
 * @param {object} booksFile   the parsed data/books.json
 * @param {object} [similarFile] the parsed data/similar.json, if present
 */
export function setCatalogue(booksFile, similarFile) {
  const books = (booksFile && booksFile.books) || [];
  if (!books.length) throw new Error("The catalogue is empty.");

  catalogue = books;
  byId = new Map();
  for (const b of books) if (!byId.has(b.id)) byId.set(b.id, b);

  /* "Readers who love X also love Y", built offline by the CRM's
     tools/fetch_recommendations.py. Optional in the CRM and optional
     here: without it the engine has one fewer signal and says so by
     simply not producing those matches. */
  similar = (similarFile && similarFile.authors) || {};

  fillGenres();
  return catalogue;
}

export const catalogueLoaded = () => Boolean(catalogue);

export const allBooks   = () => catalogue || [];
export const bookById   = (id) => byId.get(id) || null;
export const booksByIds = (ids) => ids.map(bookById).filter(Boolean);
export const backlist    = () => allBooks().filter((b) => !b.recent);
export const recentBooks = () => allBooks().filter((b) => b.recent);

/* Keyed by a flattened author name, so "HP Lovecraft" and
   "H. P. Lovecraft" land on the same entry. */
export const similarTo = (authorKey) => similar[authorKey] || null;

/* The questionnaire's running order. Identical to the CRM's list, and
   identical to the thirteen genres Blurb's reader card offers -- which
   is the whole reason this engine can read a Blurb member at all. */
export const GENRE_ORDER = [
  "Literary fiction", "Crime & thriller", "Fantasy & sci-fi", "Romance",
  "Classics", "Horror", "Young adult", "Comics & graphic novels", "Poetry",
  "Biography & memoir", "History & politics", "Science & ideas",
  "Self-help & psychology",
];

/* Mutated in place, never replaced: import.js holds a reference. */
export const GENRES = [];

function fillGenres() {
  const present = [...new Set(allBooks().map((b) => b.genre))];
  const known = GENRE_ORDER.filter((g) => present.includes(g));
  const extra = present.filter((g) => !GENRE_ORDER.includes(g)).sort();
  GENRES.length = 0;
  GENRES.push(...known, ...extra);
}
