#!/usr/bin/env python3
"""push_audience.py -- who a book is for, confirmed against its length.

WHAT IT FIXES

Stefan's reader card says Fantasy & sci-fi. The engine's third pick was
Skippyjon Jones, a picture book about a Siamese kitten who thinks he is
a chihuahua. Nothing scored it wrongly: it is filed under Fantasy &
sci-fi, it is well rated, people have read it, and every test the engine
applies asks whether a book is any good -- not who it is for.

WHY IT DOES NOT SIMPLY COPY THE CRM'S ANSWER

~/bookstore-crm's clean_catalogue.py calls 130 of these books
"children", and only about twenty-five of them are. The other hundred
are young adult and adult novels that happen to carry a juvenile subject
tag somewhere in Open Library:

    Harry Potter and the Order of the Phoenix   870pp
    Breaking Dawn                               756pp
    Six of Crows                                512pp
    A Court of Thorns and Roses                 451pp
    The Sunlit Man                              400pp   <- adult Sanderson
    Dragonflight                                309pp   <- adult SF, 1968
    The Tell-Tale Heart                          30pp   <- Poe

Holding those back would hide them from exactly the readers who want
them, which is a worse email than one picture book in a tail list.

SO LENGTH DECIDES. A picture book is short and nothing else is: across
the 130, nothing at all falls between 63 and 92 pages.

    The Gruffalo              32pp        Charlotte's Web     184pp
    Brown Bear, Brown Bear    28pp        Coraline            176pp
    The Cat in the Hat        63pp        Fantastic Mr Fox     96pp

The CRM's answer is treated as a CANDIDATE and Open Library's median
page count confirms it. Inside the window -> 'children', held back.
Outside it -> 'ya', which Blurb still recommends, because Blurb's
thirteen genres do not distinguish young adult from adult and several
members plainly read it. A picture book is a different claim: nobody
filling in a reader card means one.

HOW TO RUN IT

    cd ~/Desktop/blurb-site
    python3 tools/push_audience.py --dry-run     # read the two lists
    python3 tools/push_audience.py

Run supabase/migrations/008_who_a_book_is_for.sql first or it will
refuse: the column does not exist until then. It takes a few minutes --
one Open Library request per candidate, politely spaced.

THE KEY comes from ~/bookstore-crm/.env, read as a FILE, never from a
prompt or an argument: typed at a shell prompt it lands in zsh history,
and a key in a history file is a key that has to be rotated.

IT WRITES ONE COLUMN. Nothing is deleted, no row is created, and
catalogue.audience is the only field touched. Undoing the lot is
    update public.catalogue set audience = null;
"""

import argparse
import json
import os
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

SUPABASE_URL = "https://jrwtscgrkducdrxrwbpq.supabase.co"
ENV_FILE = os.path.expanduser("~/bookstore-crm/.env")
BOOKS_FILE = os.path.expanduser("~/bookstore-crm/data/books.json")

KNOWN = {"children", "ya"}

# Open Library asks automated clients to identify themselves. A generic
# tool name and nothing else -- nothing that says whose catalogue this is.
USER_AGENT = "book-club-catalogue-tool/1.0"

PAUSE = 0.22          # polite; Open Library is free and run by a charity

# The window a picture book's length falls in. 20 at the bottom because a
# page count of 1 is bad data rather than a short book -- Time Travelling
# with a Hamster is recorded as 1pp and is a 288-page novel. 70 at the top
# because the longest genuine one here is The Cat in the Hat at 63, and 80
# is a Romeo and Juliet study edition.
PICTURE_MIN = 20
PICTURE_MAX = 70

# Three books that sit inside the window and are not picture books. Named
# with the reason rather than filtered by a cleverer rule, because three
# exceptions written down are honest and a rule tuned until they
# disappear is a rule that will mis-sort the next thing it meets.
NOT_PICTURE_BOOKS = {
    "OL41059W":    "The Tell-Tale Heart -- Poe, a short story",
    "OL832176W":   "Romeo and Juliet -- a study edition of a play",
    "OL17807435W": "Time Travelling with a Hamster -- recorded as 1pp; "
                   "it is a 288-page novel",
}


def median_pages(work_id: str) -> "int | None":
    """Open Library's median page count across a work's editions.

    None means it does not know, which happens for about two books in a
    hundred and is treated as "not a picture book": a book nobody has
    measured is far more likely to be a novel than a 32-page jacket, and
    the cost of being wrong is one short book staying recommendable.
    """
    url = ("https://openlibrary.org/search.json?q=key:/works/"
           + urllib.parse.quote(work_id)
           + "&fields=number_of_pages_median&limit=1")
    for attempt in range(3):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
            with urllib.request.urlopen(req, timeout=25) as res:
                docs = json.load(res).get("docs") or []
                return docs[0].get("number_of_pages_median") if docs else None
        except Exception:
            time.sleep(1.0 * (attempt + 1))
    return None


