/* ===================================================================
   recommend.mjs — the day-after email, with books in it.

   Runs once a day on a schedule. Nobody presses send, so like
   welcome.mjs it has to defend itself rather than ask:

   1. IT CANNOT SEND TWICE. shelves.recommended_at is claimed with a
      conditional UPDATE before anything is sent, so the database
      decides who got there first. Netlify can run a schedule twice, and
      two overlapping runs would otherwise both read null and both send.

   2. IT CANNOT SEND TO SOMEBODY WHO DID NOT ASK. The audience is in
      netlify/lib/recommend.mjs and needs two separate things to be
      true: member_prefs.email_ok, which is consent, and a reader card
      with both authors and genres, which is what the engine reads. A
      filled-in card is not consent and is not treated as it.

   3. IT OBEYS THE SAME LOCK AS EVERYTHING ELSE. While SENDING is unset
      it does nothing at all.

   The words are a row in public.email_templates, written in the
   console, and they must contain {{books}} -- that marker is where the
   five books go. The console refuses to save this one without it; this
   function refuses to send without it, because a row could have been
   written before that rule existed and an email that silently drops
   its own recommendations is worse than one that does not go out.

   Netlify runs scheduled functions against the PUBLISHED PRODUCTION
   deploy only. It will not fire on a deploy preview, which is why the
   console has a dry run (admin-recommend.mjs) that reaches the same
   audience and the same engine without sending anything.
   =================================================================== */

import {
  env, json, rest, sendingEnabled, sendOne, unsubUrlFor, blocklist,
} from "../lib/club.mjs";
import { buildEmail, FOOTER_REASON, sender, BLURB, BOOKS_MARKER } from "../lib/email.mjs";
import { audience, picksFor } from "../lib/recommend.mjs";

const done = (why, extra) => json({ ok: true, why, ...(extra || {}) });

/* Puts a claim back. Used on every path out that did not send: letting
   one fall through would silently cost somebody the only recommendation
   email they were ever going to get. */
async function release(userId) {
  try {
    await rest.update("shelves", `?user_id=eq.${encodeURIComponent(userId)}`,
                      { recommended_at: null });
  } catch { /* nothing further to try; the row stays claimed */ }
}

