#!/usr/bin/env python3
"""push_audience.py -- copy "who a book is for" from the CRM's catalogue.

WHAT IT FIXES

Stefan's reader card says Fantasy & sci-fi. The engine's third pick was
Skippyjon Jones, a picture book about a Siamese kitten who thinks he is
a chihuahua. Nothing scored it wrongly: it is filed under Fantasy &
sci-fi, it is well rated, people have read it, and every test the engine
applies asks whether a book is any good -- not who it is for.

~/bookstore-crm already worked this out, in tools/clean_catalogue.py,
which separates children's books from classics by AGE rather than by
subject tags or popularity. This copies the answers across by work id
and writes nothing else.

HOW TO RUN IT

    cd ~/Desktop/blurb-site
    python3 tools/push_audience.py --dry-run     # see the list first
    python3 tools/push_audience.py

Run supabase/migrations/008_who_a_book_is_for.sql first or it will
refuse: the column does not exist until then.

THE KEY comes from ~/bookstore-crm/.env, read as a FILE, never from a
prompt or an argument -- typed at a shell prompt it lands in zsh
history, and a key in a history file is a key that has to be rotated.

IT WRITES ONE COLUMN. Nothing is deleted, no row is created, and
catalogue.audience is the only field touched. Undoing the lot is one
update setting it back to NULL.
"""

import argparse
import json
import os
import re
import sys
import urllib.parse
import urllib.request

SUPABASE_URL = "https://jrwtscgrkducdrxrwbpq.supabase.co"
ENV_FILE = os.path.expanduser("~/bookstore-crm/.env")
BOOKS_FILE = os.path.expanduser("~/bookstore-crm/data/books.json")

KNOWN = {"children", "ya"}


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

    wanted = {}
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
        wanted[b["id"]] = value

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
    print(f"{len(here)} books in Blurb's catalogue, "
          f"{len(wanted)} classified in the CRM's.")

    todo = []
    for bid, value in wanted.items():
        row = here.get(bid)
        if not row:
            continue                       # in the CRM, not in Blurb
        if row.get("audience") == value:
            continue                       # already right
        todo.append((bid, row.get("title") or "", value))

    missing = [b for b in wanted if b not in here]
    if missing:
        print(f"{len(missing)} classified book(s) are not in Blurb's catalogue "
              f"at all; nothing to do for those.")

    if not todo:
        print("Nothing to change.")
        return 0

    print(f"\n{len(todo)} book(s) to mark:\n")
    for bid, title, value in sorted(todo, key=lambda t: (t[2], t[1])):
        print(f"  {value:8}  {title[:56]:58}  {bid}")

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
    print("netlify/lib/catalogue.mjs stops loading children's books; "
          "'ya' is still recommended.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
