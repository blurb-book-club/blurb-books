/* ===================================================================
   admin-recommend.mjs — the dry run.

   Answers one question for the console: if the recommendation email ran
   right now, who would get it and what would be in it?

   It exists because the real sender cannot be tried out. Netlify fires
   a scheduled function against the published production deploy only, so
   there is no way to press it on a deploy preview, and the first
   evidence it works would otherwise be a real email arriving at a real
   member's address with five books chosen by code nobody had watched
   run.

   It shares netlify/lib/recommend.mjs with the sender, which is the
   point: the audience shown here and the audience mailed tomorrow are
   produced by the same function, so they cannot drift into two
   different answers.

   IT SENDS NOTHING AND WRITES NOTHING. There is no claim, no UPDATE to
   recommended_at, no row in sends, no call to Brevo. Running it twice
   changes nothing, and running it changes nothing either.
   =================================================================== */

import { requireAdmin, rest, json } from "../lib/club.mjs";
import { subjectFor } from "../lib/recemail.mjs";
import {
  audience, packageFor, DUE_AFTER_HOURS, RECENT_DAYS, MAX_PER_RUN, MAX_CARDS,
} from "../lib/recommend.mjs";

export default async (request) => {
  const gate = await requireAdmin(request);
  if (gate.error) return gate.error;

  /* There is no template row to check any more. The words live in
     netlify/lib/reccopy.mjs and ship with the deploy, so "nobody has
     written it yet" has stopped being a state this email can be in --
     which is one fewer way for the daily run to go quiet. What the
     console shows instead is the SUBJECT LINE each person would get,
     because that is now different per reader and is the one part of
     this email a dry run could not previously show at all. */

  /* needBlocklist:false — this is a preview, so a missing BREVO_API_KEY
     must not blank out everybody's books. The console says separately
     that the unsubscribe check did not run; see audience(). */
  const { members, blockComplete } = await audience({ needBlocklist: false });

  /* Scored one at a time rather than in parallel. The catalogue is
     loaded once into the engine's module state by the first call and
     reused by the rest, and firing five of them at once would mean five
     simultaneous 1.1 MB reads of a table that is about to be identical
     in all five. */
  const people = [];
  for (const m of members) {
    const row = {
      name: m.shelf.name || "",
      username: m.shelf.username || "",
      joined: m.shelf.joined,
      /* The address is shown for the same reason admin-audience.mjs
         shows addresses: whoever is reading this is an admin of the
         club who is about to email them. */
      address: m.address,
      wouldSend: m.ok,
      why: m.why,
      blocklistUnknown: Boolean(m.blocklistUnknown),
      genres: Array.isArray(m.shelf.genres) ? m.shelf.genres : [],
      authors: Array.isArray(m.shelf.fav_authors) ? m.shelf.fav_authors : [],
      books: [],
      subject: "",
      clubFavourites: 0,
      alsoRead: 0,
      critics: 0,
    };

    if (m.ok) {
      try {
        const pack = await packageFor(m.shelf, m.address);
        row.books = pack.cards;
        row.subject = subjectFor(pack.lead,
          String(m.shelf.name || "").trim().split(/\s+/)[0] || "");
        row.clubFavourites = pack.filledWithClubFavourites || 0;
        row.alsoRead = (pack.alsoRead || []).length;
        row.critics = (pack.critics || []).length;
        if (!row.books.length) {
          row.wouldSend = false;
          row.why = "no books matched their card";
        }
      } catch (err) {
        row.wouldSend = false;
        row.why = String((err && err.message) || err).slice(0, 200);
      }
    }

    people.push(row);
  }

  return json({
    checkedAt: new Date().toISOString(),
    rules: {
      dueAfterHours: DUE_AFTER_HOURS,
      recentDays: RECENT_DAYS,
      maxPerRun: MAX_PER_RUN,
      needs: "member_prefs.email_ok, a reader card with both authors and "
           + "genres, an address, and not on the unsubscribe list",
    },
    /* Kept as a key so the console does not have to branch on whether
       the field is there; `built` says the words are code now. */
    template: { written: true, built: true, cards: MAX_CARDS },
    blocklistComplete: blockComplete,
    counts: {
      due: people.length,
      wouldSend: people.filter((p) => p.wouldSend).length,
    },
    people,
  });
};
