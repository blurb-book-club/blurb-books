# Blurb Bookclub

The website served at **https://blurb-books.com**.

Plain HTML and CSS. There is no build step: the files in this repository
are exactly the files the site serves.

| File | What it is |
|---|---|
| `index.html` | The site |
| `style.css`, `app.js` | Its stylesheet and its one script |
| `supabase-config.js` | The Supabase project URL and publishable key. Not secret -- every visitor downloads it |
| `coming-soon.html` | The page that used to be the front door, kept for a rollback |
| `thanks.html` | Where the coming-soon sign-up form lands after a submission |
| `404.html` | Shown for an address that does not exist |
| `logo.png` | The round BLURB logo |
| `admin/` | The email console. See `admin/README.md` |

The site lived at `/preview/` while it was being built. That address now
redirects to `/`.

## How to change something

You do not need anything installed. Everything below happens in the browser.

1. Open the file you want to change and click the pencil icon.
2. Make the edit.
3. Click **Commit changes** and choose **Create a new branch and start a
   pull request**. Pushing straight to `main` is blocked on purpose.
4. Netlify builds a **deploy preview** and posts the link on the pull
   request: a complete copy of the site with your change, on its own
   address. Open it and check your edit.
5. Stefan reviews and merges. The change is live on blurb-books.com about
   a minute later.

For a bigger edit, press `.` on this repository to open it in a full
editor in the browser.

## The waiting list

`coming-soon.html` holds a Netlify form named `notify`. Addresses collected
by it appear under **Forms** in the Netlify project — **in Netlify, not in
Supabase**, which is why the console cannot address them directly: they are
exported once and pasted into the console's **waiting list** audience.

The page is no longer linked from anywhere, but it stays in the repository
for two reasons: Netlify only keeps detecting the form while the HTML that
declares it is published, and if the site ever has to go back behind a
coming-soon page, it is a one-line change rather than a rewrite.

If you edit that form, keep the hidden `form-name` field and the honeypot
field — without them Netlify stops recording sign-ups.

## If something goes wrong

In Netlify, open **Deploys**, pick the last good one and click
**Publish deploy**. The site reverts in seconds.
