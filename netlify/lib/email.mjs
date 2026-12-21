/* ===================================================================
   email.mjs — the Blurb email, and the only template this console has.

   Ported out of the bookshop CRM, where it lived as a brand variant of
   a bookshop email and inherited the bookshop's settings, catalogue and
   copy along with it. Here it is Blurb's own: no shop name, no
   questionnaire, no 1,273-book catalogue behind it.

   It builds on the server, not in the browser, for one reason worth
   stating: the email that gets previewed is then literally the email
   that gets sent, because the same function produces both. A preview
   built by different code from the send is a preview of nothing.

   Email HTML is not web HTML. Tables for layout, inline styles, 600px
   wide, no flexbox, no grid, nothing clever — Outlook renders through
   Word and will punish all of it.
   =================================================================== */

import { esc } from "./club.mjs";

/* ---------- the brand ----------
   Exact values from the site's own stylesheet. Change them here and the
   email follows; nothing else reads them. */
export const BLURB = {
  name:       "Blurb",
  siteUrl:    "https://blurb-books.com",

  /* Email clients load absolute https images or nothing at all. This is
     served by Netlify from the repository's own logo.png. */
  logoUrl:    "https://blurb-books.com/logo.png",
  logoWidth:  96,            // the mark is a circle, not a wide wordmark

  brandColor: "#455CAA",     // --ink, the logo blue, exact
  inkDeep:    "#32408A",     // --ink-deep
  highlight:  "#FFE45C",     // --hi, fills only
  paper:      "#F3F5FD",     // the page behind the card
  footerTint: "#EDF1FC",     // the band at the bottom
  rule:       "#D7DFF6",     // hairlines
  body:       "#574E47",     // running text
  ink:        "#26211D",

  /* The site's own type. Web fonts in email are a gamble worth taking
     only when losing it costs nothing: Apple Mail loads them, Gmail and
     Outlook ignore the @import and fall through to the stack. Trebuchet
     is the fallback because it is the one rounded humanist face
     installed nearly everywhere, so the email reads as the same object
     either way rather than as a broken version of itself.

     Bagel Fat One, the site's display face, is deliberately absent. It
     only works very large and has nothing to fall back to. The logo
     image carries it instead — the one place in an email where a
     typeface is guaranteed to arrive. */
  font: "'Nunito','Trebuchet MS','Segoe UI',Helvetica,Arial,sans-serif",
  webfont: "https://fonts.googleapis.com/css2?family=Nunito:wght@400;600;800&display=swap",

  senderName:  "Blurb",
  senderEmail: "info@blurb-books.com",
  replyTo:     "info@blurb-books.com",

  /* Where Blurb is, not where anybody lives. A free, opt-in club that
     sells nothing is not sending commercial communications, so the
     postal-address rules written for marketing email do not reach it.
     What does have to be true is that the reader can tell who is
     writing and reach them: that is senderName, replyTo, the consent
     line in FOOTER_REASON, and the unsubscribe link.

     This becomes a real street address the day Blurb promotes or sells
     anything -- a paid tier, an affiliate bookshop link, a word about
     the bookshop -- because that is the day these emails become
     commercial communications and the rules do reach it. */
  origin: "Malta",
};

export const sender = { email: BLURB.senderEmail, name: BLURB.senderName };

/* ---------- the body the composer writes ----------
   Plain text in, paragraphs out. Deliberately not a rich text editor:
   anything pasted out of Word arrives carrying Word's HTML, which is
   how a careful email ends up looking broken on a phone. Blank lines
   separate paragraphs. A line starting "## " is a heading. A line of
   the form [Button text](https://…) becomes the button. A line that is
   only {{books}} is where a list of books gets built in. */

/* The marker the recommendation email puts in its body to say where the
   books go. On its own line, like the button, because it is a block and
   not a word: a reader writing "three books for you {{books}}" means
   something this cannot do. */
export const BOOKS_MARKER = /^\{\{\s*books\s*\}\}$/i;

