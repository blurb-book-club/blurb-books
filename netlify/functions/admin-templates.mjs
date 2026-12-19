/* ===================================================================
   admin-templates.mjs — every email Blurb has words for.

   Blurb sends three kinds of email and the difference between them is
   not cosmetic, so this file keeps it:

     the three BUILT-IN ones, whose behaviour is code. Supabase sends
     the confirmation because only Supabase can mint the link inside
     it. A database webhook sends the welcome because welcome.mjs
     exists. The announcement waits for a person. None of that can be
     described by a row in a table, so it is described here.

     the ones STEFAN ADDS, which are words, a name and an audience.
     February's book, an author interview, a note about a change to
     the club. Nothing about those is code, and needing a pull request
     to add one is how a console stops being used.

   Both arrive in one list, because the useful question in the Emails
   tab is "what does Blurb send" and an answer that leaves half of them
   out is not an answer.

   What the plus button CANNOT do is make an email send itself. An
   automatic email is a trigger, a schedule and an audience query, not
   a name -- so everything added here is kind 'manual', and the console
   says so rather than implying otherwise.

   public.email_templates has row level security on and no policies at
   all, so the key a browser carries cannot read or write it. That is
   deliberate: it is the text of mail that will go out in Blurb's name
   without anybody watching. It is reachable only through here, behind
   requireAdmin, with the secret key that never leaves the server.
   =================================================================== */

import { json, readJson, requireAdmin, rest } from "../lib/club.mjs";

/* The emails whose behaviour is code, and the truth about who sends
   each one. Listed here rather than read from the table, because the
   interesting part -- that Blurb does not send the confirmation -- is
   not something a row can tell you. */
export const BUILTIN = [
  {
    key: "live",
    name: "Blurb is live",
    sentBy: "you",
    kind: "manual",
    when: "Once, by hand, from the Write tab",
    editable: true,
    /* Editable although nothing sends it automatically. It is written
       weeks before it goes out, by two people, and the alternative was
       a draft living in one browser's local storage. */
    note: "The announcement to the waiting list. Written here, then opened in the "
        + "Write tab when it is time to send it — a person still presses send.",
    audience: "waiting",
  },
  {
    key: "welcome",
    name: "Welcome",
    sentBy: "automatic",
    kind: "automatic",
    when: "When somebody joins the club",
    editable: true,
    note: "Sent by Blurb, to one person, the moment their shelf is created. "
        + "Nobody presses send, so these are the words that go out until "
        + "somebody changes them here.",
    audience: "welcome",
  },
  {
    key: "recommend",
    name: "Books for you",
    sentBy: "automatic",
    kind: "automatic",
    when: "A day after somebody joins, if their reader card is filled in",
    editable: true,
    note: "The only email whose contents Blurb writes. You write what goes above "
        + "and below; the books in the middle are chosen per member from their "
        + "reader card, so no two are the same. Put {{books}} on its own line "
        + "where they should go.",
    audience: "recommend",
  },
  {
    key: "confirm",
    name: "Confirm your email address",
    sentBy: "supabase",
    kind: "external",
    when: "When somebody signs up, before they are let in",
    editable: true,
    note: "Supabase sends this one, because only Supabase can make the link "
        + "inside it. Written here so it looks like Blurb; copy the HTML into "
        + "Supabase → Authentication → Email Templates → Confirm signup.",
    audience: "confirm",
  },
];

const BUILTIN_KEYS = new Set(BUILTIN.map((c) => c.key));

/* Does the thing that sends this email actually exist yet?

   Only the automatic ones can answer no, and the answer matters more
   for them than for any other email here: words saved for an automatic
   email look finished, and the gap between "written" and "will
   actually go out" is invisible unless something says so. An email
   that silently never sends is the worst outcome in this whole
   console, because nobody is waiting for it to arrive.

   The welcome asks the environment, because WELCOME_SECRET is exactly
   what the database webhook needs to call welcome.mjs.

   The recommendation email now has both: netlify/functions/recommend.mjs
   and the daily schedule declared at the bottom of it. So this is true.

   It stays a constant rather than becoming an env var because there is
   no env var to ask about -- a scheduled function needs no secret, it
   is Netlify calling its own code. What it does still need is a
   catalogue to recommend from, and this cannot ask about that: wiring()
   is synchronous and the catalogue is a table. The console's dry run
   reads it and will say so plainly if it is empty, which is the right
   place for an answer that takes a database query to give. */
