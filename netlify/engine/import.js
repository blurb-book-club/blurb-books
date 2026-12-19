/* ===================================================================
   import.js — turns questionnaire answers into real customers.

   The demo invents 30 people. This file does the opposite: it takes a
   CSV exported from the pilot questionnaire and produces customers
   with the same shape, so every screen in the app works on them
   without knowing where they came from.

   Nothing here touches the DOM or localStorage. It takes text in and
   hands records out, which is what makes it testable and what makes
   the screen around it short.

   WHAT A REAL PRODUCT WOULD DO INSTEAD: the sign-up form would post
   straight into the database and this file would not exist. It exists
   because the pilot collects answers in Google Forms, which is the
   right call for fifteen people and the wrong one for fifteen hundred.
   =================================================================== */

import { allBooks, GENRE_ORDER } from "./api.js";

/* ---------- reading the CSV ----------

   Written out by hand rather than pulled from a library, because the
   whole app has no dependencies and this is thirty lines. It handles
   the two things that break naive splitting: fields wrapped in quotes
   that contain commas, and fields that contain line breaks — both of
   which the free-text answers are full of. */
export function parseCSV(text) {
  const rows = [];
  let row = [], field = "", inQuotes = false;

  text = text.replace(/\r\n?/g, "\n");          // Windows and old Mac endings

  for (let i = 0; i < text.length; i++) {
    const c = text[i];

    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; }   // "" means a literal "
        else inQuotes = false;
      } else field += c;
      continue;
    }

    if (c === '"') inQuotes = true;
    else if (c === ",") { row.push(field); field = ""; }
    else if (c === "\n") { row.push(field); rows.push(row); row = []; field = ""; }
    else field += c;
  }
  if (field.length || row.length) { row.push(field); rows.push(row); }

  return rows.filter((r) => r.some((cell) => cell.trim() !== ""));
}

/* ---------- finding the columns ----------

   Matched on what the header says rather than on position, because
   anyone can add a question to the form and move every column along
   by one. Each entry is a list of hints; the first header containing
   one of them wins. */
const COLUMNS = {
  timestamp: ["timestamp"],
  firstName: ["first name", "name"],
  email:     ["email"],
  genres:    ["what do you actually read", "genre"],
  authors:   ["authors you", "favourite author"],
  current:   ["reading right now", "currently reading"],
  loved:     ["loved in the last year", "book you loved"],
  frequency: ["how often"],
  consent:   ["can i email you", "consent"],
  notes:     ["anything else"],
};

export function mapColumns(header) {
  const clean = header.map((h) => h.toLowerCase().trim());
  const found = {};
  for (const [field, hints] of Object.entries(COLUMNS)) {
    found[field] = clean.findIndex((h) => hints.some((hint) => h.includes(hint)));
  }
  return found;
}

/* ---------- matching up names ----------

   People type "ursula leguin" and the catalogue says "Ursula K. Le
   Guin". Stripping everything that is not a letter and dropping
   initials makes both of those "ursulaleguin", which is enough to
   join them up. A second key with the words sorted catches anyone who
   wrote the surname first. */
const strip = (s) => (s || "").toLowerCase().normalize("NFD")
  .replace(/[̀-ͯ]/g, "").replace(/[^a-z\s]/g, " ")
  .split(/\s+/).filter((w) => w.length > 1);

const joinKey = (s) => strip(s).join("");
const sortKey = (s) => [...strip(s)].sort().join("");

/* The same two keys tools/fetch_recommendations.py writes its file
   under, so a name typed on the form finds its recommendations however
   it was spelled. Exported because the matcher needs them too. */
export const authorKey = joinKey;
export function authorLooseKey(name) {
  const w = strip(name);
  if (!w.length) return null;
  return w.length === 1 ? w[0] : `${w[0][0]}:${w[w.length - 1]}`;
}

/* ---------- one letter out ----------

   "Richard Osmand" is Richard Osman, and "Freida MacFadden" is Freida
   McFadden. Both were typed by readers on the form, both are authors we
   hold, and both matched nothing - so one reader was told we had no news
   for him while a book by the author he named sat in the catalogue.

   Edit distance fixes that, carefully: the first letter has to agree,
   and a longer name has to be a closer match in proportion, so
   "Hoban"/"Hogan" stay two different writers. */
