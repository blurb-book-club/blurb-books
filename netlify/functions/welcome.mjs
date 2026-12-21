/* ===================================================================
   welcome.mjs — the one email nobody presses send on.

   Supabase calls this when a row appears in public.shelves, which is
   the moment somebody actually becomes a member: the account exists
   before that, but a shelf is what the join form (or provision() in
   app.js, for somebody who confirmed by email) writes once they have
   a name and a username.

   Everything else in this console is a person choosing to write to
   people. This is not, and that changes what it has to defend against.
   Nobody is watching when it runs, so it cannot ask. Three things
   follow from that:

   1. IT CANNOT SEND TWICE. A webhook is not a promise of exactly once.
      Supabase retries a call that timed out, and a request that
      succeeded slowly looks exactly like one that failed. The claim
      below is a conditional UPDATE -- the database decides who got
      there first, not this code.

   2. IT CANNOT BE CALLED BY ANYONE ELSE. The URL is public, so the
      caller proves itself with a shared secret. Without that, anybody
      who found this address could make Blurb email any member.

   3. IT OBEYS THE SAME LOCK AS EVERYTHING ELSE. While SENDING is unset
      it does nothing at all, so switching the site on does not switch
      the email on.

   The words it sends are not in this file. They are a row in
   public.email_templates, which the console edits -- a typo in the
   sentence that greets every new member should not need a pull
   request to fix.
   =================================================================== */

import {
  env, json, rest, sendingEnabled, blocklist,
  sendOne, unsubUrlFor, UNREACHABLE,
} from "../lib/club.mjs";
import { buildEmail, FOOTER_REASON, sender, BLURB } from "../lib/email.mjs";

/* A welcome is transactional: it is the receipt for an account the
   person just deliberately created, and it is the only record they
   have that it worked. So it does not require the marketing tick.

   It still obeys the blocklist, without exception. Somebody who has
   unsubscribed and later signs up again has said two things, and the
   more recent one does not cancel the stronger one. */
const REQUIRE_OPT_IN = false;

/* Supabase will retry anything that is not a 2xx, so a refusal that is
   permanent -- wrong secret, sending off, already welcomed -- answers
   200 with a reason. Only a genuine "try again later" gets a 5xx. */
const done = (why, extra) => json({ ok: true, why, ...(extra || {}) });

