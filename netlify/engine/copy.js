/* ===================================================================
   copy.js — every sentence a reader sees. This file is for writing in.

   HOW TO EDIT IT
   Change the words inside the quotes. Keep the quotes, keep the comma
   at the end of the line, and keep anything in {curly braces} - those
   are the blanks that get filled in per reader. A {brace} you delete
   simply stops appearing; a {brace} you misspell appears as itself, in
   the email, which looks exactly as bad as it sounds.

   You cannot break the app from this file as long as every line still
   looks like      name: "some words",

   TWO VOICES. The pilot is you writing to someone who filled in your
   questionnaire. The shop is the demo product: a bookshop writing to a
   customer who has actually bought things there. They say different
   things because they are different claims, and mixing them up is how
   an email starts lying.
   =================================================================== */

/* ---------- edits made in the app ----------
   Settings has a screen for these sentences, so they can be changed
   without opening this file. What is saved there wins over what is
   written here; "Reset to the original" puts it back. The defaults
   below stay readable either way, which is the point of keeping them
   in a file rather than only in a browser. */
const OVERRIDE_KEY = "bcrm.copy";

function overrides() {
  try { return JSON.parse(localStorage.getItem(OVERRIDE_KEY) || "{}"); }
  catch (err) { return {}; }
}

/** PILOT.reason.statedBook is addressed as "reason.statedBook". */
export function copyFor(path, fallback) {
  const saved = overrides()[path];
  return (typeof saved === "string" && saved.trim()) ? saved : fallback;
}

export function saveCopy(path, text) {
  const all = overrides();
  if (text && text.trim()) all[path] = text; else delete all[path];
  try { localStorage.setItem(OVERRIDE_KEY, JSON.stringify(all)); return true; }
  catch (err) { return false; }
}

export function resetCopy() {
  try { localStorage.removeItem(OVERRIDE_KEY); } catch (err) {}
}

/* The sentences the Settings screen offers, in the order they appear in
   an email. Each one names where it lives and what it is for. */
export const EDITABLE = [
  ["subject",              "Subject line",            "{author} {title} {name}"],
  ["preheader",            "Preview line",            "{title} {published} {sender}"],
  ["preheaderNoDate",      "Preview \u2014 when we have no date", "{title} {author}"],
  ["opening.statedAuthor", "Opening \u2014 new book",    "{author} {title}"],
  ["opening.statedBook",   "Opening \u2014 from a book they named", "{title}"],
  ["reason.statedBook",    "Card line \u2014 book they loved", "{title}"],
  ["reason.similar",       "Card line \u2014 recommendation", "{author}"],
  ["reason.similarBoth",   "Card line \u2014 two of their authors", "{author} {other}"],
  ["button",               "Button",                  "\u2014"],
  ["more",                 "Heading \u2014 more in this genre", "{genre}"],
  ["gemTag",               "Tag \u2014 the quiet third book", "\u2014"],
  ["critics",              "Heading \u2014 critics\u2019 picks", "\u2014"],
  ["closing",              "Closing line",            "\u2014"],
  ["signoff",              "Sign-off",                "{name}"],
  ["footer",               "Small print",             "\u2014"],
  ["subjectSimilar",       "Subject \u2014 recommendation email", "{author} {name}"],
  ["preheaderSimilar",     "Preview \u2014 recommendation email", "{title}"],
  ["opening.similar",      "Opening \u2014 recommendation email", "{author}"],
];

/* Fills {blanks}. A blank with no value provided is left alone rather
   than printed as "undefined", so a typo is visible but not ugly. */
export function fill(template, values) {
  return String(template).replace(/\{(\w+)\}/g, (whole, key) =>
    (values && values[key] !== undefined && values[key] !== null)
      ? String(values[key])
      : whole);
}

/* ===================================================================
   THE PILOT EMAIL — what your fourteen readers get
   Blanks: {author} {title} {name} {genre}
   =================================================================== */

