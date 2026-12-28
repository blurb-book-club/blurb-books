/* ===================================================================
   reccopy.mjs — every sentence in the recommendation email.

   THIS FILE IS FOR WRITING IN. Change the words inside the quotes.
   Keep the quotes, keep the comma at the end of the line, and keep
   anything in {curly braces} — those are the blanks filled in per
   reader. A {brace} you delete simply stops appearing. A {brace} you
   MISSPELL appears as itself, in the email, which looks exactly as bad
   as it sounds.

   You cannot break anything from this file as long as every line still
   looks like        name: "some words",

   WHY THIS EMAIL HAS A COPY FILE AND THE OTHERS DO NOT.
   Every other Blurb email is one row in public.email_templates, typed
   into the console, the same words for everybody. This one cannot be:
   its subject line, its opening sentence and the line under each book
   all depend on WHY that reader is getting it. "Robin Hobb has
   something new" cannot be typed into a box, because for the next
   reader it is Dan Brown, and for the one after that there is no new
   book at all and the sentence has to be a different sentence.

   So the words live here, where they can still be edited by hand, and
   the code picks which of them is true for each reader.

   THE ONE RULE THAT MATTERS. Every sentence here is a CLAIM about the
   reader. "You told us you'd read anything by Robin Hobb" is only
   allowed to appear for somebody who actually put Robin Hobb on their
   reader card. The code is careful about which sentence it reaches
   for; if you rewrite a sentence into a different claim, that care is
   gone and the email starts lying. Rewrite the wording freely. Keep
   the claim.
   =================================================================== */

/* ---------- the postal address ----------

   Left as a placeholder on purpose, for you to fill in.

   Blurb is free and sells nothing, so the postal-address rules written
   for marketing email do not reach it yet — which is why the footer
   has said "Malta" and nothing more. This becomes a real street
   address the day Blurb promotes or sells anything, and you asked for
   the line to exist now so it is one edit rather than a hunt.

   Put the address on one line, commas and all:
     "22 Rohan Flats, St George's Park, St Julian's, Malta"

   While it still says ADDRESS_LINE the email prints Blurb's origin
   ("Malta") instead, so nothing ships the word ADDRESS_LINE to a
   reader. */
export const ADDRESS_LINE = "ADDRESS_LINE";

/* Fills {blanks}. A blank with no value is left alone rather than
   printed as "undefined", so a typo is visible in a preview but never
   ugly in an inbox. */
export function fill(template, values) {
  return String(template).replace(/\{(\w+)\}/g, (whole, key) =>
    (values && values[key] !== undefined && values[key] !== null && values[key] !== "")
      ? String(values[key])
      : whole);
}

