/* ===================================================================
   recemail.mjs — "Books handpicked for you", drawn.

   The other Blurb emails go through buildEmail() in email.mjs, which
   takes a body somebody typed into the console and turns paragraphs
   into paragraphs. This one cannot: it has cards with covers, ratings
   and buttons, a short list under them, the critics' picks and the
   club's own book, and none of that can be typed into a textarea.

   So it is its own builder. It shares everything that makes an email
   look like Blurb -- the brand block, the header, the footer, esc() --
   and owns only the layout of the middle.

   WHAT IT DOES NOT DECIDE. Which books, which sentence, which subject:
   all of that arrives from netlify/lib/recommend.mjs. This file draws
   what it is given. That split is what makes the preview honest --
   tools/preview_rec_email.mjs calls this same function with the same
   data the daily send does, so what you look at is what goes out.

   Email HTML is not web HTML. Tables for layout, inline styles, 600px
   wide, no flexbox, no grid: Outlook renders through Word and will
   punish all of it. The one modern touch allowed is a <style> block
   with a media query for phones, which most clients honour and the
   rest simply ignore.
   =================================================================== */

import { esc } from "./club.mjs";
/* FOOTER_REASON comes from email.mjs rather than from reccopy.mjs so
   that this email and every other Blurb email say the same thing about
   consent, and so that changing it changes it everywhere. */
import { BLURB, FOOTER_REASON } from "./email.mjs";
import { REC, fill, ADDRESS_LINE } from "./reccopy.mjs";

/* ---------- where a book sends a reader ----------

   Goodreads: ratings, reviews and a blurb, which is what somebody
   deciding whether to read something actually wants. Blurb has no page
   per book to send them to instead.

   786 of the catalogue's 1,292 books carry a Goodreads id and link
   straight to the book. Everything newer than the dataset those ids
   came from -- which is most of this year's releases, which is most of
   what this email is about -- falls back to a search, and a search for
   a title plus an author lands correctly for anything that is not a
   single common word.

   EVERY LINK CARRIES WHY THE BOOK WAS CHOSEN. Brevo reports which URL
   a click came from and nothing else, so without this a click report
   says "somebody clicked a Goodreads link", which is true and useless.
   With it the report answers the question that matters: which KIND of
   reason makes people click. If "because you recommended X to the
   club" earns three times the clicks of "new in Crime & thriller",
   that is worth knowing before the next email is written.

   utm_ parameters because Goodreads ignores them, every analytics tool
   understands them, and they survive Brevo's click wrapper. */
export const CAMPAIGN = "rec";

export function goodreadsUrl(book, reasonKind) {
  const base = book.goodreadsId
    ? `https://www.goodreads.com/book/show/${encodeURIComponent(book.goodreadsId)}`
    : "https://www.goodreads.com/search?q="
      + encodeURIComponent(`${book.title || ""} ${book.author || ""}`.trim());

  const join = base.includes("?") ? "&" : "?";
  return base + join
    + "utm_source=blurb&utm_medium=email"
    + `&utm_campaign=${encodeURIComponent(CAMPAIGN)}`
    + `&utm_content=${encodeURIComponent(reasonKind || "unknown")}`
    + `&bk=${encodeURIComponent(book.id || "")}`;
}

/* ---------- covers ----------

   coverIdEn first. It is an English edition, found by
   tools/english_covers.py; coverId is whatever Open Library serves as
   the work's default cover, and for Raymond E. Feist's Magician that
   default is the German jacket -- a reader clicking through to an
   English book from a German cover is a small but real lie about what
   they are being sent.

   A book with no cover at all gets NO <img> rather than a broken one.
   An image that fails to load is worse than a row that never had one:
   the broken-image icon is the single most "this email is junk" thing
   an inbox can show. */
function coverUrl(book, size) {
  const id = book.coverIdEn || book.coverId;
  return id ? `https://covers.openlibrary.org/b/id/${encodeURIComponent(String(id))}-${size}.jpg` : "";
}

/* Alt text is the cover when images are off, which is how a good
   fraction of Outlook and Gmail users read every email they get. "Cover
   of Assassin's Fate" tells them there is a book here; alt="" tells
   them nothing, which is right for decoration and wrong for this. */