const PILOT_DEFAULTS = {

  /* The only part most people read. Keep it short - phones cut off
     around 40 characters. */
  subject: "{author} has something new, {name}",

  /* The grey line an inbox shows after the subject. Wasting it by
     repeating the subject is the most common mistake in email. */
  /* The one free line in an inbox, so it carries what the subject cannot:
     which book, and when it came out. {published} is a month and year
     where we have checked one and the year alone where we have not -
     Open Library contradicts itself often enough that printing a month
     it is unsure of would put a wrong fact in the email.

     ({sender} is also available here: it is whatever Settings calls you,
     as opposed to {name}, which is the READER's first name.) */
  preheader: "{title} published in {published}.",

  /* The same slot for a book we hold no date for at all, so the sentence
     above would trail off into "published in ." */
  preheaderNoDate: "{title}, out now.",

  /* The recommendation email, for people whose authors have published
     nothing recently. Blanks here are {author} - the author THEY named -
     and {title} and {name}. */
  subjectSimilar:   "If you like {author}, {name}\u2026",
  preheaderSimilar: "{title}, and two others worth your time.",

  /* The first line inside, under "Hello {name},". One sentence that
     says why this email exists. */
  opening: {
    statedAuthor: "Check out {author}\u2019s latest release {title}",
    statedBook:   "You mentioned {title}, so this one looked like yours.",
    similar:      "You said you\u2019d read anything by {author}. There is nothing new from them "
                + "just now \u2014 but this is what readers who love them go on to love.",
    genre:        "A few things that have just come in, from the kinds of books you said you read.",
    newsletter:   "Here is what is new this month, with a couple picked out for you.",
  },

  /* The coloured line on each book card. This is the sentence being
     tested: it is the difference between a recommendation and a list. */
  reason: {
    statedBook:   "Because you loved {title}",
    statedReading:"Because you are reading {title}",
    /* Nothing for a stated author on purpose: the opening sentence
       already says it, so a card line here only said it twice. */
    similar:      "Readers who love {author} love this",
    /* When two of the authors they named point at the same book. It is a
       much stronger recommendation, so it gets to say so. */
    similarBoth:  "Readers who love {author} and {other} both love this",
    genre:        "New in {genre}, which you read a lot of",
  },

  /* The button under each book. It goes to the book on Goodreads. */
  button: "See it on Goodreads",

  /* The heading over the short list at the bottom: a few more books on
     the same shelf, by writers they have not been shown. */
  more: "More in {genre}",

  /* Heading over the books a publication or a prize named this year.
     The books themselves carry the claim, so this line only has to
     introduce them. */
  critics: "Picked by the critics this year",

  /* The tag beside the third book in that list - the quiet one nobody
     has heard of. Says why it is sitting next to two bestsellers. */
  gemTag: "less read, worth it",

  /* After the books, before your name. */
  closing: "If any of these land, I would like to know — and if none of them do, "
         + "I would like to know that more. Just hit reply.",

  /* How you sign off, under the closing line. {name} is whatever
     Settings calls the sender. */
  signoff: "Your book friend, {name}",

  /* The small grey print at the bottom. Says why they are hearing from
     you, which is both good manners and the law. */
  footer: "You are getting this because you filled in my questionnaire and ticked the box.",
};

/* Reading PILOT.reason.statedBook asks for the edited version first
   and falls back to the sentence written above. Two levels deep is as
   deep as this ever goes. */
function live(defaults, prefix) {
  const out = {};
  for (const [k, v] of Object.entries(defaults)) {
    if (v && typeof v === "object") { out[k] = live(v, prefix ? `${prefix}.${k}` : k); continue; }
    Object.defineProperty(out, k, {
      enumerable: true,
      get: () => copyFor(prefix ? `${prefix}.${k}` : k, v),
    });
  }
  return out;
}

export const PILOT = live(PILOT_DEFAULTS, "");
export const PILOT_ORIGINALS = PILOT_DEFAULTS;

/* ===================================================================
   THE SHOP EMAIL — the demo you show bookshop owners
   Blanks: {author} {title} {name} {genre} {shop}
   =================================================================== */

export const SHOP = {

  subject: {
    author:     "{author} has a new one, {name}",
    genre:      "Something new in {genre}",
    genrePlural:"{count} things new in {genre}",
    wantlist:   "We found {title}",
    newsletter: "This month at {shop}",
  },

  preheader: {
    author:     "{title} just arrived at {shop}.",
    genre:      "Picked for you because of what you have been reading.",
    wantlist:   "It is on the shelf at {shop}. We can hold it for you.",
    newsletter: "{title} and a couple of others we think are for you.",
  },

  opening: {
    author:     "You have bought {author} from us before, so we thought you would want to know this one is in.",
    genre:      "A few things that have just come in, chosen from the kinds of books you actually buy.",
    wantlist:   "Something from your want list has turned up. We can hold it behind the counter for a few days.",
    newsletter: "Here is what is new on our shelves this month, with a couple picked out for you.",
  },

  reason: {
    bought:    "Because you bought {title}",
    genre:     "New in {genre}, which you read a lot of",
    wantlist:  "This one is on your want list",
    collected: "By {author}, who you collect",
  },

  more: "More in {genre} on our shelves",
  gemTag: "our quiet favourite",
  critics: "Picked by the critics this year",

  button: "Reserve in store",

  closing: "Come in and have a look, or just reply to this email and we will put one aside.",

  footer: "You are getting this because you asked us to tell you about books.",
};

/* ===================================================================
   WHAT THE SHOP OWNER SEES on their own screen. Not sent to anybody,
   so it talks about the reader in the third person.
   =================================================================== */

export const INTERNAL = {
  bought:       "Because they bought {title}",
  statedBook:   "Because they loved {title}",
  statedReading:"Because they are reading {title}",
  statedAuthor: "They listed {author} as a favourite",
  similar:      "Readers who love {author} also love this",
  similarBoth:  "Readers who love {author} and {other} both love this",
  genre:        "New in {genre}, which they read",
  wantlist:     "On their want list",
  collected:    "By {author}, who they collect",
};