def read_key() -> str:
    if not os.path.exists(ENV_FILE):
        sys.exit(f"No {ENV_FILE}. That is where the secret key is kept.")
    for line in open(ENV_FILE, encoding="utf-8"):
        m = re.match(r"\s*(?:export\s+)?SUPABASE_SECRET_KEY\s*=\s*(.+)", line)
        if m and m.group(1).strip().strip("\"'"):
            return m.group(1).strip().strip("\"'")
    sys.exit(f"No SUPABASE_SECRET_KEY line in {ENV_FILE}.")


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--dry-run", action="store_true",
                    help="print every book it would mark, write nothing")
    args = ap.parse_args()

    if not os.path.exists(BOOKS_FILE):
        sys.exit(f"No {BOOKS_FILE}. That is the CRM's catalogue, which holds "
                 f"the classification; this script only copies it.")

    data = json.load(open(BOOKS_FILE, encoding="utf-8"))
    crm = data["books"] if isinstance(data, dict) else data

    candidates = {}
    odd = []
    for b in crm:
        value = b.get("audience")
        if not value:
            continue
        # A value the migration's constraint would reject is reported
        # rather than sent: a 400 from PostgREST halfway through a run
        # is a worse way to find out.
        if value not in KNOWN:
            odd.append((b.get("id"), b.get("title"), value))
            continue
        candidates[b["id"]] = (value, b.get("title") or "")

    if odd:
        print(f"{len(odd)} book(s) carry an audience this schema does not know; "
              f"they are skipped:")
        for bid, title, value in odd[:10]:
            print(f"  {bid}  {title}  -> {value!r}")
        print()

    key = read_key()
    head = {"apikey": key, "Authorization": "Bearer " + key,
            "Accept": "application/json", "Content-Type": "application/json"}
    base = SUPABASE_URL.rstrip("/") + "/rest/v1/"

    def get(path):
        req = urllib.request.Request(base + path, headers=head)
        with urllib.request.urlopen(req, timeout=30) as res:
            return json.load(res)

    # The whole table, paged: PostgREST caps a response at 1,000 rows and
    # says nothing about it, which is how you silently update two thirds
    # of a catalogue and believe you did all of it.
    try:
        rows = []
        page = 0
        while page < 20:
            got = get("catalogue?select=id,title,audience&order=id.asc"
                      f"&limit=1000&offset={page * 1000}")
            rows += got
            if len(got) < 1000:
                break
            page += 1
    except urllib.error.HTTPError as err:
        body = err.read().decode("utf-8", "replace")[:300]
        print(f"Could not read the catalogue: {err} {body}")
        if "audience" in body:
            print("\nRun supabase/migrations/008_who_a_book_is_for.sql first.")
        return 1

    here = {r["id"]: r for r in rows}
    mine = {bid: v for bid, v in candidates.items() if bid in here}
    print(f"{len(here)} books in Blurb's catalogue, "
          f"{len(candidates)} classified in the CRM's, {len(mine)} of those here.")

    missing = len(candidates) - len(mine)
    if missing:
        print(f"{missing} classified book(s) are not in Blurb's catalogue at all; "
              f"nothing to do for those.")

    # ---- confirm every 'children' candidate against its length
    kids = sorted([b for b, (v, _t) in mine.items() if v == "children"])
    print(f"\nChecking {len(kids)} children's candidate(s) against Open Library's "
          f"page counts. A few minutes.\n")

    verdict = {}
    for i, bid in enumerate(kids, 1):
        title = mine[bid][1]
        if bid in NOT_PICTURE_BOOKS:
            verdict[bid] = ("ya", f"named exception: {NOT_PICTURE_BOOKS[bid]}")
        else:
            pages = median_pages(bid)
            if pages is None:
                verdict[bid] = ("ya", "Open Library has no page count")
            elif PICTURE_MIN <= pages <= PICTURE_MAX:
                verdict[bid] = ("children", f"{pages}pp")
            else:
                verdict[bid] = ("ya", f"{pages}pp -- too long for a picture book")
            time.sleep(PAUSE)
        if i % 20 == 0:
            print(f"  ...{i} of {len(kids)}")

    # Everything the CRM called 'ya' stays 'ya'; it was never the problem.
    for bid, (value, _title) in mine.items():
        if value == "ya":
            verdict[bid] = ("ya", "the CRM's own classification")

    held = sorted([(mine[b][1], verdict[b][1]) for b in verdict
                   if verdict[b][0] == "children"])
    freed = sorted([(mine[b][1], verdict[b][1]) for b in verdict
                    if verdict[b][0] == "ya" and mine[b][0] == "children"])

    print(f"\n---- HELD BACK: {len(held)} picture book(s) ----")
    for title, why in held:
        print(f"  {title[:52]:54}  {why}")

    print(f"\n---- STILL RECOMMENDED: {len(freed)} the CRM called children ----")
    for title, why in sorted(freed, key=lambda t: t[0]):
        print(f"  {title[:52]:54}  {why}")

    todo = []
    for bid, (value, _why) in verdict.items():
        if here[bid].get("audience") == value:
            continue                       # already right
        todo.append((bid, mine[bid][1], value))

    if not todo:
        print("\nNothing to change.")
        return 0

    print(f"\n{len(todo)} book(s) to write "
          f"({sum(1 for t in todo if t[2] == 'children')} children, "
          f"{sum(1 for t in todo if t[2] == 'ya')} ya).")

    if args.dry_run:
        print("\n--dry-run: nothing was written.")
        return 0

    print()
    done = 0
    for bid, title, value in todo:
        url = base + "catalogue?id=eq." + urllib.parse.quote(bid)
        req = urllib.request.Request(
            url, data=json.dumps({"audience": value}).encode("utf-8"),
            method="PATCH", headers={**head, "Prefer": "return=minimal"})
        try:
            with urllib.request.urlopen(req, timeout=30):
                done += 1
        except Exception as err:
            print(f"  could not mark {title}: {err}")

    print(f"{done} of {len(todo)} marked.")
    print("netlify/lib/catalogue.mjs stops loading the children's ones; "
          "'ya' is still recommended.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
