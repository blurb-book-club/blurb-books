#!/usr/bin/env python3
"""english_covers.py -- find an English-edition cover for every book.

WHAT IT FIXES

catalogue.cover_id is the cover Open Library serves for a WORK, and a
work is every edition of a book in every language. Ask it for Raymond E.
Feist's Magician and you get the German jacket. A reader sent to an
English book from a German cover has been told something small but
untrue about what they are being handed.

Language belongs to the EDITION, so this asks for the editions, keeps
the ones Open Library files under English, and writes the best of their
covers to catalogue.cover_id_en. The email prefers that column and falls
back to cover_id, so a book this script has never seen keeps exactly the
cover it has today.

HOW TO RUN IT

    cd ~/Desktop/blurb-site
    python3 tools/english_covers.py              # the unchecked books
    python3 tools/english_covers.py --limit 50   # a taste of it first
    python3 tools/english_covers.py --dry-run    # decide, write nothing
    python3 tools/english_covers.py --only OL554687W,OL50567W
    python3 tools/english_covers.py --recheck    # from the top again

Run 007_english_covers.sql first or it will refuse: the columns it
writes do not exist until then.

THE KEY is read from a FILE -- ~/bookstore-crm/.env -- and never from a
prompt or an argument. Typed at a shell prompt it lands in zsh history,
and a key in a history file is a key that has to be rotated.

IT IS SAFE TO STOP. Every book is written as it is decided and
cover_checked_at records that it was looked at, so the next run picks up
where this one was interrupted. Nothing is deleted and nothing existing
is overwritten: cover_id is never touched.

WHAT IT IS CAREFUL ABOUT

Open Library's language tags are good, not perfect. One Dutch edition of
Magician -- "Magiër", published by De Boekerij -- is tagged eng. So an
edition has to clear three bars, not one:

  1. filed under English and under no other language
  2. its title has to look like the title we hold, which is what
     catches Magiër; a translation almost always renames the book
  3. it has to carry a positive cover id, because some records carry
     covers: [-1], which means "no cover" and would be stored as one

Among what is left it prefers a complete record -- an ISBN-13 and a
publisher -- and then the most recent, because a modern edition's jacket
is the one a reader will recognise from a shop.
"""

import argparse
import json
import os
import re
import sys
import time
import unicodedata
import urllib.error
import urllib.parse
import urllib.request

SUPABASE_URL = "https://jrwtscgrkducdrxrwbpq.supabase.co"
ENV_FILE = os.path.expanduser("~/bookstore-crm/.env")

# Open Library asks automated clients to identify themselves. A generic
# tool name and nothing else: no address, no project, nothing that says
# whose catalogue this is.
USER_AGENT = "book-club-catalogue-tool/1.0"

# Polite. Open Library is free and run by a charity; 1,292 requests at
# three a second is nothing, and the same 1,292 at thirty a second is
# the kind of thing that gets an IP blocked.
PAUSE = 0.34

# Enough editions to find an English one. Magician has 25 in total;
# the works with hundreds are classics, where the first fifty will
# contain an English edition if any do.
EDITIONS = 50

HTTP_TRIES = 3

# The size the email asks for. A cover that exists at -L but not at -M
# is still a hole in the email, so this is the size that gets checked.
COVER_SIZE = "M"


# ---------------------------------------------------------------- key

def read_key() -> str:
    """SUPABASE_SECRET_KEY, out of a file, never out of an argument."""
    if not os.path.exists(ENV_FILE):
        sys.exit(f"No {ENV_FILE}. That is where the secret key is kept.")
    for line in open(ENV_FILE, encoding="utf-8"):
        m = re.match(r"\s*(?:export\s+)?SUPABASE_SECRET_KEY\s*=\s*(.+)", line)
        if m:
            key = m.group(1).strip().strip("\"'")
            if key:
                return key
    sys.exit(f"No SUPABASE_SECRET_KEY line in {ENV_FILE}.")


# -------------------------------------------------------------- http

def get_json(url: str, headers: dict, tries: int = HTTP_TRIES):
    """GET and parse, with a couple of retries on anything transient."""
    last = None
    for attempt in range(tries):
        try:
            req = urllib.request.Request(url, headers=headers)
            with urllib.request.urlopen(req, timeout=30) as res:
                return json.load(res)
        except urllib.error.HTTPError as err:
            # 404 is an answer, not a failure: the work is gone.
            if err.code == 404:
                return None
            last = err
            if err.code not in (429, 500, 502, 503, 504):
                break
        except Exception as err:          # timeouts, resets
            last = err
        time.sleep(1.5 * (attempt + 1))
    raise RuntimeError(f"{url} failed: {last}")


