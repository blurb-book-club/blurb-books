/* ===================================================================
   catalogue.mjs — getting 1,277 books out of the database and into
   the engine.

   The engine does not fetch its own data: netlify/engine/api.js takes
   the catalogue as an argument, deliberately, so the same source runs
   under Node here and under jsc on a laptop. This file is the Blurb
   half of that bargain -- it knows where Blurb keeps the catalogue and
   what Blurb's column names are, and the engine knows neither.

   It is the ONLY place that maps between the two. The database is
   snake_case like the rest of the schema; the engine wants the
   camelCase of the CRM's books.json. One mapping, in one file, so a
   renamed column breaks here loudly instead of somewhere downstream
   quietly recommending nothing.
   =================================================================== */

import { rest } from "./club.mjs";
import { setCatalogue, catalogueLoaded, allBooks } from "../engine/api.js";

/* Supabase caps a single PostgREST response at 1,000 rows (db-max-rows),
   and 1,277 books is more than that. The cap does not error -- it hands
   back 1,000 rows and says nothing -- which is exactly the sort of
   silent wrongness that would show up as slightly worse recommendations
   and never as a bug. So this pages, explicitly. */
const PAGE = 1000;

/* A ceiling, so a mistake in the loop cannot turn into a function that
   calls Supabase until Netlify kills it. 20 pages is 20,000 books. */
const MAX_PAGES = 20;

/* Below this, something is wrong and it is better to send nothing than
   to send recommendations drawn from a fraction of the shelf. An empty
   table reads as "the push script has not run yet"; 300 books reads as
   "the push script half ran", and that is the case worth refusing. */
const MIN_BOOKS = 500;

/**
 * One row of public.catalogue -> one book the engine understands.
 *
 * Every key here is one matching.js or copy.js actually reads. Nothing
 * is invented and nothing is dropped: the shape is the CRM's, because
 * the scoring was written against the CRM's.
 */
function toBook(row) {
  return {
    id:              row.id,
    workKey:         row.work_key || `/works/${row.id}`,
    title:           row.title,
    author:          row.author || "",
    authorKey:       row.author_key || "",
    year:            row.year,
    published:       row.published || "",
    series:          row.series || "",
    coverId:         row.cover_id,

    /* The cover of an edition Open Library files under English, filled
       in by tools/english_covers.py (007_english_covers.sql adds the
       column). cover_id above is the WORK's default cover, and a work is
       every edition in every language -- for Raymond E. Feist's Magician
       that default is the German jacket.

       Undefined rather than null until the migration has been run, which
       is why this is coalesced here and not left to the caller: the
       email prefers coverIdEn and falls back to coverId, so a catalogue
       that has never been checked keeps exactly the covers it has. */
    coverIdEn:       row.cover_id_en || null,
    genre:           row.genre,
    subjects:        row.subjects || [],

    /* numeric comes back from PostgREST as a JSON number already, but
       a null rating must stay null rather than become 0: the engine
       tests `b.rating` for presence in places and 0 is a rating. */
    rating:          row.rating,
    goodreadsId:     row.goodreads_id || "",
    goodreadsRating: row.goodreads_rating,

    /* These three are not null in the table precisely so that they
       arrive as numbers here. Every test in matching.js is a ">=", and
       null >= 200 is null, which is not false. */
    goodreadsVotes:  row.goodreads_votes,
    olVotes:         row.ol_votes,
    shelved:         row.shelved,

    recent:          row.recent,
    description:     row.description,
    acclaim:         row.acclaim,
  };
}

/** One row of public.catalogue_authors -> one entry in similar.json. */
function toAuthor(row) {
  return { author: row.author, fans: row.fans, books: row.books || [] };
}