function editDistance(a, b, limit) {
  if (Math.abs(a.length - b.length) > limit) return limit + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    let best = i;
    for (let j = 1; j <= b.length; j++) {
      row[j] = Math.min(prev[j] + 1, row[j - 1] + 1,
                        prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      best = Math.min(best, row[j]);
    }
    if (best > limit) return limit + 1;        // no point finishing
    prev = row;
  }
  return prev[b.length];
}

/** The closest key within a typo's distance, or null. */
function nearest(key, keys) {
  if (!key || key.length < 6) return null;     // too short to guess safely
  const limit = key.length >= 12 ? 2 : 1;
  let bestKey = null, bestAt = limit + 1;
  for (const candidate of keys) {
    if (candidate[0] !== key[0]) continue;     // first letter must agree
    const d = editDistance(key, candidate, limit);
    if (d < bestAt) { bestAt = d; bestKey = candidate; }
  }
  return bestAt <= limit ? bestKey : null;
}

let authorIndex = null;

function buildAuthorIndex() {
  if (authorIndex) return authorIndex;
  authorIndex = new Map();
  for (const b of allBooks()) {
    for (const key of [joinKey(b.author), sortKey(b.author)]) {
      if (key && !authorIndex.has(key)) authorIndex.set(key, b.author);
    }
  }
  return authorIndex;
}

/** The catalogue's spelling of an author, or null if we don't hold them. */
export function resolveAuthor(name) {
  const index = buildAuthorIndex();
  const exact = index.get(joinKey(name)) || index.get(sortKey(name));
  if (exact) return exact;
  const near = nearest(joinKey(name), index.keys());
  return near ? index.get(near) : null;
}

/* Titles get the same treatment, minus a leading "the" or "a" — half
   the answers say "Piranesi" and half say "The Piranesi". */
/* People answer "a book you loved" with the book AND the author:
   "Middlemarch by George Elliot", "An Apprenticeship - Clarice
   Lispector". Everything after a " by " or a dash is dropped, or the
   title never matches. */
const justTitle = (s) => (s || "")
  .replace(/\s+by\s+[^,;]+$/i, "")
  .replace(/\s+[-\u2013\u2014]\s+[^,;]+$/, "")
  .trim();

const titleKey = (s) => joinKey(justTitle(s).replace(/^\s*(the|a|an)\s+/i, ""));

let titleIndex = null;

export function resolveTitle(title) {
  if (!titleIndex) {
    titleIndex = new Map();
    for (const b of allBooks()) {
      const key = titleKey(b.title);
      if (key && !titleIndex.has(key)) titleIndex.set(key, b);
    }
  }
  const key = titleKey(title);
  if (!key) return null;
  const exact = titleIndex.get(key);
  if (exact) return exact;
  const near = nearest(key, titleIndex.keys());   // "Between Two Fired"
  return near ? titleIndex.get(near) : null;
}

/** Called after the catalogue is reloaded, so the indexes are rebuilt. */
export function forgetIndexes() { authorIndex = null; titleIndex = null; }

/* ---------- pulling apart one answer ---------- */

/* Google Forms joins multi-select answers with ", ", which would be
   fine if nobody ever typed a comma into the "Other" box. So instead
   of splitting, we look for each genre we know by name and take what
   is left over as free text. */
function splitGenres(cell) {
  let rest = ` ${cell} `;
  const picked = [];

  for (const genre of GENRE_ORDER) {
    const at = rest.toLowerCase().indexOf(genre.toLowerCase());
    if (at === -1) continue;
    picked.push(genre);
    rest = rest.slice(0, at) + " , " + rest.slice(at + genre.length);
  }

  const other = rest.split(/[,;]+/)
    .map((s) => s.replace(/^\s*and\s+/i, "").trim())
    .filter((s) => s.length > 1);

  return { picked, other };
}

/* One author per line was the instruction. Not everybody followed it,
   so commas and semicolons count as separators too. */
function splitAuthors(cell) {
  return (cell || "").split(/[\n;,]+/)
    .map((s) => s.replace(/^\s*(and|&)\s+/i, "").trim())
    .filter((s) => s.length > 2)
    .slice(0, 8);
}

