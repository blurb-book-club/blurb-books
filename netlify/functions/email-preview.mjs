/* ===================================================================
   email-preview.mjs — render the Blurb email, and nothing else.

   No sign-in, no keys, no database. It takes words in and gives the
   email's HTML back. There is nothing here to protect, because it
   touches nothing: no member, no address, no send.

   It exists so the email can be looked at and argued over before any
   of the sending machinery is set up — which is a different job from
   sending, and should not have to wait for it.

   Crucially it calls the SAME buildEmail() the real send calls. A
   preview built by a second copy of the template is a preview of
   something that will never be sent.

   POST only, and it answers with JSON rather than text/html on
   purpose. If it answered with a page, somebody could craft a link
   that renders their own words on blurb-books.com and looks official.
   JSON into a sandboxed frame cannot be used that way.
   =================================================================== */

import { json, readJson } from "../lib/club.mjs";
import { buildEmail, FOOTER_REASON, BLURB } from "../lib/email.mjs";
import { buildRecEmail } from "../lib/recemail.mjs";
import { REC, reasonLine } from "../lib/reccopy.mjs";

/* The placeholder the real send replaces with each person's own signed
   link. Here it becomes something clickable so the footer looks right. */
const UNSUB = "{{UNSUB_URL}}";

/* Three real books, for previewing the one email whose contents are not
   written by hand. The recommendation email's body is a wrapper: the
   person writes what goes above and below, and the engine fills the
   middle differently for every member. Nobody can write that wrapper
   well without seeing a book sitting in it.

   Real titles with real jacket ids on purpose. A preview full of
   "Book One / Author One" tells you the layout works and nothing about
   whether the email reads properly, which is the only question worth
   asking at this stage. The reasons are the engine's own sentences,
   copied from a real run against the club's own members. */
const SAMPLE_BOOKS = [
  { title: "The Black Prism", author: "Brent Weeks", coverId: 6459308,
    reason: "Readers who love Brandon Sanderson and Robin Hobb both love this" },
  { title: "A Wizard of Earthsea", author: "Ursula K. Le Guin", coverId: 13617691,
    reason: "Readers who love Tolkien also love this" },
  { title: "The Secret of Secrets", author: "Dan Brown", coverId: 15200463,
    reason: "New in Crime & thriller, which they read" },
];

/* ---------- the recommendation email ----------

   It does not go through buildEmail() any more. Its words are
   netlify/lib/reccopy.mjs and its layout is netlify/lib/recemail.mjs,
   so there is nothing in the console's four boxes for this preview to
   render -- which is precisely why the console now shows this one as a
   locked panel rather than an editor.

   What the preview is FOR, then, is reading the words: the subject, the
   opening line, the three card lines, the headings and the closing, in
   the layout they appear in. So it builds the real email from a made-up
   reader, through the real builder.

   The books are real rows with real jacket ids, chosen for being
   awkward: a sixty-character title, a book with no Goodreads rating
   (which is most of this year's releases and therefore most of what
   this email is about) and a book with no cover at all. A preview full
   of "Book One / Author One" tells you the layout works and nothing
   about whether the email reads properly. */