export default async () => {
  if (!sendingEnabled()) return done("sending is off");

  const e = env();
  if (!e.secret || !e.brevo || !e.unsub) {
    return json({ error: "the console is not configured yet" }, 503);
  }

  /* ---------- 1. the words, before anybody is claimed ----------
     Read once for the whole run, and checked before a single claim is
     taken: if there is nothing to send, nobody should lose their turn
     finding that out. */
  const rows = await rest.select("email_templates", "?select=*&key=eq.recommend&limit=1");
  const tpl = rows && rows[0];
  if (!tpl) return done("nobody has written the recommendation email yet");

  const bodyText = String(tpl.body || "");
  const hasMarker = bodyText.split(/\n{2,}/).some((chunk) => BOOKS_MARKER.test(chunk.trim()));
  if (!hasMarker) {
    return done("the recommendation email has no {{books}} line, so it would "
              + "recommend nothing; nothing was sent");
  }

  /* ---------- 2. who is due ---------- */
  const { members, blockComplete } = await audience();

  if (!members.length) {
    /* Nobody is due, but do not leave without speaking to Brevo.

       Brevo deactivates an API key that has made no successful call in
       90 days. audience() returns before it reads the blocklist when
       there is nobody to check, so on a quiet day this function never
       touches Brevo at all -- and a club this size can easily go three
       months between signups. The key would expire, and the first
       anybody would know is a welcome email that never arrived.

       So: one cheap call a day, which keeps the key alive forever and
       turns "the Brevo key is dead" into something the function log
       says every morning rather than something discovered at the worst
       possible moment. */
    const touch = await blocklist();
    return done("nobody is due one today", {
      brevo: touch.complete ? "ok" : `unreadable: ${touch.reason}`,
    });
  }
  if (!blockComplete) {
    /* Not knowing who has unsubscribed is not a reason to guess. Worth a
       retry tomorrow, and worth being loud about now. */
    return json({ error: "the unsubscribe list could not be read; nothing was sent" }, 503);
  }

  const sent = [];
  const skipped = members.filter((m) => !m.ok)
                         .map((m) => ({ who: m.shelf.username || m.shelf.name, why: m.why }));

  for (const m of members.filter((x) => x.ok)) {
    const userId = m.shelf.user_id;

    /* ---------- 3. claim it, and let the database arbitrate ----------
       The WHERE clause is the mechanism. Two overlapping runs both run
       this; exactly one matches a row. The loser gets an empty array
       and moves on. */
    const claimed = await rest.update(
      "shelves",
      `?user_id=eq.${encodeURIComponent(userId)}&recommended_at=is.null`,
      { recommended_at: new Date().toISOString() },
    );
    if (!claimed || !claimed.length) {
      skipped.push({ who: m.shelf.username || m.shelf.name, why: "claimed by another run" });
      continue;
    }

    try {
      /* ---------- 4. the books ---------- */
      const books = await picksFor(m.shelf, m.address);
      if (!books.length) {
        /* Not a failure, and not permanent: the catalogue gets
           refreshed and a reader card gets added to. The claim goes
           back, and tomorrow's run will try again -- for up to
           RECENT_DAYS after they joined, after which they fall out of
           the audience on their own. */
        await release(userId);
        skipped.push({ who: m.shelf.username || m.shelf.name, why: "no books matched their card" });
        continue;
      }

      /* ---------- 5. the email ---------- */
      const name = m.shelf.name || "";
      const unsubUrl = await unsubUrlFor(m.address);
      const html = buildEmail({
        subject:   tpl.subject,
        preheader: tpl.preheader || "",
        greeting:  (tpl.greeting || "Hello,").replace(/\{\{\s*name\s*\}\}/gi, name),
        body:      bodyText.replace(/\{\{\s*name\s*\}\}/gi, name),
        footerReason: FOOTER_REASON.recommend,
        unsubUrl,
        books,
      });

      /* ---------- 6. send it ---------- */
      const res = await sendOne({
        to: m.address, name, subject: tpl.subject, html,
        replyTo: BLURB.replyTo, sender, unsubUrl, tag: "blurb-recommend",
      });
      if (!res.ok) {
        await release(userId);
        skipped.push({ who: m.shelf.username || name, why: `Brevo refused it: ${res.error}` });
        continue;
      }

      /* ---------- 7. write it down ----------
         The same record every hand-written send leaves, so one history
         tab shows everything Blurb has ever sent. Not allowed to fail
         the send: the email has already arrived. */
      try {
        await rest.insert("sends", {
          sent_by: null,
          sent_by_email: "(automatic)",
          subject: tpl.subject,
          audience: "recommend",
          html,
          recipients: [{ email: m.address, name }],
          delivered: [{ email: m.address, ok: true, at: new Date().toISOString() }],
          blocklist_complete: true,
          finished_at: new Date().toISOString(),
        }, "return=minimal");
      } catch { /* sent is sent */ }

      sent.push({ who: m.shelf.username || name, books: books.length });
    } catch (err) {
      /* Anything unforeseen, for this one member only: give the claim
         back and carry on. One member's bad data must not stop the
         other four getting theirs. */
      await release(userId);
      skipped.push({
        who: m.shelf.username || m.shelf.name,
        why: String((err && err.message) || err).slice(0, 200),
      });
    }
  }

  return json({ ok: true, sent: sent.length, details: { sent, skipped } });
};

/* 09:00 UTC, which is a reasonable hour in Amsterdam either side of the
   clocks changing. Daily rather than hourly on purpose: the email is
   "the day after you joined", not "twenty-four hours to the minute",
   and an hourly schedule would be twenty-four chances a day for a bug
   to be expensive instead of one. */
export const config = { schedule: "0 9 * * *" };
