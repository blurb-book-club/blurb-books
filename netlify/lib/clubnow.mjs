/* ===================================================================
   clubnow.mjs — what the club is reading, and whether a vote is open.

   "Pull these from the same data the website uses." The website keeps
   both in its own markup, on purpose and for a good reason:

     - the book is a div in index.html carrying data-title, data-author
       and data-month, which is what the want-to-read button stores
     - the ballot is a <ul> carrying data-month and data-closes, with
       one <button data-opt> per shortlisted book

   003_club_reads.sql explains why neither is a row in the database:
   one ballot runs at a time, the month it belongs to is already an
   attribute on the element, and nothing else needs to know. Changing
   the club's book means editing that line, which is where the
   shortlist is edited anyway.

   So this email reads the same line, by asking the live site for its
   own front page. That is one HTTP request a day, it cannot drift from
   what a reader sees when they click through, and it needs nobody to
   remember to update a second copy.

   IT IS ALLOWED TO FAIL. The section is simply absent if the page
   cannot be read or the attributes are not where they were. A
   recommendation email without "this month in the club" in it is a
   slightly shorter email; a recommendation email that did not go out
   because a scrape broke is a reader who never hears from Blurb again.
   =================================================================== */

import { rest } from "./club.mjs";
import { BLURB } from "./email.mjs";

/* Netlify keeps a warm function instance alive between invocations,
   and the daily run walks several members. One fetch for the lot. */
let cached = null;
let cachedAt = 0;
const CACHE_MS = 10 * 60 * 1000;

/* Long enough for a cold Netlify edge, short enough that a slow front
   page cannot be what makes a send time out. */
const TIMEOUT_MS = 6000;

/** The value of one attribute inside one tag of HTML. */
function attr(tag, name) {
  const m = tag.match(new RegExp(`\\b${name}\\s*=\\s*"([^"]*)"`, "i"));
  return m ? m[1].trim() : "";
}

/* The club's book: the first tag on the page that carries all three of
   data-title, data-author and data-month.

   Deliberately NOT matched on id="sularow". That id is named after
   December's book and will be renamed the month the book changes,
   which would quietly turn this section off and leave nothing behind
   to say why. The three attributes together are what the element is
   for, so they are what it is found by. */
function readClubBook(html) {
  const tags = html.match(/<[a-z][^>]*data-title="[^"]*"[^>]*>/gi) || [];
  for (const tag of tags) {
    const title = attr(tag, "data-title");
    const author = attr(tag, "data-author");
    const month = attr(tag, "data-month");
    if (title && author && /^\d{4}-\d{2}$/.test(month)) return { title, author, month };
  }
  return null;
}

/* The ballot. data-closes is the LAST day voting is open, inclusive,
   and a missing attribute means a vote that never closes -- which is
   what app.js does with it, so it is what this does with it too. */
function readBallot(html) {
  const m = html.match(/<ul[^>]*\bid="poll"[^>]*>/i);
  if (!m) return { open: false };
  const closes = attr(m[0], "data-closes");
  if (!closes) return { open: true, closes: "" };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(closes)) return { open: false, closes };

  /* Compared as a date string rather than as a Date, which keeps it out
     of the timezone argument entirely: a ballot closing on the 31st is
     open on the 31st wherever the function happens to be running. */
  const today = new Date().toISOString().slice(0, 10);
  return { open: today <= closes, closes };
}

/* The cover. The front page shows it as a base64 data URI, which is
   right for a web page -- it is the first thing a visitor sees and it
   arrives with the HTML -- and useless here: Gmail strips data: images
   outright, so an email carrying one shows a hole.

   So the cover comes from the catalogue instead, matched on the title
   and author the page just gave us. Most of the club's books are in
   there; Sula is. One that is not simply has no cover, and the row
   still reads. */
async function coverFor(title, author) {
  try {
    const rows = await rest.select(
      "catalogue",
      `?select=cover_id&title=eq.${encodeURIComponent(title)}`
      + `&author=eq.${encodeURIComponent(author)}&limit=1`);
    return (rows && rows[0] && rows[0].cover_id) || null;
  } catch {
    return null;
  }
}

/**
 * { title, author, month, coverId, voteOpen } — or null.
 *
 * Never throws. A caller that gets null leaves the section out.
 */
export async function clubNow() {
  if (cached && Date.now() - cachedAt < CACHE_MS) return cached;

  try {
    const stop = AbortSignal.timeout ? AbortSignal.timeout(TIMEOUT_MS) : undefined;
    const res = await fetch(`${BLURB.siteUrl}/`, {
      signal: stop,
      headers: { accept: "text/html" },
    });
    if (!res.ok) return null;
    const html = await res.text();

    const book = readClubBook(html);
    if (!book) return null;

    const ballot = readBallot(html);
    const coverId = await coverFor(book.title, book.author);

    cached = { ...book, coverId, voteOpen: Boolean(ballot.open), votingUntil: ballot.closes || "" };
    cachedAt = Date.now();
    return cached;
  } catch {
    return null;
  }
}

/** For the preview and the tests: parse a page we already hold. */
export function readClubFromHtml(html) {
  const book = readClubBook(html);
  if (!book) return null;
  const ballot = readBallot(html);
  return { ...book, coverId: null, voteOpen: Boolean(ballot.open), votingUntil: ballot.closes || "" };
}