export const REC = {

  /* ================= the greeting ================= */

  /* First name only, never the full name — "Hi Stefan Steinbacker,"
     reads as a database talking. {first} is the first word of whatever
     they typed as their name on Blurb. */
  greeting:     "Hi {first},",

  /* Somebody who joined without giving a name. Not "Hi ," and not
     "Hello," on a line of its own, which is what it used to be. */
  greetingNone: "Hi there,",

  /* ================= subject and preview line ================= */

  /* THE SUBJECT is the only part most people ever read. Keep it under
     about 40 characters of real information — phones cut off there.

     Two of them, because there are two true stories this email can
     tell. Which one is used depends on the strongest signal behind the
     first book:

       newBook  an author they NAMED has published something recently
       similar  everything else: no new book from their authors, so the
                email is "what readers of your authors go on to love" */
  subject: {
    /* These two used to differ. The first read "{author} has something
       new, {first}", which claimed news -- and a reader who wrote that
       author onto their own card is usually the last person who needs
       to be told. Naming an author is what following an author looks
       like. So both now say the same thing.

       They are kept as separate keys rather than merged into one
       because they answer different questions, and the day one of them
       should change it should be changeable on its own. */
    newBook: "If you like {author}, {first}…",
    similar: "If you like {author}, {first}…",

    /* The same two for somebody who joined without giving a name.
       Without these, fill() would leave the literal "{first}" sitting
       in the subject line, which is the most visible place in the whole
       email for it to be. */
    newBookNoName: "If you like {author}…",
    similarNoName: "If you like {author}…",

    /* A reader who ticked genres and named no author. There is no
       "if you like X" to write, because they never told us an X, and
       borrowing one from the books we picked would be putting words
       in their mouth. So the subject says the true thing instead:
       which shelf these came off. */
    genre:       "New in {genre}, {first}",
    genreNoName: "New in {genre}",
  },

  /* THE PREVIEW LINE is the grey text an inbox shows after the
     subject. It is free space and the most wasted line in email:
     repeating the subject in it is the commonest mistake there is.

     So it says what the subject does not — which book, and that there
     is more than one. {count} is how many books are in the email
     besides the first. */
  preheader: {
    newBook: "{title}, and {count} others worth your time.",
    similar: "{title}, and {count} others worth your time.",

    /* When there is only one other book, "and 1 others" is not a
       sentence. */
    one:     "{title}, and one more worth your time.",

    /* And when the email carries a single book. Rare, but it happens:
       a reader whose card is all poetry in a thin month. */
    only:    "{title}. One book, picked for you.",
  },

  /* ================= the opening line ================= */

  /* ONE sentence under the greeting, and only one. It says why this
     email exists, and it is tied to the strongest signal behind the
     first book — the same signal that chose the subject line.

     The paragraph that used to be here ("there are few greater
     feelings than having a list of books lined up to read") is gone
     on purpose: it was about reading in general, and this email is
     about three specific books.

     Whatever this sentence says, the first book's own reason line is
     dropped, so the email never says the same thing twice in six
     lines. If you rewrite an opening to stop mentioning the book or
     the author, say so — the card line underneath is what would have
     to come back. */
  opening: {
    /* They named this author, and the author has published.

       Both author openings say the same sentence now. They used to
       differ -- this one led on the release ("The new {author} is
       out"), the other on what that author's readers go on to love --
       and the difference was never the reader's: it was ours, about
       which signal the engine had found.

       They stay separate keys rather than one, because they are still
       two different claims and the day one should change it should be
       changeable on its own.

       NOTE. This sentence no longer says the new book is out, so the
       first card's reason line has to. See ECHOES in recommend.mjs --
       both author kinds were taken out of it when this changed, which
       is what lets "{author}'s newest" appear on the card instead. */
    statedAuthorNew:  "Since you love {author}, we think you’ll enjoy these "
                    + "recommendations:",

    /* They named this author and there is nothing new from them, so
       the books come from what that author's readers go on to love.
       The claim is the same either way and it is the honest one: they
       put this author on their own card, so "since you love {author}"
       is their words, not a guess. */
    statedAuthorNone: "Since you love {author}, we think you’ll enjoy these "
                    + "recommendations:",

    /* A book they named at sign-up, or one they gave five stars on
       their shelf. {title} is THEIR book, never the one being
       recommended. */
    lovedBook:        "You loved {title}, you might enjoy these",

    /* Nothing author-shaped to go on, just the genres they ticked.
       So the sentence claims nothing about an author, because there is
       no author to claim anything about. It is the one opening that
       names neither a book nor a writer, which is correct: the only
       thing this reader has told us is which shelves they stand at. */
    genre:            "Here are some book recommendations that are right up your alley",

    /* A reader card that produced nothing at all, so the email is the
       club's own favourites. It does not pretend to be personalised,
       because it is not, and a reason that overclaims is worse than
       one that is honest about being a starting point. */
    club:             "Nothing new has landed on your shelves this week, so here is "
                    + "what the rest of the club has been loving.",
  },

  /* ================= the line under each book ================= */

  /* The coloured line on each card. This is the whole difference
     between a recommendation and a list, and it is the sentence worth
     arguing about.

     EACH ONE IS A LIST, and the code walks down it: the first card of
     a given kind gets the first sentence, the second card of the same
     kind gets the second. That is what stops three cards in a row
     reading "Readers who love Robin Hobb love this", which is how the
     email used to look when two of the three books came from the same
     signal.

     Write as many variants as you like. One is allowed — then every
     card of that kind says the same thing, which is where this
     started. */
  reason: {
    /* An author on their reader card has published something. The old
       wording ("Readers who love X love this") was wrong for this
       case anyway: it is not about other readers, it is their author. */
    statedAuthor: [
      "{author}’s newest",
      "New from {author}, who you named",
      "Because you put {author} on your reader card",
    ],

    /* What readers of an author they named go on to love. The double
       "love" in "Readers who love X love this" is gone — it read like
       a typo because it was one. */
    similar: [
      "A favourite with {author} readers",
      "Readers who love {author} go on to love this",
      "Much loved by people who love {author}",
    ],

    /* Two of their authors point at the same book. A much stronger
       recommendation, so it gets to say so. */
    similarBoth: [
      "Loved by readers of both {author} and {other}",
      "{author} readers and {other} readers agree on this one",
    ],

    /* From a book they named, or one they rated highly themselves. */
    statedBook: [
      "Because you loved {title}",
      "For anyone who loved {title}",
    ],

    /* The genres they ticked on the card.

       Not "which you read a lot of". They ticked a box on a form; they
       never said how much of it they read, and a line that tells a
       reader what their own habits are is a guess wearing the clothes
       of a fact. The shelf is the true part, so the shelf is all it
       says. */
    genre: [
      "New in {genre}",
      "Just in on the {genre} shelf",
      "One of the better new things in {genre}",
    ],

    /* The fill-in, when the engine found fewer than three. Honest
       about what it is. */
    club: [
      "Loved by other Blurb readers",
      "Rated highly by the club",
    ],
  },

  /* The button under every card. It goes to the book on Goodreads:
     ratings, reviews and a blurb, which is what somebody deciding
     whether to read something actually wants. */
  button: "See it on Goodreads",

  /* ================= the bottom half ================= */

  /* Heading over the short list: a few more books on the same shelf,
     by writers this email has not already named. One line each — the
     cards above have the covers and the blurbs, and repeating all that
     would bury them. */
  more: "More in {genre}",

  /* The tag on the third book in that list: the quiet one nobody has
     heard of. Says why it is sitting next to two well-read books. */
  gemTag: "less read, worth it",

  /* Heading over books a publication or a prize named this year. The
     books carry the claim themselves, so this line only introduces
     them. */
  critics: "Picked by the critics this year",

  /* Heading over what the club is reading right now. Pulled off the
     website's own front page, so it cannot disagree with what a reader
     sees when they click through. */
  clubNow: "This month in the club",

  /* Under the club book, when a ballot is open. */
  clubVote: "The vote for next month’s book is open.",
  clubVoteButton: "Cast your vote",

  /* ================= closing ================= */

  closing: "If any of these land, we’d like to know, and if none do, we’d like "
         + "to know that more. Just hit reply.",

  signoff: "Happy reading,\nBlurb",

  /* The small grey print. Says why they are hearing from us, which is
     both good manners and the law. The live wording is in
     FOOTER_REASON.recommend in email.mjs, which every Blurb email
     shares; this is here so the sentence can be read in one place
     alongside the rest of the email's words. */
  footerNote: "(the consent sentence lives in FOOTER_REASON.recommend, email.mjs)",
};

/* ---------- picking a variant ----------

   Walks down one of the lists above. `nth` is how many cards of this
   same kind have already been drawn, so card one gets variant one and
   card two gets variant two. Past the end of the list it wraps, which
   with a one-item list means every card says the same thing — which is
   the honest consequence of writing one variant.

   Unknown kind returns "" rather than throwing: a book with no reason
   line is a slightly poorer card, and a crashed send is no email at
   all. */
export function reasonLine(kind, nth, values) {
  const list = REC.reason[kind];
  if (!Array.isArray(list) || !list.length) return "";
  return fill(list[nth % list.length], values);
}