export default async (request) => {
  if (request.method !== "POST") return json({ error: "POST only" }, 405);

  /* ---------- 1. is it really Supabase? ---------- */
  const expected = process.env.WELCOME_SECRET || "";
  if (!expected) return done("WELCOME_SECRET is not set; nothing was sent");

  const given = request.headers.get("x-blurb-secret") || "";
  if (given.length !== expected.length) return json({ error: "no" }, 401);
  let diff = 0;
  for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ given.charCodeAt(i);
  if (diff !== 0) return json({ error: "no" }, 401);

  /* ---------- 2. the lock ---------- */
  if (!sendingEnabled()) return done("sending is off");

  const e = env();
  if (!e.secret || !e.brevo || !e.unsub) {
    /* Worth a retry: the variables may simply not have reached this
       deploy context yet. */
    return json({ error: "the console is not configured yet" }, 503);
  }

  /* ---------- 3. who joined ---------- */
  let body = {};
  try { body = await request.json(); } catch { /* handled next */ }
  const record = body.record || {};
  const userId = String(record.user_id || "");
  if (!/^[0-9a-f-]{36}$/i.test(userId)) return done("no user_id in the payload");

  /* ---------- 4. claim it, and let the database arbitrate ----------
     The WHERE clause is the whole mechanism. Two overlapping calls both
     run this; exactly one matches a row, because the first one to
     commit stops welcomed_at being null. The loser gets an empty array
     back and stops here. Reading first and then writing would let both
     read null and both send. */
  const claimed = await rest.update(
    "shelves",
    `?user_id=eq.${encodeURIComponent(userId)}&welcomed_at=is.null`,
    { welcomed_at: new Date().toISOString() },
  );
  if (!claimed || !claimed.length) return done("already welcomed, or no such shelf");

  const shelf = claimed[0];
  /* From here on the claim is held, so every path out either sends or
     puts it back. Letting it fall through would silently cost somebody
     their only welcome. */
  const release = async (why, extra) => {
    try {
      await rest.update("shelves", `?user_id=eq.${encodeURIComponent(userId)}`,
                        { welcomed_at: null });
    } catch { /* nothing further to try; the row stays claimed */ }
    return done(why, extra);
  };

  try {
    /* ---------- 5. their address ----------
       Read from auth.users rather than taken from the webhook payload:
       the payload is a copy of a shelf row, which carries no address,
       and anything a caller hands us is a thing a caller chose. */
    const who = await fetch(
      `${e.url}/auth/v1/admin/users/${encodeURIComponent(userId)}`,
      { headers: { apikey: e.secret, authorization: `Bearer ${e.secret}` } },
    ).then((r) => (r.ok ? r.json() : null)).catch(() => null);

    /* Checked rather than assumed: this is the address Blurb is about
       to write to, and a mismatch means something is wrong enough to
       stop for. */
    const address = (who && who.id === userId && (who.email || "").trim()) || "";
    if (!address) {
      /* Supabase can call this before the auth row is readable. Put the
         claim back and let the retry find it. */
      return release("no address for that member yet");
    }
    if (UNREACHABLE.test(address)) return release("a test address", { address });

    /* ---------- 6. have they already said no? ---------- */
    const block = await blocklist();
    if (!block.complete) {
      /* Not knowing who unsubscribed is not a reason to guess. */
      await release("the unsubscribe list could not be read");
      return json({ error: "blocklist unreadable", reason: block.reason }, 503);
    }
    if (block.set.has(address.toLowerCase())) {
      /* Claim stays held on purpose: they have unsubscribed, so this
         email is never going to be sent, and a retry must not keep
         asking Brevo about it forever. */
      return done("that address has unsubscribed");
    }

    if (REQUIRE_OPT_IN) {
      const prefs = await rest.select("member_prefs",
        `?select=email_ok&user_id=eq.${encodeURIComponent(userId)}&limit=1`);
      if (!prefs || !prefs.length || prefs[0].email_ok !== true) {
        return done("did not tick the box");
      }
    }

    /* ---------- 7. the words ---------- */
    const rows = await rest.select("email_templates", "?select=*&key=eq.welcome&limit=1");
    const tpl = rows && rows[0];
    if (!tpl) return release("there is no welcome template to send");

    const unsubUrl = await unsubUrlFor(address);
    const html = buildEmail({
      subject:   tpl.subject,
      preheader: tpl.preheader || "",
      greeting:  (tpl.greeting || "Hello,").replace(/\{\{\s*name\s*\}\}/gi, shelf.name || ""),
      body:      String(tpl.body || "").replace(/\{\{\s*name\s*\}\}/gi, shelf.name || ""),
      footerReason: FOOTER_REASON.welcome,
      unsubUrl,
    });

    /* ---------- 8. send it ---------- */
    const res = await sendOne({
      to: address,
      name: shelf.name || "",
      subject: tpl.subject,
      html,
      replyTo: BLURB.replyTo,
      sender,
      unsubUrl,
      tag: "blurb-welcome",
    });
    if (!res.ok) return release("Brevo refused it", { error: res.error });

    /* ---------- 9. write it down ----------
       The same record every hand-written send leaves, so one history
       tab shows everything Blurb has ever sent rather than two. It is
       not allowed to fail the send: the email has already arrived, and
       nothing is improved by pretending otherwise. */
    try {
      await rest.insert("sends", {
        sent_by: null,
        sent_by_email: "(automatic)",
        subject: tpl.subject,
        audience: "welcome",
        html,
        recipients: [{ email: address, name: shelf.name || "" }],
        delivered: [{ email: address, ok: true, at: new Date().toISOString() }],
        blocklist_complete: true,
        finished_at: new Date().toISOString(),
      }, "return=minimal");
    } catch { /* sent is sent */ }

    return json({ ok: true, sent: true });
  } catch (err) {
    /* Anything unforeseen: give the claim back, and ask to be retried. */
    await rest.update("shelves", `?user_id=eq.${encodeURIComponent(userId)}`,
                      { welcomed_at: null }).catch(() => {});
    return json({ error: String((err && err.message) || err).slice(0, 300) }, 500);
  }
};