const FREQUENCY = [
  [/only when/i,  "onMatch",  "Only when something matches"],
  [/once a month/i, "monthly", "A roundup once a month"],
  [/twice/i,      "fortnightly", "Twice a month"],
  [/either/i,     "either",   "Either is fine"],
];

function readFrequency(cell) {
  const hit = FREQUENCY.find(([re]) => re.test(cell || ""));
  return hit ? { code: hit[1], label: hit[2] } : { code: "either", label: "Either is fine" };
}

/* Google's timestamp is written in the spreadsheet's own locale, so
   "03/12/2026" could be March or December. We only use it to say when
   somebody signed up, so an unreadable one quietly becomes today
   rather than throwing the whole import away. */
function readDate(cell) {
  const dmy = (cell || "").match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (dmy) {
    const [, a, b, y] = dmy;
    const day = Number(a) > 12 ? a : b;          // whichever can only be a day
    const month = Number(a) > 12 ? b : a;
    return `${y}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  }
  const parsed = Date.parse(cell);
  return Number.isNaN(parsed) ? new Date().toISOString().slice(0, 10)
                              : new Date(parsed).toISOString().slice(0, 10);
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/* ---------- the main event ---------- */

/**
 * Turns parsed CSV rows into customers.
 * Returns { people, skipped, columns } — never throws on bad data,
 * because one person typing their surname into the email box should
 * not stop the other thirteen from being imported.
 */
export function buildCustomers(rows) {
  const columns = mapColumns(rows[0] || []);
  const people = [];
  const skipped = [];

  for (const row of rows.slice(1)) {
    const cell = (field) => (columns[field] >= 0 ? (row[columns[field]] || "").trim() : "");

    const whole = cell("firstName");
    const email = cell("email");

    if (!whole && !email) continue;                       // a blank line

    if (!EMAIL.test(email)) {
      skipped.push({ name: whole || "(no name)", email, why: "that email address is not usable" });
      continue;
    }

    const consentText = cell("consent");
    const consent = /^\s*(yes|true|✓)/i.test(consentText) || /email me/i.test(consentText);
    if (!consent) {
      skipped.push({ name: whole, email, why: "did not tick the consent box" });
      continue;
    }

    /* "Juergen Steinbaecker" in a field labelled First name. Take the
       first word as the first name and keep the rest. */
    const parts = whole.split(/\s+/);
    const { picked, other } = splitGenres(cell("genres"));

    const stated = [];
    for (const [field, kind] of [["loved", "loved"], ["current", "current"]]) {
      const book = resolveTitle(cell(field));
      if (book) stated.push({ bookId: book.id, kind, title: book.title, author: book.author });
    }

    const authors = splitAuthors(cell("authors"));
    const frequency = readFrequency(cell("frequency"));

    people.push({
      id: crypto.randomUUID(),
      firstName: parts[0] || "Reader",
      lastName: parts.slice(1).join(" "),
      email,
      favouriteGenres: picked,
      otherInterests: other,
      favouriteAuthors: authors,
      resolvedAuthors: authors.map(resolveAuthor).filter(Boolean),
      purchases: [],                       // a questionnaire has none
      statedBooks: stated,
      saidReading: cell("current"),
      saidLoved: cell("loved"),
      wantList: [],
      notes: cell("notes"),
      frequency: frequency.code,
      frequencyLabel: frequency.label,
      consent: true,
      source: "Questionnaire",
      signedUpAt: readDate(cell("timestamp")),
      lastEmailAt: null,
    });
  }

  return { people, skipped, columns };
}

/**
 * What the import would do, before it does it. Existing customers are
 * matched on email: the same person filling the form twice updates
 * their answers rather than appearing on the list twice.
 */
export function planImport(people, existing) {
  const byEmail = new Map(existing.map((c) => [c.email.toLowerCase(), c]));
  const fresh = [], updates = [];

  for (const person of people) {
    const match = byEmail.get(person.email.toLowerCase());
    if (match) updates.push({ ...person, id: match.id, signedUpAt: match.signedUpAt });
    else fresh.push(person);
  }
  return { fresh, updates };
}