export function parseBody(text) {
  const blocks = [];
  let button = null;

  const chunks = String(text || "").replace(/\r\n/g, "\n").split(/\n{2,}/);
  for (const raw of chunks) {
    const chunk = raw.trim();
    if (!chunk) continue;

    if (BOOKS_MARKER.test(chunk)) { blocks.push({ type: "books" }); continue; }

    /* A button is a block like any other, so it renders where it was
       written.

       It used to be a single variable: every [Label](https://…) line
       overwrote the last and the lot were dropped from the body, then
       one button was drawn at the very bottom. An announcement with a
       call to action after each section lost four of its five, and the
       four that vanished left no trace in the HTML at all -- which is
       why it looked like the text had simply not saved.

       `button` is still returned, because something may yet want to
       know whether a body has one, but nothing renders from it now. */
    /* https, or a Supabase placeholder.

       The confirmation email's whole purpose is the link inside it, and
       only Supabase can mint one -- so it is written as
       [Confirm your email]({{ .ConfirmationURL }}). That is not an
       https URL, the pattern rejected it, and the email rendered the
       raw markdown as a paragraph: a confirmation mail with no button
       and no way in. Nobody saw it because confirmation has never been
       switched on.

       Deliberately narrow. Anything that is not https or a {{ … }}
       placeholder stays a paragraph, because an http link in an email
       is a downgrade attack and a relative one goes nowhere. */
    const link = chunk.match(/^\[([^\]]{1,60})\]\((https:\/\/[^\s)]+|\{\{[^}]{1,60}\}\})\)$/);
    if (link) {
      button = { label: link[1], url: link[2] };
      blocks.push({ type: "button", label: link[1], url: link[2] });
      continue;
    }

    if (chunk.startsWith("## ")) {
      blocks.push({ type: "heading", text: chunk.slice(3).trim() });
      continue;
    }
    /* Single newlines inside a paragraph are line breaks, not new
       paragraphs — somebody writing a list expects them to survive. */
    blocks.push({ type: "para", text: chunk });
  }
  return { blocks, button };
}

/* ---------- the books ----------
   One row per book: the jacket on the left, the title, the author and
   the reason on the right. Rendered here rather than by whatever
   produced the list, for the same reason buildEmail exists at all --
   the preview and the send must be the same code, or the preview is a
   preview of nothing.

   A table, not flexbox. Outlook renders through Word.

   Each book is { title, author, coverId, reason }. The reason is the
   engine's own sentence -- "Readers who love Tolkien also love this" --
   and it is the whole point: a recommendation nobody can explain is one
   nobody trusts. */
