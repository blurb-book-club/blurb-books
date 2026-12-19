/* ===================================================================
   seed.js — invents 30 customers.

   The people are fake. Their purchases are real books from
   data/books.json, so every cover, title and author in this demo is
   genuine.

   One deliberate bit of rigging, worth understanding: purchases are
   weighted towards authors who HAVE a recent release in the catalogue.
   Left to pure chance, most customers would have bought only authors
   with nothing new out, and the "because you bought X" matching would
   almost never fire. A demo that shows nothing proves nothing.
   =================================================================== */

import { allBooks, backlist, GENRES } from "./api.js";
import { saveCustomers } from "./store.js";

/* ---------- small random helpers ---------- */
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
const pickSome = (arr, n) => [...arr].sort(() => Math.random() - 0.5).slice(0, n);
const between = (lo, hi) => lo + Math.floor(Math.random() * (hi - lo + 1));

/** A date somewhere in the last `months` months, as YYYY-MM-DD. */
function dateWithin(months) {
  const d = new Date();
  d.setDate(d.getDate() - between(1, months * 30));
  return d.toISOString().slice(0, 10);
}

/** "Sanne de Vries" -> "sanne.devries@example.com", never duplicated. */
function makeEmail(first, last, taken) {
  const clean = (s) => s.toLowerCase().normalize("NFD")
    .replace(/[̀-ͯ]/g, "").replace(/[^a-z]/g, "");
  let email = `${clean(first)}.${clean(last)}@example.com`;
  let n = 2;
  while (taken.has(email)) email = `${clean(first)}.${clean(last)}${n++}@example.com`;
  taken.add(email);
  return email;
}

/* ---------- the generator ---------- */

export async function generateCustomers(count = 30) {
  const names = await (await fetch("data/names.json")).json();
  const books = allBooks();
  const older = backlist();

  /* Authors who have both something on the backlist and something new.
     These are the ones that make new-releases mode look good. */
  const recentAuthors = new Set(books.filter((b) => b.recent).map((b) => b.author));
  const goldenBooks = older.filter((b) => recentAuthors.has(b.author));

  const takenEmails = new Set();
  const customers = [];

  for (let i = 0; i < count; i++) {
    const first = pick(names.first);
    const last = pick(names.last);

    /* Most readers have one strong genre and dabble in a second. */
    const favouriteGenres = pickSome(GENRES, Math.random() < 0.65 ? 2 : 1);
    const inGenre = older.filter((b) => favouriteGenres.includes(b.genre));

    /* About three quarters of customers get at least one author with a
       new release, so the matching engine has something to find. */
    const wantsGolden = i < Math.round(count * 0.75);
    const goldenInGenre = goldenBooks.filter((b) => favouriteGenres.includes(b.genre));
    const seedBooks = wantsGolden
      ? pickSome(goldenInGenre.length ? goldenInGenre : goldenBooks, between(1, 2))
      : [];

    /* Fill the rest of the basket from their genres, with the odd
       stray from elsewhere - nobody reads only one kind of book. */
    const basket = [...seedBooks];
    const target = between(3, 10);
    const pool = inGenre.length >= target ? inGenre : older;

    while (basket.length < target) {
      const strays = Math.random() < 0.15;
      const book = pick(strays ? older : pool);
      if (!basket.some((b) => b.id === book.id)) basket.push(book);
    }

    const purchases = basket
      .map((b) => ({ bookId: b.id, date: dateWithin(24) }))
      .sort((a, b) => b.date.localeCompare(a.date));

    /* Favourite authors: anyone they bought more than once, plus one
       or two of the rest. This is what a CRM would infer from history. */
    const tally = {};
    basket.forEach((b) => { tally[b.author] = (tally[b.author] || 0) + 1; });
    const repeats = Object.keys(tally).filter((a) => tally[a] > 1);
    const singles = Object.keys(tally).filter((a) => tally[a] === 1);
    const favouriteAuthors = [...new Set([
      ...repeats,
      ...seedBooks.map((b) => b.author),
      ...pickSome(singles, between(1, 2)),
    ])].slice(0, 4);

    /* Want list: titles they are hunting for second-hand. Only used in
       want-list mode, but every customer carries one so you can switch
       modes without regenerating anything. */
    const wanted = pickSome(books.filter((b) => !basket.some((x) => x.id === b.id)), between(1, 4));

    customers.push({
      id: crypto.randomUUID(),
      firstName: first,
      lastName: last,
      email: makeEmail(first, last, takenEmails),
      favouriteGenres,
      favouriteAuthors,
      purchases,
      wantList: wanted.map((b) => ({ type: "title", value: b.title, author: b.author, bookId: b.id })),
      consent: true,
      source: "In store",
      signedUpAt: dateWithin(30),
      lastEmailAt: null,
    });
  }

  saveCustomers(customers);
  return customers;
}

/* ---------- derived facts, used all over the app ---------- */

/* Invented customers always have both names. Real ones, who filled in a
   form with a single "First name" box, often do not - and `"".charAt(0)`
   is an empty string where `""[0]` is undefined, which is how the avatar
   ended up reading "AUNDEFINED". */
export const fullName = (c) => `${c.firstName || ""} ${c.lastName || ""}`.trim();
export const initials = (c) =>
  ((c.firstName || "?").charAt(0) + (c.lastName || "").charAt(0)).toUpperCase();

/** The books a customer has bought, newest purchase first. */
export function purchasedBooks(customer) {
  const byId = new Map(allBooks().map((b) => [b.id, b]));
  return customer.purchases
    .map((p) => ({ ...byId.get(p.bookId), purchasedOn: p.date }))
    .filter((b) => b.id);
}

/** Every author a customer has actually bought. */
export function authorsBought(customer) {
  return [...new Set(purchasedBooks(customer).map((b) => b.author))];
}