async function pagedSelect(table, select, where = "") {
  const out = [];
  for (let page = 0; page < MAX_PAGES; page++) {
    /* order=id.asc is not cosmetic. Paging with limit and offset over
       an unordered result is undefined -- Postgres may return rows in a
       different order between the two requests, which would silently
       both skip and duplicate books. */
    const rows = await rest.select(
      table,
      `?select=${select}&order=${table === "catalogue" ? "id" : "author_key"}.asc`
      + where
      + `&limit=${PAGE}&offset=${page * PAGE}`,
    );
    if (!rows || !rows.length) break;
    out.push(...rows);
    /* A short page is the last page. An exactly-full final page costs
       one extra empty request, which is the right price for not having
       to ask the database how many rows it has. */
    if (rows.length < PAGE) break;
  }
  return out;
}

/**
 * Loads the catalogue into the engine. Call before matchesFor().
 *
 * Safe to call more than once: a warm function instance keeps the
 * engine's module state, so the second call is free rather than
 * another 1.1 MB over the wire.
 *
 * Throws rather than returning something empty. A recommendation email
 * built from no catalogue is an email with no books in it, and that is
 * worse than an email that did not go out -- the claim in
 * shelves.recommended_at would be spent and the member would never get
 * another one.
 */
export async function loadCatalogue() {
  if (catalogueLoaded()) return allBooks().length;

  /* Held-back books never reach the engine.

     A question bank tagged "Science & ideas" with 204 shelvings passes
     every test matching.js applies, because every one of them asks
     whether a book is any good and none of them asks whether it is a
     book somebody reads for pleasure. So it is filtered out one step
     earlier, here, rather than by adding a fourteenth condition to
     scoring that has been tested on real readers.

     Done in the query rather than with .filter() after the fact so that
     an excluded book never counts towards the page size either -- and
     so MIN_BOOKS below counts books that can actually be recommended,
     which is the number worth having a floor on. */
  /* Children's books never reach the engine either.

     Stefan's card says Fantasy & sci-fi and the engine's third pick for
     him was Skippyjon Jones, a picture book about a Siamese kitten who
     thinks he is a chihuahua. Nothing scored it wrongly: it is filed
     under Fantasy & sci-fi, it is well rated, people have read it, and
     every test matching.js applies asks whether a book is any good --
     not who it is for. Same shape as the question bank, same fix, one
     step earlier than scoring.

     'ya' is NOT held back. Blurb's thirteen genres do not distinguish
     young adult from adult and several members plainly read it, so
     excluding it would quietly remove books people want. A picture book
     is a different claim: nobody filling in a reader card means one.

     WRITTEN SO IT WORKS BEFORE THE MIGRATION HAS RUN. PostgREST answers
     a filter on a column that does not exist with 400 / 42703, and a
     deploy that reaches production before somebody runs
     008_who_a_book_is_for.sql would otherwise stop the daily send dead.
     So the filter is tried, and on that one error it is dropped and the
     catalogue loads exactly as it did before -- one picture book in a
     tail list is a far smaller failure than no email at all. */
  const ADULT = "&or=(audience.is.null,audience.eq.ya)";

  let rows;
  try {
    rows = await pagedSelect("catalogue", "*", "&excluded_reason=is.null" + ADULT);
  } catch (err) {
    const why = String((err && err.message) || err);
    if (!/42703|audience/.test(why)) throw err;
    rows = await pagedSelect("catalogue", "*", "&excluded_reason=is.null");
  }

  if (!rows.length) {
    throw new Error(
      "public.catalogue is empty. Run tools/push_catalogue.py to load it.",
    );
  }
  if (rows.length < MIN_BOOKS) {
    throw new Error(
      `public.catalogue has only ${rows.length} books, which is too few to `
      + `recommend from. Expected about 1,277 -- re-run tools/push_catalogue.py.`,
    );
  }

  /* Optional, and allowed to stay that way: without it the engine has
     one fewer signal and says so by simply producing no "similar"
     matches. Not worth failing a send over. */
  let authors = {};
  try {
    const rows2 = await pagedSelect("catalogue_authors", "*");
    for (const r of rows2) authors[r.author_key] = toAuthor(r);
  } catch {
    authors = {};
  }

  setCatalogue({ books: rows.map(toBook) }, { authors });
  return rows.length;
}