const RECOMMEND_SENDER_EXISTS = true;

function wiring(key) {
  if (key === "welcome") {
    return process.env.WELCOME_SECRET
      ? { wired: true }
      : { wired: false, notWired: "WELCOME_SECRET is not set" };
  }
  if (key === "recommend") {
    return RECOMMEND_SENDER_EXISTS
      ? { wired: true }
      : { wired: false, notWired: "nothing sends it yet" };
  }
  return {};
}

const FIELDS = ["subject", "preheader", "greeting", "body"];

const LIMITS = { subject: 140, preheader: 160, greeting: 60, body: 20000 };

/* The audiences a person may choose for an email they add. These are
   FOOTER_REASON's keys in netlify/lib/email.mjs, and that is the whole
   constraint: a name not in this list renders an email with no consent
   sentence in the footer. 'welcome' and 'confirm' are absent on
   purpose -- they describe two specific automatic emails and would be
   a lie on anything else. */
const AUDIENCES = ["members", "waiting", "custom"];

/* A name becomes a key, because code has to be able to ask for a row by
   name and "February's book!" is not something to put in a URL. The
   shape is forced by the check constraint in 004: a letter, then
   letters, digits and underscores, 2 to 41 characters. */
function slugify(name) {
  const base = String(name || "")
    .toLowerCase()
    .replace(/['’]/g, "")       // don't turn "February's" into "february_s"
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 41);
  if (!base || !/^[a-z]/.test(base)) return "email_" + base.replace(/^_+/, "");
  return base.length < 2 ? base + "_1" : base;
}

/* A row somebody added, described the way the console expects. */
function fromRow(row) {
  return {
    key: row.key,
    name: row.name || row.key,
    sentBy: "you",
    kind: row.kind || "manual",
    when: "When you send it, from the Write tab",
    editable: true,
    note: row.note || "Written here, then opened in the Write tab when it is time "
                    + "to send it — a person still presses send.",
    audience: AUDIENCES.includes(row.audience) ? row.audience : "custom",
    added: true,
    template: row,
  };
}

export default async (request) => {
  const gate = await requireAdmin(request);
  if (gate.error) return gate.error;

  /* ---------- reading ---------- */
  if (request.method === "GET") {
    const rows = await rest.select("email_templates", "?select=*&archived_at=is.null");

    const byKey = {};
    for (const r of rows || []) byKey[r.key] = r;

    /* The three whose behaviour is code first, in their own order, then
       everything added, newest last so the list does not reshuffle
       itself every time somebody writes one. */
    const added = (rows || [])
      .filter((r) => !BUILTIN_KEYS.has(r.key))
      .sort((a, b) => String(a.created_at || a.updated_at || "")
                        .localeCompare(String(b.created_at || b.updated_at || "")))
      .map(fromRow);

    return json({
      campaigns: [
        ...BUILTIN.map((c) => ({
          ...c,
          template: byKey[c.key] || null,
          ...wiring(c.key),
        })),
        ...added,
      ],
      audiences: AUDIENCES,
    });
  }

  if (request.method !== "POST") return json({ error: "GET or POST" }, 405);

  const input = await readJson(request);
  const action = String(input.action || "save");

  /* ---------- adding one ---------- */
  if (action === "create") {
    const name = String(input.name || "").trim();
    if (name.length < 1 || name.length > 60) {
      return json({ error: "Give it a name, up to 60 characters." }, 400);
    }

    const audience = String(input.audience || "");
    if (!AUDIENCES.includes(audience)) {
      return json({ error: "Choose who it is for." }, 400);
    }

    /* A key that collides with a built-in would quietly take over an
       email whose behaviour is code -- a row called 'welcome' would
       become the words a webhook sends. Refused outright rather than
       renamed, because the person meant something else by it. */
    let key = slugify(name);
    if (BUILTIN_KEYS.has(key)) {
      return json({
        error: `"${name}" is the name of one of Blurb's built-in emails. Call this one something else.`,
      }, 400);
    }

    /* Archived rows still hold the key, so this checks every row rather
       than only the live ones. Two Februarys deserve two keys. */
    const taken = new Set(
      ((await rest.select("email_templates", "?select=key")) || []).map((r) => r.key),
    );
    if (taken.has(key)) {
      let n = 2;
      while (taken.has(`${key}_${n}`) && n < 50) n += 1;
      key = `${key}_${n}`;
    }

    /* Created with placeholder words rather than empty ones, because
       subject and body are NOT NULL in 004 and an email with nothing in
       it is not a thing worth storing. The console opens the editor on
       it straight away. */
    const row = {
      key,
      name,
      audience,
      kind: "manual",
      note: null,
      subject: name,
      preheader: null,
      greeting: "Hello,",
      body: "Write this one before you send it.",
      created_by: gate.user.id,
      updated_by: gate.user.id,
      updated_at: new Date().toISOString(),
    };

    const saved = await rest.insert("email_templates", row);
    return json({ ok: true, created: fromRow((saved && saved[0]) || row) });
  }

  /* ---------- taking one out of the list ---------- */
  if (action === "archive" || action === "unarchive") {
    const key = String(input.key || "");
    if (BUILTIN_KEYS.has(key)) {
      return json({ error: "Blurb's built-in emails stay in the list." }, 400);
    }
    const at = action === "archive" ? new Date().toISOString() : null;
    await rest.update("email_templates", `?key=eq.${encodeURIComponent(key)}`,
                      { archived_at: at });
    return json({ ok: true });
  }

  if (action !== "save") return json({ error: "unknown action" }, 400);

  /* ---------- writing the words ---------- */
  const key = String(input.key || "");

  const builtin = BUILTIN.find((c) => c.key === key);
  if (!builtin) {
    /* Not a built-in, so it has to be a row that already exists. This
       is what stops a save creating an email: adding one is its own
       action, with a name and an audience, and a typo in a key should
       not quietly become a fourth campaign nobody meant to make. */
    const rows = await rest.select(
      "email_templates", `?select=key&key=eq.${encodeURIComponent(key)}&limit=1`);
    if (!rows || !rows.length) {
      return json({ error: "that is not an email this console keeps words for" }, 400);
    }
  } else if (!builtin.editable) {
    return json({ error: "that is not an email this console keeps words for" }, 400);
  }

  const patch = { key, updated_at: new Date().toISOString(), updated_by: gate.user.id };
  for (const f of FIELDS) {
    const value = String(input[f] == null ? "" : input[f]).trim();
    if (value.length > LIMITS[f]) {
      return json({ error: `The ${f} is longer than ${LIMITS[f]} characters.` }, 400);
    }
    patch[f] = value || null;
  }

  if (!patch.subject) return json({ error: "An email needs a subject." }, 400);
  if (!patch.body)    return json({ error: "An email needs something in it." }, 400);

  /* An email somebody added can be renamed and re-aimed from the
     editor. A built-in cannot: its name and audience are code, and the
     row's columns are ignored for those keys. */
  if (!builtin) {
    if (input.name != null) {
      const name = String(input.name).trim();
      if (name.length < 1 || name.length > 60) {
        return json({ error: "Give it a name, up to 60 characters." }, 400);
      }
      patch.name = name;
    }
    if (input.audience != null) {
      if (!AUDIENCES.includes(String(input.audience))) {
        return json({ error: "Choose who it is for." }, 400);
      }
      patch.audience = String(input.audience);
    }
  }

  /* The recommendation email is a wrapper around a list it does not
     contain. Without the marker the books have nowhere to go and the
     email goes out as a friendly note recommending nothing -- which
     reads as working, and is the reason to refuse it here rather than
     let somebody find out from a member. */
  if (key === "recommend" && !/^\s*\{\{\s*books\s*\}\}\s*$/im.test(patch.body)) {
    return json({
      error: "This one needs {{books}} on a line of its own \u2014 it is where the "
           + "books go, and without it the email recommends nothing.",
    }, 400);
  }

  /* The confirmation email is worthless without Supabase's own
     placeholder: the link is the only reason it exists. Refusing here
     is the difference between noticing now and noticing when somebody
     cannot get into their account. */
  if (key === "confirm" && !/\{\{\s*\.ConfirmationURL\s*\}\}/.test(patch.body)) {
    return json({
      error: "This one has to contain {{ .ConfirmationURL }} — it is the link "
           + "Supabase puts in, and without it the email cannot confirm anything.",
    }, 400);
  }

  const saved = await rest.upsert("email_templates", patch, "key");
  return json({ ok: true, template: (saved && saved[0]) || patch });
};
