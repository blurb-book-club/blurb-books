/* ===================================================================
   check_rec_package.mjs — run the whole recommendation email against
   the real catalogue and the club's real shelves, on a laptop, sending
   nothing.

   HOW TO RUN IT

     python3 tools/dump_for_check.py /tmp/blurb-check.json
     /System/Library/Frameworks/JavaScriptCore.framework/Versions/A/\
Helpers/jsc -m tools/check_rec_package.mjs /tmp/blurb-check.json

   WHAT IT ACTUALLY CHECKS. Everything between a shelf row and the
   finished HTML: the engine's scoring, which signal leads, which
   sentence each card gets, whether two cards repeat themselves,
   whether the first card's reason is dropped when the opening already
   said it, the tail sections, and the subject line.

   WHAT IT CANNOT CHECK. The database reads either side -- loadCatalogue
   and clubFavourites -- because jsc has no network. That is exactly why
   pickCards() and finish() are pure and exported: the untestable part
   is now two function calls rather than the whole assembly.

   It prints one block per member and a list of FAILED assertions at the
   end. No output under "problems" is the point of the exercise.
   =================================================================== */

import { setCatalogue } from "../netlify/engine/api.js";
import { matchesFor } from "../netlify/engine/matching.js";
import { toCustomer, cardComplete } from "../netlify/engine/member.mjs";
import { pickCards, finish, MAX_BOOKS, MAX_CARDS } from "../netlify/lib/recommend.mjs";
import { buildRecEmail, subjectFor } from "../netlify/lib/recemail.mjs";

const path = (typeof arguments !== "undefined" && arguments[0]) || "/tmp/blurb-check.json";
const dump = JSON.parse(readFile(path));

/* The same snake_case -> camelCase mapping netlify/lib/catalogue.mjs
   does. Copied rather than imported because catalogue.mjs reaches for
   the database on import of its own dependencies; if these two ever
   disagree, this check is the thing that would stop being true, which
   is why every field is listed rather than spread. */
const toBook = (row) => ({
  id: row.id, workKey: row.work_key || `/works/${row.id}`,
  title: row.title, author: row.author || "", authorKey: row.author_key || "",
  year: row.year, published: row.published || "", series: row.series || "",
  coverId: row.cover_id, coverIdEn: row.cover_id_en || null,
  genre: row.genre, subjects: row.subjects || [],
  rating: row.rating, goodreadsId: row.goodreads_id || "",
  goodreadsRating: row.goodreads_rating, goodreadsVotes: row.goodreads_votes,
  olVotes: row.ol_votes, shelved: row.shelved, recent: row.recent,
  description: row.description, acclaim: row.acclaim,
});

const authors = {};
for (const a of dump.authors) {
  authors[a.author_key] = { author: a.author, fans: a.fans, books: a.books || [] };
}
/* The same thing netlify/lib/catalogue.mjs does: children's books never
   reach the engine. Before 008_who_a_book_is_for.sql has been run the
   column is absent from the dump and this filters nothing, which is
   also what the loader does. */
const usable = dump.books.filter((row) => row.audience !== "children");
setCatalogue({ books: usable.map(toBook) }, { authors });

print(`catalogue: ${usable.length} books`
    + (usable.length !== dump.books.length
        ? ` (${dump.books.length - usable.length} children's books held back)` : "")
    + `, ${dump.authors.length} authors`);
print(`shelves:   ${dump.shelves.length}\n`);

const problems = [];
const fail = (who, what) => problems.push(`${who}: ${what}`);

