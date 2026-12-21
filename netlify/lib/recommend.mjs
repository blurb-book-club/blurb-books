/* ===================================================================
   recommend.mjs — who is due a recommendation email, and what goes in it.

   Split out from the function that sends it for one reason: the console
   needs to answer "who would get this, and what would they get?"
   without sending anything. Both read this file, so the dry run and the
   real thing can never drift into two different audiences.

   Nothing in here sends, claims, or writes. It reads.
   =================================================================== */

import { rest, authUsers, blocklist, UNREACHABLE } from "./club.mjs";
import { loadCatalogue } from "./catalogue.mjs";
import { toCustomer, cardComplete } from "../engine/member.mjs";
import { matchesFor } from "../engine/matching.js";

/* "A day after they sign up", with four hours of slack. The run is
   daily and not to the minute, so a strict 24 would mean somebody who
   joined at 09:05 waits until the run after next -- nearly two days. */
export const DUE_AFTER_HOURS = 20;

/* How far back the run will look. This is the second guard, after
   shelves.recommended_at, and it is what stops a member who scores no
   matches from being reconsidered every morning forever.
   006_the_catalogue.sql's backfill refers to this number: nulling
   somebody's recommended_at puts them back in the audience only if they
   joined inside this window. Anyone older gets theirs by hand, from the
   console. */
export const RECENT_DAYS = 30;

/* A ceiling per run. With a club this size the real number is one or
   two, and a run that suddenly has four hundred people in it is a sign
   of something wrong -- most likely recommended_at having been cleared
   by accident. Better to send 25 and leave the rest for tomorrow than
   to find out by having sent four hundred. */
export const MAX_PER_RUN = 25;

/* The engine's own cap is five, and the email is laid out for five.
   Stated here so the two cannot disagree silently. */
export const MAX_BOOKS = 5;

const hoursAgo = (h) => new Date(Date.now() - h * 3600_000).toISOString();

/**
 * Everybody the run will consider, each with a verdict.
 *
 * Every member who is due is returned, including the ones that will be
 * skipped, each with `ok` and `why`. The console shows the lot: "three
 * due, one sending, two without a reader card" is a useful thing to be
 * able to see, and a filtered list that quietly returns one row is not.
 */
/**
 * @param {object}  [opts]
 * @param {boolean} [opts.needBlocklist] true for a real send, false for a preview.
 *
 * The real sender cannot proceed without the unsubscribe list: emailing
 * somebody who has asked you to stop is the one mistake here that cannot
 * be taken back, and an unreadable list means we do not know. So it
 * refuses, and every member comes back unsendable.
 *
 * The dry run is the opposite case. It sends nothing, and it exists to
 * be useful BEFORE the sending machinery is wired up -- which is exactly
 * when BREVO_API_KEY is most likely to be missing. Blanking out
 * everybody's picks at that moment makes the one tool that could have
 * shown you the engine working show you nothing instead.
 *
 * So the check is skipped there, and each member is marked
 * blocklistUnknown so the console can say plainly that this one
 * condition has not been tested rather than implying it passed.
 */
export async function audience({ needBlocklist = true } = {}) {
  const due = await rest.select(
    "shelves",
    "?select=user_id,name,username,genres,fav_authors,rec_book,items,joined"
    + `&recommended_at=is.null`
    + `&joined=lte.${encodeURIComponent(hoursAgo(DUE_AFTER_HOURS))}`
    + `&joined=gte.${encodeURIComponent(hoursAgo(RECENT_DAYS * 24))}`
    + `&order=joined.asc&limit=${MAX_PER_RUN}`,
  );
  if (!due || !due.length) return { members: [], blockComplete: true };

  /* One read each for the three things every member is checked against,
     rather than three reads per member. */
  const [users, prefs, block] = await Promise.all([
    authUsers(),
    rest.select("member_prefs", "?select=user_id,email_ok&email_ok=is.true"),
    blocklist(),
  ]);

  const addressOf = new Map(users.map((u) => [u.id, (u.email || "").trim()]));
  const optedIn = new Set((prefs || []).map((p) => p.user_id));

  const members = due.map((shelf) => {
    const address = addressOf.get(shelf.user_id) || "";
    const verdict = (why) => ({ shelf, address, ok: false, why });

    /* The order of these is the order of certainty, not the order of
       importance: a missing address is a fact, a missing tick is a
       choice, and saying "they have not ticked the box" about somebody
       whose account cannot even be read would be a lie. */
    if (!address) return verdict("no address on the account yet");
    if (UNREACHABLE.test(address)) return verdict("a test address");
    if (!block.complete && needBlocklist) {
      return verdict("the unsubscribe list could not be read");
    }
    if (block.complete && block.set.has(address.toLowerCase())) {
      return verdict("has unsubscribed");
    }

    /* The two conditions you asked for, and they are not the same
       condition. A filled-in reader card says what they like; it does
       not say they want email. member_prefs.email_ok is the only thing
       that says that, and it is the one that has to be true. */
    if (!optedIn.has(shelf.user_id)) return verdict("did not tick the box for recommendations");
    if (!cardComplete(shelf)) return verdict("reader card has no authors or no genres");

    return {
      shelf, address, ok: true, why: "",
      /* True only in a preview that skipped the check. The sender never
         produces this, because it never gets past the branch above. */
      blocklistUnknown: !block.complete,
    };
  });

  return { members, blockComplete: block.complete };
}

/* The one sentence the engine does not write for a Blurb reader.

   matching.js leaves reasonForReader empty for a statedAuthor match on
   purpose -- in the bookshop's email the opening line already says "you
   said you would read anything by them", so a card line four rows down
   said it twice. Blurb's opening line is whatever you wrote in the
   console, which may say nothing of the kind, so the sentence has to
   exist here or that book arrives with no reason at all. And it is the
   one match type most worth explaining: it is the strongest signal
   there is. */
const STATED_AUTHOR = (author) =>
  `You put ${author} on your reader card, and this is their newest`;

/**
 * The books for one member, in the shape netlify/lib/email.mjs renders.
 *
 * Returns at most MAX_BOOKS, possibly none. None is not an error: a
 * reader whose card is all poetry in a month with no new poetry gets no
 * email, and that is the right outcome.
 */
export async function picksFor(shelf, address) {
  await loadCatalogue();

  const customer = toCustomer(shelf, address);
  const matches = matchesFor(customer) || [];

  return matches.slice(0, MAX_BOOKS).map((m) => ({
    id:      m.book.id,
    title:   m.book.title,
    author:  m.book.author,
    coverId: m.book.coverId,
    reason:  m.reasonForReader
             || (m.type === "statedAuthor" ? STATED_AUTHOR(m.book.author) : ""),
    /* Not rendered. Carried so the console's dry run can show which
       signal produced each book, which is the thing worth looking at
       when a recommendation reads oddly. */
    type:    m.type,
  }));
}
