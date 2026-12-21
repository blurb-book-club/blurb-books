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
import { BOOKS_MARKER } from "../lib/email.mjs";
import {
  audience, picksFor, DUE_AFTER_HOURS, RECENT_DAYS, MAX_PER_RUN,
} from "../lib/recommend.mjs";

export default async (request) => {
  const gate = await requireAdmin(request);
  if (gate.error) return gate.error;

  /* The same two checks the sender makes before it claims anybody, so
     the console can say "there is nobody due" and "you have not written
     it yet" as two different things. */
  const rows = await rest.select("email_templates", "?select=subject,body&key=eq.recommend&limit=1");
  const tpl = (rows && rows[0]) || null;
  const bodyText = String((tpl && tpl.body) || "");
  const hasMarker = bodyText
    .split(/\n{2,}/)
    .some((chunk) => BOOKS_MARKER.test(chunk.trim()));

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
    };

    if (m.ok) {
      try {
        row.books = await picksFor(m.shelf, m.address);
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
    template: {
      written: Boolean(tpl),
      subject: (tpl && tpl.subject) || "",
      hasBooksMarker: hasMarker,
    },
    blocklistComplete: blockComplete,
    counts: {
      due: people.length,
      wouldSend: people.filter((p) => p.wouldSend).length,
    },
    people,
  });
};