function coverImg(book, width, size, cls, B) {
  const src = coverUrl(book, size);
  if (src) {
    return `<img src="${esc(src)}" width="${width}" class="${cls}"
               alt="Cover of ${esc(book.title || "this book")}"
               style="display:block;border:0;width:${width}px;max-width:${width}px;
                      height:auto;border-radius:4px;">`;
  }

  /* No jacket anywhere, so the title stands in for one.

     Three books in the catalogue have no cover and all three are
     acclaimed books from the last eighteen months -- Days of Love and
     Rage, This Is Where the Serpent Lives, Death of an Ordinary Man.
     That is not a coincidence: "Picked by the critics this year" asks
     for the newest things, and Open Library is scanned by volunteers,
     so a book reaches a prize list months before it reaches a jacket.
     The row that most deserves to look finished was the one arriving
     half-dressed.

     Printing nothing was the old answer and it was the wrong one: the
     text column kept its place, so the row did not go ragged, but a
     book with a blank where every other book has a picture reads as a
     mistake rather than as a book.

     So it is a box with the title in it, the same stand-in the shelf
     on the website uses. A table cell and not a div, because Outlook
     renders through Word and a cell is the one element Word gives a
     background and a fixed height to without argument. 2:3, the
     proportion of every other jacket in the email, so nothing shifts.

     It needs no network and no API, which is the point: the three
     books that have no cover are exactly the books nobody else has a
     cover for either. */
  const height = Math.round(width * 1.5);
  const size14 = Math.max(9, Math.round(width / 7));
  return `<table width="${width}" cellpadding="0" cellspacing="0" border="0"
                 role="presentation" class="${cls}"
                 style="width:${width}px;max-width:${width}px;border-collapse:separate;">
            <tr><td height="${height}" align="center" valign="middle"
                    style="height:${height}px;background-color:#EEF1FA;border-radius:4px;
                           padding:6px;font-family:${B.font};font-size:${size14}px;
                           font-weight:800;line-height:1.25;color:${esc(B.inkDeep)};
                           text-align:center;">${esc(book.title || "A book")}</td></tr>
          </table>`;
}

/* ---------- the rating line ----------
   "4.24 from 65,873 ratings". The star is an entity rather than the
   character, because a raw glyph in an email that loses its charset
   header renders as mojibake and this one appears three times. */
function ratingLine(rating, B) {
  if (!rating) return "";
  return `<div style="font-family:${B.font};font-size:13px;color:#8A7F75;padding-top:4px;">`
       + `<span style="color:#C9A227;">&#9733;</span> `
       + `${esc(rating.value.toFixed(2))} from `
       + `${esc(Number(rating.votes).toLocaleString("en-GB"))} ratings</div>`;
}

/* ---------- one call to action ----------
   A table, because Outlook renders through Word and will not colour a
   padded anchor. */
function button(label, url, B, { small = false } = {}) {
  const pad = small ? "9px 16px" : "12px 22px";
  const size = small ? "13.5px" : "15px";
  return `
          <table cellpadding="0" cellspacing="0" border="0" role="presentation"
                 style="padding-top:${small ? 13 : 20}px;">
            <tr><td bgcolor="${esc(B.brandColor)}" style="border-radius:8px;">
              <a href="${esc(url)}"
                 style="display:inline-block;padding:${pad};font-family:${B.font};
                        font-size:${size};font-weight:bold;color:#ffffff;
                        text-decoration:none;">${esc(label)}</a>
            </td></tr>
          </table>`;
}

/* ---------- a section heading ----------
   Small, upper case, grey: the bottom half is a tail and should look
   like one. Three of them, identical, so they read as one list of
   lists rather than three competing sections. */
function heading(text, B) {
  return `
        <tr><td style="border-top:1px solid ${esc(B.rule)};padding:20px 0 0 0;
                 font-family:${B.font};font-size:12px;font-weight:800;
                 letter-spacing:.7px;text-transform:uppercase;color:#8A7F75;">
          ${esc(text)}
        </td></tr>`;
}

