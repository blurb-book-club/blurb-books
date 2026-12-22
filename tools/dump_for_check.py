#!/usr/bin/env python3
"""dump_for_check.py -- the catalogue and the club's shelves, as a file.

tools/check_rec_package.mjs runs the whole email assembly on a laptop,
and jsc has no network. This hands it the data: one JSON file with the
catalogue, the similar-authors map and every shelf.

    python3 tools/dump_for_check.py

Writes to the scratch path given as the first argument, or
/tmp/blurb-check.json. The key comes from ~/bookstore-crm/.env, the
same file tools/push_catalogue.py and tools/english_covers.py read, and
never from a prompt.

NOT COMMITTED OUTPUT. The dump carries Google Books descriptions, which
is the same reason books.json is not in this repository -- write it
somewhere temporary and leave it there.
"""
import json, os, re, sys, urllib.parse, urllib.request

URL = "https://jrwtscgrkducdrxrwbpq.supabase.co/rest/v1/"
ENV = os.path.expanduser("~/bookstore-crm/.env")

def key():
    for line in open(ENV, encoding="utf-8"):
        m = re.match(r"\s*(?:export\s+)?SUPABASE_SECRET_KEY\s*=\s*(.+)", line)
        if m:
            return m.group(1).strip().strip("\"'")
    sys.exit(f"No SUPABASE_SECRET_KEY in {ENV}")

K = key()
H = {"apikey": K, "Authorization": "Bearer " + K, "Accept": "application/json"}

def get(path):
    return json.load(urllib.request.urlopen(urllib.request.Request(URL + path, headers=H)))

def paged(table, order, extra=""):
    out, page = [], 0
    while page < 20:
        rows = get(f"{table}?select=*&order={order}.asc{extra}&limit=1000&offset={page*1000}")
        out += rows
        if len(rows) < 1000:
            break
        page += 1
    return out

dest = sys.argv[1] if len(sys.argv) > 1 else "/tmp/blurb-check.json"
books = paged("catalogue", "id", "&excluded_reason=is.null")
authors = paged("catalogue_authors", "author_key")
shelves = get("shelves?select=user_id,name,username,genres,fav_authors,rec_book,items,joined"
              "&order=joined.asc")
json.dump({"books": books, "authors": authors, "shelves": shelves},
          open(dest, "w", encoding="utf-8"))
print(f"{len(books)} books, {len(authors)} authors, {len(shelves)} shelves -> {dest}")
