/* ===================================================================
   admin-templates.mjs — the words of the emails nobody presses send on.

   Two of Blurb's emails are not written at the moment they go out: the
   welcome, which a webhook fires when somebody joins, and the
   confirmation, which Supabase sends because only Supabase can mint
   the link inside it. Both still have to be written by a person, and
   this is how the console reaches them.

   public.email_templates has row level security on and no policies at
   all, so the key a browser carries cannot read or write it. That is
   deliberate: it is the text of mail that will go out in Blurb's name
   without anybody watching. It is reachable only through here, behind
   requireAdmin, with the secret key that never leaves the server.
   =================================================================== */

import { json, readJson, requireAdmin, rest } from "../lib/club.mjs";

/* The emails this console knows about, and the truth about who sends
   each one. Listed here rather than inferred from the table, because
   the interesting part -- that Blurb does not send the confirmation --
   is not something a row can tell you. */
export const CAMPAIGNS = [
  {
    key: "live",
    name: "Blurb is live",
    sentBy: "you",
    when: "Once, by hand, from the Write tab",
    editable: true,
    /* Editable although nothing sends it automatically. It is written
       weeks before it goes out, by two people, and the alternative was
       a draft living in one browser's local storage. */
    note: "The announcement to the waiting list. Written here, then opened in the "
        + "Write tab when it is time to send it \u2014 a person still presses send.",
    audience: "waiting",
  },
  {
    key: "welcome",
    name: "Welcome",
    sentBy: "automatic",
    when: "When somebody joins the club",
    editable: true,
    note: "Sent by Blurb, to one person, the moment their shelf is created. "
        + "Nobody presses send, so these are the words that go out until "
        + "somebody changes them here.",
  },
  {
    key: "confirm",
    name: "Confirm your email address",
    sentBy: "supabase",
    when: "When somebody signs up, before they are let in",
    editable: true,
    note: "Supabase sends this one, because only Supabase can make the link "
        + "inside it. Written here so it looks like Blurb; copy the HTML into "
        + "Supabase → Authentication → Email Templates → Confirm signup.",
  },
];

const FIELDS = ["subject", "preheader", "greeting", "body"];

const LIMITS = { subject: 140, preheader: 160, greeting: 60, body: 20000 };

export default async (request) => {
  const gate = await requireAdmin(request);
  if (gate.error) return gate.error;

  /* ---------- reading ---------- */
  if (request.method === "GET") {
    const rows = await rest.select("email_templates", "?select=*");
    const byKey = {};
    for (const r of rows || []) byKey[r.key] = r;
    return json({
      campaigns: CAMPAIGNS.map((c) => ({ ...c, template: byKey[c.key] || null })),
      /* So the console can say whether the welcome would actually go
         out, rather than only that its words exist. */
      welcomeWired: !!process.env.WELCOME_SECRET,
    });
  }

  if (request.method !== "POST") return json({ error: "GET or POST" }, 405);

  /* ---------- writing ---------- */
  const input = await readJson(request);
  const key = String(input.key || "");

  const campaign = CAMPAIGNS.find((c) => c.key === key);
  if (!campaign || !campaign.editable) {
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