/* ---------- one line in the bottom half ----------
   Small cover, title, author, and whatever the book has to say for
   itself: a prize, the gem tag, or its rating. No hook and no button.
   These are one line each on purpose -- the cards above have the
   covers and the blurbs, and repeating all of that would bury them. */
function tailRow(item, B) {
  const url = goodreadsUrl(item, item.kind === "acclaim" ? "critics" : `more-${item.kind}`);
  const note = item.tag
    ? `<div style="font-family:${B.font};color:${esc(B.brandColor)};font-size:12px;
             font-weight:800;padding-top:3px;">${esc(item.tag)}</div>`
    : ratingLine(item.rating, B);

  return `
        <tr><td style="padding:14px 0 0 0;">
          <table width="100%" cellpadding="0" cellspacing="0" border="0" role="presentation">
            <tr>
              <td width="58" valign="top" style="padding:0 14px 0 0;">
                <a href="${esc(url)}">${coverImg(item, 44, "S", "tailcover", B)}</a>
              </td>
              <td valign="middle" style="font-family:${B.font};font-size:14px;
                       line-height:1.45;color:${esc(B.ink)};">
                <a href="${esc(url)}" style="color:${esc(B.inkDeep)};text-decoration:none;
                   font-weight:800;">${esc(item.title)}</a><span
                   style="color:#8A7F75;">&nbsp;&middot;&nbsp;${esc(item.author)}</span>
                ${note}
              </td>
            </tr>
          </table>
        </td></tr>`;
}