for (const shelf of dump.shelves) {
  const who = shelf.username || shelf.name || shelf.user_id.slice(0, 8);
  const complete = cardComplete(shelf);

  const customer = toCustomer(shelf, "someone@example.com");
  const matches = (matchesFor(customer) || []).slice(0, MAX_BOOKS);
  const picked = pickCards(matches);
  /* No club fill-in offline: clubFavourites reads the database. What is
     shown here is what the engine alone produced, which is the number
     worth looking at anyway. */
  const pack = finish(customer, picked, []);

  const firstName = String(shelf.name || "").trim().split(/\s+/)[0] || "";
  const subject = subjectFor(pack.lead, firstName);

  print(`---- ${who} ${complete ? "" : "(incomplete card — would not be sent)"}`);
  print(`  card:    ${(shelf.fav_authors || []).join(", ") || "(no authors)"}`);
  print(`  genres:  ${(shelf.genres || []).join(", ") || "(none)"}`);
  print(`  matches: ${matches.length} scored, ${pack.cards.length} cards`
      + (pack.cards.length < MAX_CARDS
          ? `, ${MAX_CARDS - pack.cards.length} would be filled from the club` : ""));

  if (!pack.cards.length) { print("  (no books)\n"); continue; }

  print(`  lead:    ${pack.lead.kind}  author=${pack.lead.author || "—"}`);
  print(`  subject: ${subject}`);

  for (const c of pack.cards) {
    print(`    • ${c.title} — ${c.author}`);
    print(`      ${c.reasonKind}: ${c.echoesOpening ? "(dropped: the opening says it)" : c.reason || "(none)"}`);
    print(`      cover=${c.coverIdEn || c.coverId || "none"}`
        + `${c.coverIdEn ? " (english)" : ""}`
        + `  gr=${c.goodreadsId || "search"}`
        + `  ${c.rating ? `${c.rating.value} / ${c.rating.votes}` : "no rating"}`);
    print(`      hook: ${c.hook || "(none)"}`);
  }
  if (pack.alsoRead.length) {
    print(`  more in ${pack.genre}: `
        + pack.alsoRead.map((t) => `${t.title}${t.tag ? ` [${t.tag}]` : ""}`).join("; "));
  }
  if (pack.critics.length) {
    print(`  critics: ` + pack.critics.map((t) => `${t.title} [${t.tag}]`).join("; "));
  }

  /* ---------- the assertions ---------- */
  const built = buildRecEmail(pack, { firstName, unsubUrl: "https://x/u", club: null });
  const h = built.html;

  if (pack.cards.length > MAX_CARDS) fail(who, `${pack.cards.length} cards, max is ${MAX_CARDS}`);

  const seenAuthors = pack.cards.map((c) => c.author.toLowerCase());
  if (new Set(seenAuthors).size !== seenAuthors.length) fail(who, "the same author twice");

  const seenIds = pack.cards.map((c) => c.id);
  if (new Set(seenIds).size !== seenIds.length) fail(who, "the same book twice");

  /* The thing this whole change is about: two cards must not carry the
     same sentence. */
  const lines = pack.cards.filter((c) => !c.echoesOpening && c.reason).map((c) => c.reason);
  if (new Set(lines).size !== lines.length) fail(who, "two cards with the same reason line");

  /* Every reason line that was not dropped must reach the HTML.
     Compared ESCAPED: buildRecEmail runs every sentence through esc(),
     so "New in Science & ideas" arrives as "Science &amp; ideas" and a
     raw search for it finds nothing. The first version of this check
     did search raw and reported five failures that did not exist --
     a check weaker than the thing it checks is worse than no check,
     because it costs an hour before it is believed. */
  const escd = (v) => String(v)
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  if (pack.cards.some((c) => !c.echoesOpening && c.reason
      && h.indexOf(escd(c.reason)) === -1)) fail(who, "a reason line is missing from the HTML");

  /* Nothing from the bottom half may be an author already on a card. */
  const tailAuthors = [...pack.alsoRead, ...pack.critics].map((t) => t.author.toLowerCase());
  for (const a of tailAuthors) {
    if (seenAuthors.includes(a)) fail(who, `${a} is both a card and in the tail`);
  }

  /* The email itself. */
  if (/\{[a-z]+\}/.test(h)) fail(who, "an unfilled {blank} reached the HTML");
  if (/undefined|\bNaN\b|\[object Object\]/.test(h)) fail(who, "undefined / NaN / [object Object] in the HTML");
  if (/display:\s*(flex|grid)/.test(h)) fail(who, "flexbox or grid in an email");
  if (/href="http:/.test(h)) fail(who, "a plain http link");
  if (/<img (?![^>]*\balt=)/.test(h)) fail(who, "an image with no alt text");
  if (!/See it on Goodreads/.test(h)) fail(who, "no Goodreads button");
  if ((h.match(/<table/g) || []).length !== (h.match(/<\/table>/g) || []).length) {
    fail(who, "unbalanced <table>");
  }
  if ((h.match(/<td[ >]/g) || []).length !== (h.match(/<\/td>/g) || []).length) {
    fail(who, "unbalanced <td>");
  }
  if (!subject || subject.length > 90) fail(who, `subject is ${subject.length} characters`);
  if (!built.preheader) fail(who, "no preview line");
  if (built.preheader === subject) fail(who, "the preview line repeats the subject");

  print("");
}

print("==== problems ====");
if (!problems.length) print("none.");
for (const p of problems) print("  ! " + p);
print(`\n${problems.length} problem(s).`);