function renderBooks(books, B) {
  const list = Array.isArray(books) ? books.filter(Boolean) : [];
  if (!list.length) return "";

  const rows = list.map((bk) => {
    /* Open Library serves these over https and email clients will load
       them. A book with no jacket gets no <img> rather than a broken
       one: an image that fails is worse than a row that never had one. */
    const cover = bk.coverId
      ? `<img src="https://covers.openlibrary.org/b/id/${esc(String(bk.coverId))}-M.jpg"
              alt="" width="64"
              style="display:block;border:0;width:64px;height:auto;border-radius:4px;">`
      : "";

    return `
      <tr><td style="padding-top:16px;">
        <table cellpadding="0" cellspacing="0" border="0" role="presentation" width="100%">
          <tr>
            ${cover ? `<td width="80" valign="top" style="padding-right:14px;">${cover}</td>` : ""}
            <td valign="top">
              <div style="font-family:${B.font};font-size:15px;font-weight:800;
                          color:${esc(B.inkDeep)};line-height:1.35;">
                ${esc(bk.title || "")}
              </div>
              ${bk.author ? `<div style="font-family:${B.font};font-size:14px;
                          color:${esc(B.body)};padding-top:2px;">${esc(bk.author)}</div>` : ""}
              ${bk.reason ? `<div style="font-family:${B.font};font-size:13px;
                          color:#8A7F75;padding-top:5px;line-height:1.5;">
                          ${esc(bk.reason)}</div>` : ""}
            </td>
          </tr>
        </table>
      </td></tr>`;
  }).join("");

  return `<table cellpadding="0" cellspacing="0" border="0" role="presentation"
                 width="100%" style="padding-top:6px;">${rows}</table>`;
}

/* Links inside a sentence, as opposed to a button on its own line.

   [the ballot](https://blurb-books.com) in the middle of a paragraph is
   a different thing from a call to action, and the two already looked
   different to the parser -- the button pattern is anchored to a whole
   line, so an inline link was never going to be one. It simply was not
   rendered either, and arrived as literal [brackets](and parentheses).

   RUN ON ALREADY-ESCAPED TEXT, which is what makes this safe. esc()
   has turned < > & " into entities before this sees them, so nothing
   in the label or the URL can close the attribute or open a tag. The
   pattern allows only https and {{ … }} for the same reason the button
   does: an http link in an email is a downgrade attack, javascript:
   is an attack outright, and a relative one goes nowhere.

   Colour and underline are stated rather than inherited. Mail clients
   have their own ideas about link styling and several of them render
   an unstyled anchor in the surrounding text colour, which is a link
   nobody can see. */
function withLinks(escaped, B) {
  return escaped.replace(
    /\[([^\]]{1,120})\]\((https:\/\/[^\s)]+|\{\{[^}]{1,60}\}\})\)/g,
    (whole, label, url) =>
      `<a href="${url}" style="color:${esc(B.brandColor)};`
      + `text-decoration:underline;font-weight:600;">${label}</a>`);
}

/* One call to action, drawn as a table because Outlook renders through
   Word and will not colour a padded anchor. Pulled out of buildEmail so
   that every button in a body is identical to every other. */
function renderButton(label, url, B) {
  return `
      <table cellpadding="0" cellspacing="0" border="0" role="presentation" style="padding-top:24px;">
        <tr><td bgcolor="${esc(B.brandColor)}" style="border-radius:8px;">
          <a href="${esc(url)}"
             style="display:inline-block;padding:13px 26px;font-family:${B.font};
                    font-size:15px;font-weight:bold;color:#ffffff;text-decoration:none;">
            ${esc(label)}
          </a>
        </td></tr>
      </table>`;
}

/* ---------- the email ---------- */

export function buildEmail({ subject, preheader, body, greeting, footerReason, unsubUrl, books }) {
  const B = BLURB;
  const { blocks, button } = parseBody(body);

  const rendered = blocks.map((b) => {
    /* A {{books}} line in an email that has no books is dropped rather
       than left as the literal marker. It happens on every preview
       before the engine is wired up, and showing somebody "{{books}}"
       in their own draft teaches them it is broken when it is not. */
    if (b.type === "books") return renderBooks(books, B);

    if (b.type === "button") return renderButton(b.label, b.url, B);

    if (b.type === "heading") {
      return `<div style="font-family:${B.font};font-size:18px;font-weight:800;`
           + `color:${esc(B.inkDeep)};padding-top:22px;">${withLinks(esc(b.text), B)}</div>`;
    }
    const withBreaks = withLinks(esc(b.text), B).replace(/\n/g, "<br>");
    return `<div style="font-size:15px;line-height:1.65;color:${esc(B.body)};`
         + `padding-top:14px;">${withBreaks}</div>`;
  }).join("");

  /* `button` is still returned by parseBody so a caller can ask whether
     a body has one. Nothing renders from it here any more: the blocks
     above draw each button in place, and drawing it again at the end
     would put a sixth button under an email that asked for five. */
  void button;

  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(subject)}</title>
<style>
  @import url('${B.webfont}');
  @media only screen and (max-width:620px){
    .container{width:100% !important;}
    .pad{padding-left:14px !important;padding-right:14px !important;}
  }
</style>
</head>
<body style="margin:0;padding:0;background:${esc(B.paper)};">

<div style="display:none;max-height:0;overflow:hidden;opacity:0;">${esc(preheader || "")}</div>

<table width="100%" cellpadding="0" cellspacing="0" border="0" role="presentation" bgcolor="${esc(B.paper)}">
<tr><td align="center" style="padding:24px 12px;">

  <table class="container" width="600" cellpadding="0" cellspacing="0" border="0" role="presentation"
         style="width:600px;max-width:600px;background:#FFFFFF;border-radius:12px;overflow:hidden;">

    <tr><td bgcolor="#FFFFFF" align="center"
            style="padding:26px 20px 20px 20px;border-bottom:3px solid ${esc(B.brandColor)};">
      <a href="${esc(B.siteUrl)}" style="text-decoration:none;">
        <img src="${esc(B.logoUrl)}" alt="${esc(B.name)}" width="${B.logoWidth}"
             style="display:block;border:0;width:${B.logoWidth}px;max-width:${B.logoWidth}px;height:auto;">
      </a>
    </td></tr>

    <tr><td class="pad" style="padding:28px 24px 8px 24px;
             font-family:${B.font};color:${esc(B.ink)};">

      <div style="font-family:${B.font};font-size:26px;font-weight:800;color:${esc(B.inkDeep)};">
        ${esc(greeting || "Hello,")}
      </div>

      ${rendered}


    </td></tr>

    <tr><td bgcolor="${esc(B.footerTint)}" class="pad" style="padding:18px 24px;
             font-family:${B.font};font-size:12px;line-height:1.6;color:#8A7F75;
             border-top:1px solid ${esc(B.rule)};">
      <div><strong style="color:${esc(B.body)};">${esc(B.name)}</strong></div>
      <div>${esc(B.origin)}</div>
      <div style="padding-top:9px;">
        ${esc(footerReason)}
        <a href="${esc(unsubUrl)}" style="color:#8A7F75;">Unsubscribe</a>
        &middot;
        <a href="mailto:${esc(B.replyTo)}" style="color:#8A7F75;">${esc(B.replyTo)}</a>
      </div>
    </td></tr>

  </table>
</td></tr>
</table>
</body>
</html>`;

  return html;
}

/* ---------- why this email exists, in the reader's words ----------
   This is the consent disclosure and the one sentence in the whole
   email that has to be literally true. It differs by audience, because
   the two audiences agreed to different things: the waiting list asked
   to be told when Blurb was live, and nothing more. */
export const FOOTER_REASON = {
  members: "You are getting this because you joined Blurb at blurb-books.com "
         + "and ticked the box for book recommendations.",
  waiting: "You are getting this because you left your address at "
         + "blurb-books.com and asked to be told when the club was live.",
  custom:  "You are getting this because you gave Blurb your address.",

  /* The welcome email. It names the account rather than a mailing
     list, because that is what prompted it -- somebody who did not
     tick the box still gets this one, and telling them they asked for
     book recommendations would not be true. */
  welcome: "You are getting this because you have just joined Blurb at "
         + "blurb-books.com. It is sent once, when you join.",

  /* The day-after recommendations.

     This one names BOTH things, because both had to be true for it to
     arrive: the box they ticked, which is the consent, and the reader
     card they filled in, which is where the books came from. Saying
     only the first would leave somebody wondering how Blurb knew;
     saying only the second would claim a card is consent, and it is
     not -- a member can fill in the card and never tick the box. */
  recommend: "You are getting this because you joined Blurb at blurb-books.com, "
           + "ticked the box for book recommendations, and filled in your reader "
           + "card \u2014 which is where these came from.",

  /* Sent by Supabase, not by this console -- but it is rendered here so
     that it looks like Blurb, and this line does a job no other footer
     does: it tells somebody who did not sign up why they are holding
     an email from a book club. */
  confirm: "You are getting this because this address was used to join Blurb "
         + "at blurb-books.com. If that was not you, ignore it \u2014 no account "
         + "is created until the link above is used.",
};