/* ---------- one of the three cards ---------- */
function card(bk, B) {
  const url = goodreadsUrl(bk, bk.reasonKind);
  const cover = coverImg(bk, 88, "M", "cardcover", B);

  /* The reason, in Blurb's yellow. It is the one flourish the website
     has and the one line on the card that is about the READER rather
     than about the book, which is the same thing the yellow marks on
     the site. Clients that drop the background still show readable
     dark text on white.

     Dropped entirely when the opening sentence already said it.

     No highlight behind it. It was Blurb's yellow, the one flourish
     the website has, and on a card it did not read as emphasis -- it
     read as a sticker. A sentence wrapping inside a coloured box drew
     the eye to the box; the line is doing its work when the eye goes
     to the words and then straight on to the hook underneath.

     So it is the logo blue, bold, at 12.5px, which is what the "less
     read, worth it" tag in the tail already is. Two lines doing the
     same job -- saying why this book, to this reader -- now look the
     same in both halves of the email. */
  const why = (!bk.echoesOpening && bk.reason)
    ? `<div style="font-family:${B.font};font-size:12.5px;font-weight:800;
               line-height:1.5;color:${esc(B.brandColor)};padding-top:8px;">${
         esc(bk.reason)}</div>`
    : "";

  return `
      <tr><td style="padding:0 0 12px 0;">
        <table width="100%" cellpadding="0" cellspacing="0" border="0" role="presentation"
               style="border:1px solid ${esc(B.rule)};border-radius:10px;background:#ffffff;">
          <tr>
            <td width="104" valign="top" style="padding:16px 0 16px 16px;">
              <a href="${esc(url)}">${cover}</a>
            </td>
            <td valign="top" style="padding:16px 16px 18px 14px;
                     font-family:${B.font};color:${esc(B.ink)};">

              <div style="font-size:16px;font-weight:800;line-height:1.3;">
                <a href="${esc(url)}" style="color:${esc(B.inkDeep)};
                   text-decoration:none;">${esc(bk.title)}</a>
              </div>
              <div style="font-size:13.5px;color:#8A7F75;padding-top:3px;">${esc(bk.author)}${
                bk.year ? ` &middot; ${esc(String(bk.year))}` : ""}</div>

              ${ratingLine(bk.rating, B)}
              ${why}
              ${bk.hook ? `<div style="font-size:13.5px;line-height:1.55;
                       color:${esc(B.body)};padding-top:9px;">${esc(bk.hook)}</div>` : ""}

              ${button(REC.button, url, B, { small: true })}
            </td>
          </tr>
        </table>
      </td></tr>`;
}

/* ===================================================================
   SUBJECT AND PREVIEW LINE

   Both out of the lead signal, so the inbox and the first line of the
   email tell the same story. Exported on their own because the sender
   needs the subject before it needs the HTML -- and because a bad
   subject line is the one fault in this email that a preview of the
   body would never show.
   =================================================================== */
export function subjectFor(lead, firstName) {
  const newBook = lead && lead.kind === "statedAuthorNew";
  const v = { author: (lead && lead.author) || "", first: firstName || "" };

  if (!v.author) {
    /* No author to name. Two different readers end up here and they
       want two different subjects.

       One ticked genres and named nobody, which is a perfectly good
       reader card -- it just is not an author-shaped one. They get a
       subject about the shelf the books came off, which is the true
       thing we know about them. */
    const genre = (lead && lead.genre) || "";
    if (genre) {
      return fill(firstName ? REC.subject.genre : REC.subject.genreNoName,
                  { genre, first: firstName || "" });
    }
    /* The other told us nothing we could read at all, so the flat one
       is the honest one. */
    return "Books handpicked for you";
  }
  if (!firstName) {
    return fill(newBook ? REC.subject.newBookNoName : REC.subject.similarNoName, v);
  }
  return fill(newBook ? REC.subject.newBook : REC.subject.similar, v);
}

export function preheaderFor(lead, cards) {
  const lead1 = cards && cards[0];
  if (!lead1) return "";
  const others = cards.length - 1;
  const v = { title: lead1.title, count: others };

  if (others <= 0) return fill(REC.preheader.only, v);
  if (others === 1) return fill(REC.preheader.one, v);
  return fill((lead && lead.kind === "statedAuthorNew")
    ? REC.preheader.newBook : REC.preheader.similar, v);
}

/* The sentence under the greeting. One, and only one. */
export function openingFor(lead) {
  if (!lead) return REC.opening.club;
  const sentence = REC.opening[lead.kind];
  if (!sentence) return REC.opening.club;
  return fill(sentence, { author: lead.author || "", title: lead.title || "" });
}

/* ===================================================================
   THE EMAIL
   =================================================================== */

/**
 * @param {object} pack      what packageFor() returned
 * @param {object} opts
 * @param {string} opts.firstName  their first name, or "" for none
 * @param {string} opts.unsubUrl   the signed one-click unsubscribe
 * @param {object} [opts.club]     { title, author, coverId, voteOpen }
 * @returns {{subject:string, preheader:string, html:string}}
 */
export function buildRecEmail(pack, { firstName = "", unsubUrl = "", club = null } = {}) {
  const B = BLURB;
  const cards = (pack && pack.cards) || [];
  const lead = (pack && pack.lead) || null;

  const subject = subjectFor(lead, firstName);
  const preheader = preheaderFor(lead, cards);
  const greeting = firstName
    ? fill(REC.greeting, { first: firstName })
    : REC.greetingNone;

  const alsoRead = (pack && pack.alsoRead) || [];
  const critics = (pack && pack.critics) || [];
  const genre = (pack && pack.genre) || "";

  /* The postal line. While the copy file still says ADDRESS_LINE, the
     footer prints Blurb's origin as it always has -- shipping the word
     ADDRESS_LINE to a reader would be worse than the placeholder not
     being filled in yet. */
  const address = (ADDRESS_LINE && ADDRESS_LINE !== "ADDRESS_LINE")
    ? ADDRESS_LINE : BLURB.origin;

  /* The home page, because that is where the ballot is. NOT "#vote":
     the site routes on the hash and there is no such route, so a reader
     clicking it would land on a page the router does not recognise. */
  const clubUrl = `${B.siteUrl}/#home`;

  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(subject)}</title>
<style>
  @import url('${B.webfont}');
  /* The one modern thing email clients mostly agree on. Everything
     below degrades to the 600px layout, which still reads on a phone;
     this just makes it read well. */
  @media only screen and (max-width:620px){
    .container{width:100% !important;}
    .pad{padding-left:14px !important;padding-right:14px !important;}
    .cardcover{width:68px !important;max-width:68px !important;}
    .tailcover{width:38px !important;max-width:38px !important;}
  }
</style>
</head>
<body style="margin:0;padding:0;background:${esc(B.paper)};">

<!-- The grey line an inbox shows after the subject. Hidden inside the
     email itself, which is why it is not a paragraph. -->