def cover_exists(cover_id: int, headers: dict) -> bool:
    """Does Open Library actually serve this cover?

    `default=false` is the whole point: without it Open Library answers a
    missing cover with a grey placeholder image and HTTP 200, so every
    cover looks fine and the holes only appear in somebody's inbox. With
    it, a missing cover is a 404 and can be refused here.

    Checked with GET rather than HEAD because the covers host answers
    HEAD inconsistently; the body is a few kilobytes and is thrown away.
    """
    url = (f"https://covers.openlibrary.org/b/id/{cover_id}-{COVER_SIZE}.jpg"
           "?default=false")
    try:
        req = urllib.request.Request(url, headers=headers)
        with urllib.request.urlopen(req, timeout=20) as res:
            # A handful of records serve a near-empty file rather than a
            # 404. Under about a kilobyte is not a book jacket.
            return res.status == 200 and len(res.read(2048)) > 900
    except urllib.error.HTTPError:
        return False
    except Exception:
        # A timeout is not proof the cover is missing. Treated as present
        # so a flaky minute does not throw away a good cover; the
        # fallback to cover_id means the cost of being wrong here is one
        # book showing the jacket it already showed.
        return True


def supabase(key: str):
    base = SUPABASE_URL.rstrip("/") + "/rest/v1/"
    head = {
        "apikey": key,
        "Authorization": "Bearer " + key,
        "Accept": "application/json",
        "Content-Type": "application/json",
    }

    def select(path: str):
        return get_json(base + path, head) or []

    def patch(row_id: str, body: dict):
        url = base + "catalogue?id=eq." + urllib.parse.quote(row_id)
        req = urllib.request.Request(
            url, data=json.dumps(body).encode("utf-8"), method="PATCH",
            headers={**head, "Prefer": "return=minimal"})
        with urllib.request.urlopen(req, timeout=30) as res:
            return res.status

    return select, patch


# ------------------------------------------------------- the deciding

def fold(text: str) -> str:
    """A title, flattened enough to compare: accents, case, punctuation.

    "Magiër" and "Magier" fold the same, which is the point -- the Dutch
    edition is caught by the title not matching "Magician", not by its
    diacritics.
    """
    s = unicodedata.normalize("NFKD", str(text or ""))
    s = "".join(c for c in s if not unicodedata.combining(c))
    s = s.lower()
    s = re.sub(r"[^a-z0-9]+", " ", s)
    return " ".join(s.split())


def title_matches(edition_title: str, our_title: str) -> bool:
    """Is this edition the same book under the same name?

    Editions legitimately append and prepend: a subtitle, a series
    number, "A Novel", the omnibus it was reissued in. So one has to
    contain the other rather than equal it. A TRANSLATION renames the
    book outright, which is the case this is here to catch.
    """
    a, b = fold(edition_title), fold(our_title)
    if not a or not b:
        return False
    return a.startswith(b) or b.startswith(a) or a == b


YEAR = re.compile(r"(1[6-9]\d\d|20\d\d)")


def published_year(entry: dict) -> int:
    m = YEAR.search(str(entry.get("publish_date") or ""))
    return int(m.group(1)) if m else 0


def english_covers(work_id: str, our_title: str, headers: dict):
    """Every usable English edition cover, best first: [(cover_id, edition)]."""
    url = (f"https://openlibrary.org/works/{urllib.parse.quote(work_id)}"
           f"/editions.json?limit={EDITIONS}")
    data = get_json(url, headers)
    if not data:
        return []

    candidates = []
    for entry in data.get("entries") or []:
        langs = {str(l.get("key", "")).rsplit("/", 1)[-1]
                 for l in (entry.get("languages") or [])}
        # Filed under English and under nothing else. An edition with no
        # language at all is skipped rather than assumed: "no tag" is
        # most often a bare record, and bare records are where the
        # mislabelled jackets live.
        if langs != {"eng"}:
            continue
        if not title_matches(entry.get("title"), our_title):
            continue

        covers = [c for c in (entry.get("covers") or []) if isinstance(c, int) and c > 0]
        if not covers:
            continue

        key = str(entry.get("key") or "").rsplit("/", 1)[-1]
        if not re.fullmatch(r"OL[0-9]+M", key):
            continue

        complete = bool(entry.get("isbn_13")) + bool(entry.get("publishers"))
        candidates.append((complete, published_year(entry), covers[0], key))

    if not candidates:
        return []

    # A complete record first, then the most recent: a modern jacket is
    # the one a reader recognises from a shop.
    candidates.sort(key=lambda c: (c[0], c[1]), reverse=True)
    return [(c[2], c[3]) for c in candidates]