const SAMPLE_PACK = {
  cards: [
    { id: "OL554687W", title: "Magician", author: "Raymond E. Feist", year: 2023,
      genre: "Fantasy", coverId: 1005965, coverIdEn: 14107805, goodreadsId: "13812",
      hook: "At Crydee, a frontier outpost in the tranquil Kingdom of the Isles, an "
          + "orphan boy named Pug is apprenticed\u2026",
      rating: { value: 4.17, votes: 64948 },
      reason: reasonLine("statedAuthor", 0, { author: "Raymond E. Feist" }),
      reasonKind: "statedAuthor",
      /* The opening sentence names this book, so its card line is
         dropped. The preview has to show that, or the one thing most
         worth checking about the wording is invisible. */
      echoesOpening: true },
    { id: "OL15358691W", title: "Jonathan Strange & Mr Norrell: A Novel of Two Magicians",
      author: "Susanna Clarke", year: 2004, genre: "Fantasy",
      coverId: 12648787, coverIdEn: null, goodreadsId: "14201",
      hook: "Mr. Norrell has a secret.",
      rating: { value: 3.89, votes: 312044 },
      reason: reasonLine("similar", 0, { author: "Robin Hobb" }), reasonKind: "similar" },
    { id: "OL-none", title: "The Incandescent", author: "Emily Tesh", year: 2026,
      genre: "Fantasy", coverId: null, coverIdEn: null, goodreadsId: "",
      hook: "Doctor Walden is the first woman to hold the post of Director of Magic "
          + "at Chetwood School\u2026",
      rating: null,
      reason: reasonLine("genre", 0, { genre: "Fantasy" }), reasonKind: "genre" },
  ],
  lead: { kind: "statedAuthorNew", author: "Raymond E. Feist", title: "Magician" },
  genre: "Fantasy",
  alsoRead: [
    { id: "a1", title: "The Spear Cuts Through Water", author: "Simon Jimenez",
      coverId: 12737290, coverIdEn: null, goodreadsId: "",
      rating: { value: 4.21, votes: 18442 }, tag: "", kind: "popular" },
    { id: "a2", title: "The Saint of Bright Doors", author: "Vajra Chandrasekera",
      coverId: 14319117, coverIdEn: null, goodreadsId: "",
      rating: { value: 3.86, votes: 9120 }, tag: "", kind: "popular" },
    { id: "a3", title: "Some Desperate Glory", author: "Emily Tesh",
      coverId: 13258161, coverIdEn: null, goodreadsId: "",
      rating: null, tag: REC.gemTag, kind: "gem" },
  ],
  critics: [
    { id: "c1", title: "Orbital", author: "Samantha Harvey", coverId: 14598351,
      coverIdEn: null, goodreadsId: "", rating: null,
      tag: "Booker Prize", kind: "acclaim" },
  ],
  filledWithClubFavourites: 0,
};

/* The club's book, as it is on the front page today. Hard-coded HERE
   and nowhere else: the live send reads it off the website, which needs
   a network call, and a preview that fails because a fetch timed out is
   a preview nobody trusts. */
const SAMPLE_CLUB = {
  title: "Sula", author: "Toni Morrison", coverId: 8384008, coverIdEn: null,
  voteOpen: true,
};

export default async (request) => {
  if (request.method !== "POST") return json({ error: "POST only" }, 405);

  const input = await readJson(request);
  const audience = String(input.audience || "members");

  /* The recommendation email is built, not composed. Nothing from the
     request is used, which is also why this branch is safe: there is no
     way to get your own words onto a blurb-books.com URL through it. */
  if (audience === "recommend" || String(input.key || "") === "recommend") {
    const built = buildRecEmail(SAMPLE_PACK, {
      firstName: "Stefan",
      unsubUrl: "https://blurb-books.com/unsubscribe",
      club: SAMPLE_CLUB,
    });
    return json({
      html: built.html,
      subject: built.subject,
      preheader: built.preheader,
      built: true,
      sender: { name: BLURB.senderName, email: BLURB.senderEmail },
    });
  }

  const html = buildEmail({
    subject:   String(input.subject || "").trim(),
    preheader: String(input.preheader || "").trim(),
    greeting:  String(input.greeting || "").trim() || "Hello,",
    body:      String(input.body || "").split(UNSUB).join(""),
    footerReason: FOOTER_REASON[audience] || FOOTER_REASON.custom,
    unsubUrl: "https://blurb-books.com/unsubscribe",
    /* Only the recommendation email has a books block to fill. Every
       other email that happens to contain {{books}} renders it as
       nothing, which is what it will do when sent. */
    books: audience === "recommend" ? SAMPLE_BOOKS : null,
  });

  return json({ html, sender: { name: BLURB.senderName, email: BLURB.senderEmail } });
};
