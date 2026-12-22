/* ===================================================================
   preview_rec_email.mjs — the recommendation email, on your laptop,
   with the wifi off.

   HOW TO RUN IT (there is no node on this machine, so jsc does it):

     cd ~/Desktop/blurb-site
     /System/Library/Frameworks/JavaScriptCore.framework/Versions/A/\
Helpers/jsc -m tools/preview_rec_email.mjs > /tmp/rec-preview.html
     open /tmp/rec-preview.html

   It prints ONE html file holding the same email twice, at 600px and
   at 375px, side by side with a ruler between them, because the two
   questions you actually have about an email are "does it look right"
   and "does it survive a phone".

   WHY IT DOES NOT TOUCH THE DATABASE. A preview that needs a secret
   key is a preview nobody runs. The reader below is made up, but the
   BOOKS are real rows out of the catalogue, pasted in, including the
   awkward ones on purpose:

     - a sixty-character title, because the card has to hold one
     - a book with no Goodreads rating, which is most of this year's
       releases and therefore most of what this email is about
     - a book with no cover at all
     - a description whose first sentence is short ("Mr. Norrell has a
       secret.") and one whose first sentence is far too long

   What it CANNOT show you is whether the engine picks good books for a
   real member. That is what the console's dry run is for. This shows
   you the drawing.
   =================================================================== */

import { buildRecEmail } from "../netlify/lib/recemail.mjs";
import { REC, reasonLine } from "../netlify/lib/reccopy.mjs";

/* ---------- a made-up reader, real books ---------- */

const CARDS = [
  {
    id: "OL554687W",
    title: "Magician",
    author: "Raymond E. Feist",
    year: 2023,
    genre: "Fantasy",
    coverId: 1005965,
    coverIdEn: 14107805,          // what english_covers.py finds instead
    goodreadsId: "13812",
    hook: "At Crydee, a frontier outpost in the tranquil Kingdom of the Isles, an orphan boy named Pug is apprenticed…",
    rating: { value: 4.17, votes: 64948 },
    reason: reasonLine("statedAuthor", 0, { author: "Raymond E. Feist" }),
    reasonKind: "statedAuthor",
    /* The opening line names this book, so its card line is dropped. */
    echoesOpening: true,
  },
  {
    id: "OL15358691W",
    title: "Jonathan Strange & Mr Norrell: A Novel of Two Magicians",
    author: "Susanna Clarke",
    year: 2004,
    genre: "Fantasy",
    coverId: 12648787,
    coverIdEn: null,
    goodreadsId: "14201",
    hook: "Mr. Norrell has a secret.",
    rating: { value: 3.89, votes: 312044 },
    reason: reasonLine("similar", 0, { author: "Robin Hobb" }),
    reasonKind: "similar",
  },
  {
    id: "OL00000W",
    title: "The Incandescent",
    author: "Emily Tesh",
    year: 2026,
    genre: "Fantasy",
    coverId: null,                 // no jacket anywhere: no <img>, no hole
    coverIdEn: null,
    goodreadsId: "",               // falls back to a Goodreads search
    hook: "Doctor Walden is the first woman to hold the post of Director of Magic at Chetwood School, and she has rather…",
    rating: null,                  // this year's releases mostly have none
    reason: reasonLine("genre", 0, { genre: "Fantasy" }),
    reasonKind: "genre",
  },
];

const PACK = {
  cards: CARDS,
  lead: { kind: "statedAuthorNew", author: "Raymond E. Feist", title: "Magician" },
  genre: "Fantasy",
  alsoRead: [
    { id: "a1", title: "The Spear Cuts Through Water", author: "Simon Jimenez",
      coverId: 12737290, goodreadsId: "", rating: { value: 4.21, votes: 18442 },
      tag: "", kind: "popular" },
    { id: "a2", title: "The Saint of Bright Doors", author: "Vajra Chandrasekera",
      coverId: 14319117, goodreadsId: "", rating: { value: 3.86, votes: 9120 },
      tag: "", kind: "popular" },
    { id: "a3", title: "Some Desperate Glory", author: "Emily Tesh",
      coverId: 13258161, goodreadsId: "", rating: null,
      tag: REC.gemTag, kind: "gem" },
  ],
  critics: [
    { id: "c1", title: "Orbital", author: "Samantha Harvey",
      coverId: 14598351, goodreadsId: "", rating: null,
      tag: "Booker Prize", kind: "acclaim" },
  ],
  filledWithClubFavourites: 0,
};

const CLUB = {
  title: "Sula",
  author: "Toni Morrison",
  coverId: 8384008,
  coverIdEn: null,
  voteOpen: true,
};

/* ---------- build it ---------- */

const built = buildRecEmail(PACK, {
  firstName: "Stefan",
  unsubUrl: "https://blurb-books.com/.netlify/functions/unsub?e=preview&t=preview",
  club: CLUB,
});

/* A second one, as somebody with no name and nothing but the club's
   favourites, because that is the other shape this email takes and it
   is the one nobody looks at. */
const BARE = buildRecEmail({
  cards: CARDS.slice(1).map((c, i) => ({
    ...c, reasonKind: "club", echoesOpening: false,
    reason: reasonLine("club", i, {}),
  })),
  lead: { kind: "club", author: "Robin Hobb", title: "" },
  genre: "Fantasy",
  alsoRead: [],
  critics: [],
  filledWithClubFavourites: 2,
}, { firstName: "", unsubUrl: "https://blurb-books.com/unsub", club: null });

/* ---------- the page you open ----------
   Two iframes rather than two copies of the markup inline: an email is
   a whole document with its own <body> background, and dropping two of
   those into one page would have them fight over it. srcdoc keeps each
   one in its own document, which is also how a mail client renders it. */
const frame = (html, width, label) => `
  <figure style="margin:0;">
    <figcaption style="font:600 13px/1.4 ui-sans-serif,system-ui,sans-serif;
            color:#555;padding:0 0 8px 2px;">${label}</figcaption>
    <iframe srcdoc="${html.replace(/&/g, "&amp;").replace(/"/g, "&quot;")}"
            width="${width}" height="1500" style="border:1px solid #ccc;
            border-radius:8px;background:#fff;"></iframe>
  </figure>`;

print(`<!doctype html>
<meta charset="utf-8">
<title>Blurb recommendation email — preview</title>
<body style="margin:0;padding:24px;background:#eceff7;
             font:14px/1.5 ui-sans-serif,system-ui,sans-serif;">
<h1 style="font-size:18px;margin:0 0 4px;">Books handpicked for you — preview</h1>
<p style="margin:0 0 6px;color:#555;">
  Subject: <strong>${built.subject}</strong><br>
  Preview line: <strong>${built.preheader}</strong>
</p>
<p style="margin:0 0 20px;color:#555;">
  Nothing here came from the database. The reader is made up; the books are real
  rows, chosen for being awkward.
</p>
<div style="display:flex;gap:28px;align-items:flex-start;flex-wrap:wrap;">
  ${frame(built.html, 640, "Desktop — 640px")}
  ${frame(built.html, 375, "Phone — 375px")}
</div>

<h2 style="font-size:16px;margin:34px 0 4px;">The other shape: no name, no matches, club favourites only</h2>
<p style="margin:0 0 6px;color:#555;">
  Subject: <strong>${BARE.subject}</strong><br>
  Preview line: <strong>${BARE.preheader}</strong>
</p>
<div style="display:flex;gap:28px;align-items:flex-start;flex-wrap:wrap;">
  ${frame(BARE.html, 640, "Desktop — 640px")}
  ${frame(BARE.html, 375, "Phone — 375px")}
</div>
</body>`);