<div style="display:none;max-height:0;overflow:hidden;opacity:0;">${esc(preheader)}</div>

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

    <!-- greeting and the one opening line -->
    <tr><td class="pad" style="padding:28px 24px 2px 24px;font-family:${B.font};">
      <div style="font-size:24px;font-weight:800;color:${esc(B.inkDeep)};">${esc(greeting)}</div>
      <div style="font-size:15px;line-height:1.65;color:${esc(B.body)};padding-top:10px;">
        ${esc(openingFor(lead))}
      </div>
    </td></tr>

    <!-- the three cards -->
    <tr><td class="pad" style="padding:18px 24px 0 24px;">
      <table width="100%" cellpadding="0" cellspacing="0" border="0" role="presentation">
        ${cards.map((bk) => card(bk, B)).join("")}
      </table>
    </td></tr>
${alsoRead.length ? `
    <!-- a few more on the same shelf, by writers not already named -->
    <tr><td class="pad" style="padding:6px 24px 0 24px;">
      <table width="100%" cellpadding="0" cellspacing="0" border="0" role="presentation">
        ${heading(fill(REC.more, { genre }), B)}
        ${alsoRead.map((item) => tailRow(item, B)).join("")}
      </table>
    </td></tr>` : ""}
${critics.length ? `
    <!-- what somebody whose job is reading picked this year -->
    <tr><td class="pad" style="padding:14px 24px 0 24px;">
      <table width="100%" cellpadding="0" cellspacing="0" border="0" role="presentation">
        ${heading(REC.critics, B)}
        ${critics.map((item) => tailRow(item, B)).join("")}
      </table>
    </td></tr>` : ""}
${club && club.title ? `
    <!-- what the club itself is reading, off the website's own front page -->
    <tr><td class="pad" style="padding:14px 24px 0 24px;">
      <table width="100%" cellpadding="0" cellspacing="0" border="0" role="presentation">
        ${heading(REC.clubNow, B)}
        <tr><td style="padding:14px 0 0 0;">
          <table width="100%" cellpadding="0" cellspacing="0" border="0" role="presentation">
            <tr>
              ${club.coverId ? `<td width="74" valign="top" style="padding:0 14px 0 0;">
                <a href="${esc(B.siteUrl)}">${coverImg(club, 60, "M", "tailcover", B)}</a>
              </td>` : ""}
              <td valign="top" style="font-family:${B.font};font-size:14px;
                       line-height:1.45;color:${esc(B.ink)};">
                <a href="${esc(B.siteUrl)}" style="color:${esc(B.inkDeep)};
                   text-decoration:none;font-weight:800;">${esc(club.title)}</a><span
                   style="color:#8A7F75;">&nbsp;&middot;&nbsp;${esc(club.author || "")}</span>
                ${club.voteOpen ? `<div style="font-size:13.5px;color:${esc(B.body)};
                         padding-top:5px;">${esc(REC.clubVote)}</div>
                     ${button(REC.clubVoteButton, clubUrl, B, { small: true })}` : ""}
              </td>
            </tr>
          </table>
        </td></tr>
      </table>
    </td></tr>` : ""}

    <!-- closing -->
    <tr><td class="pad" style="padding:22px 24px 28px 24px;font-family:${B.font};
             font-size:15px;line-height:1.65;color:${esc(B.body)};">
      <div style="border-top:1px solid ${esc(B.rule)};padding-top:20px;">${esc(REC.closing)}</div>
      <div style="padding-top:16px;color:${esc(B.inkDeep)};font-weight:800;">${
        esc(REC.signoff).replace(/\n/g, "<br>")}</div>
    </td></tr>

    <tr><td bgcolor="${esc(B.footerTint)}" class="pad" style="padding:18px 24px;
             font-family:${B.font};font-size:12px;line-height:1.6;color:#8A7F75;
             border-top:1px solid ${esc(B.rule)};">
      <div><strong style="color:${esc(B.body)};">${esc(B.name)}</strong></div>
      <div>${esc(address)}</div>
      <div style="padding-top:9px;">
        ${esc(FOOTER_REASON.recommend)}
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

  return { subject, preheader, html };
}