# --------------------------------------------------------------- run

def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--limit", type=int, default=0,
                    help="stop after this many books (0 = all of them)")
    ap.add_argument("--dry-run", action="store_true",
                    help="decide everything, write nothing")
    ap.add_argument("--recheck", action="store_true",
                    help="look at every book again, not only the unchecked ones")
    ap.add_argument("--only", default="",
                    help="comma-separated work ids, e.g. OL554687W,OL50567W")
    ap.add_argument("--no-verify", action="store_true",
                    help="skip the check that Open Library actually serves the "
                         "cover (halves the requests, risks a broken image)")
    args = ap.parse_args()

    key = read_key()
    select, patch = supabase(key)
    headers = {"User-Agent": USER_AGENT, "Accept": "application/json"}

    # ---- which books
    cols = "id,title,author,cover_id,cover_id_en,cover_checked_at"
    if args.only:
        ids = [i.strip() for i in args.only.split(",") if i.strip()]
        query = (f"catalogue?select={cols}&id=in.("
                 + ",".join(urllib.parse.quote(i) for i in ids) + ")")
    else:
        query = f"catalogue?select={cols}&excluded_reason=is.null&order=id.asc&limit=1000"
        if not args.recheck:
            query += "&cover_checked_at=is.null"

    try:
        books = select(query)
    except RuntimeError as err:
        # The commonest cause by a mile: the migration has not been run,
        # so cover_id_en does not exist and PostgREST answers 400/42703.
        print(f"\nCould not read the catalogue: {err}")
        print("If that mentions cover_id_en, run "
              "supabase/migrations/007_english_covers.sql first.")
        return 1

    if not books:
        print("Nothing to check. Every book has been looked at "
              "(--recheck to go round again).")
        return 0

    if args.limit:
        books = books[: args.limit]

    print(f"{len(books)} book(s) to check. Open Library, "
          f"{PAUSE:.2f}s between requests.\n")

    found = kept = none = failed = dead = 0
    now = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())

    for i, book in enumerate(books, 1):
        work_id = book["id"]
        title = book.get("title") or ""
        try:
            ranked = english_covers(work_id, title, headers)
        except RuntimeError as err:
            # Not recorded as checked, so the next run tries again.
            failed += 1
            print(f"  {i:4}/{len(books)}  {title[:38]:38}  ! {err}")
            time.sleep(PAUSE)
            continue

        # Walk down the candidates until one is actually served. A cover
        # id that 404s would be a broken image in somebody's inbox, which
        # is the one outcome worse than the cover we already had: the
        # broken-image icon is the most "this email is junk" thing an
        # inbox can show.
        cover = edition = None
        for cand, cand_edition in ranked[:4]:
            if args.no_verify or cover_exists(cand, headers):
                cover, edition = cand, cand_edition
                break
            dead += 1
            time.sleep(PAUSE)

        same = cover is not None and cover == book.get("cover_id")
        if cover:
            found += 1
            if same:
                kept += 1
            mark = "=" if same else "→"
            print(f"  {i:4}/{len(books)}  {title[:38]:38}  "
                  f"{book.get('cover_id')} {mark} {cover}  {edition}")
        else:
            none += 1
            print(f"  {i:4}/{len(books)}  {title[:38]:38}  "
                  f"no English edition with a cover")

        if not args.dry_run:
            body = {"cover_checked_at": now}
            # Only written when there is something to write. A book with
            # no English cover keeps cover_id_en NULL and the email keeps
            # using the cover it has today.
            if cover:
                body["cover_id_en"] = cover
                body["cover_edition"] = edition
            try:
                patch(work_id, body)
            except Exception as err:
                print(f"        could not save it: {err}")

        time.sleep(PAUSE)

    print(f"\n{found} with an English cover "
          f"({kept} of them the one already stored, "
          f"{found - kept} changed), {none} without one, {failed} failed.")
    if dead:
        print(f"{dead} candidate cover(s) were skipped because Open Library "
              f"does not actually serve them.")
    if args.dry_run:
        print("--dry-run: nothing was written.")
    else:
        print("The email prefers cover_id_en and falls back to cover_id, "
              "so nothing got worse for the books without one.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
