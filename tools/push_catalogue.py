#!/usr/bin/env python3
"""
push_catalogue.py -- load the recommendation catalogue into Supabase.

The 1,277 books the engine scores against cannot live in this
repository: data/books.json's own source line reads "Open Library and
Google Books", Google Books' descriptions may not be redistributed, and
this repository is public. See .gitignore.

So they live in public.catalogue instead, which is private -- row level
security on with no policies, so only the secret key can read it. This
script is how they get there, and how they are refreshed later: it is an
upsert, so running it again updates what has changed and adds what is
new without disturbing anything else.

WHAT IT DOES NOT DO: it never deletes. A book that has left books.json
stays in the table until somebody removes it deliberately. That is the
cautious direction to be wrong in -- an extra book in the catalogue
means one more thing that could be recommended; a missing one means a
reader quietly never hears about it, and nothing reports that.

Usage:

    export SUPABASE_SECRET_KEY='sb_secret_...'      # Supabase -> API keys
    python3 tools/push_catalogue.py

    # or, to see exactly what would be sent and send nothing:
    python3 tools/push_catalogue.py --dry-run

Run 006_the_catalogue.sql first, or this will fail on a missing table.

Standard library only, deliberately: this is a laptop script that runs a
handful of times, and asking somebody to make a virtualenv to load a
table is a good way to make sure the table never gets loaded.
"""

import argparse
import json
import os
import re
import sys
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

DEFAULT_URL = "https://jrwtscgrkducdrxrwbpq.supabase.co"

# Where the bookshop CRM keeps its data. Not in this repository and not
# a sibling of it -- it is a different project that happens to be on the
# same laptop, which is exactly why this is a script and not an import.
CRM = Path.home() / "bookstore-crm" / "data"

# PostgREST will take a large array happily, but a 1,277-row insert is
# one request that either works or does not, and a timeout halfway
# through tells you nothing about what landed. In batches the failure is
# legible and the retry is cheap.
BATCH = 200

# ---- books that are not books ----------------------------------------
#
# Why this list exists: on 2026-12-10 a reader whose only answers were
# three genres was recommended "Educart CBSE Class 10 Science Question
# Bank 2026-27". Nothing in the engine misfired. The book is tagged
# "Science & ideas", 204 people have it on a shelf, it is from 2026 and
# it has a description -- it passed every test it was given, because
# every test asks "is this any good" and none of them asks "is this a
# book somebody reads for pleasure".
#
# TESTED AGAINST THE TITLE AND AUTHOR ONLY, never the subjects or the
# description, and that restriction is the whole reason this is safe.
# Open Library's subject tags are full of syllabus words precisely
# because good books get taught: matching on subjects flags Beloved,
# Oryx and Crake, Inferno, The Indispensable Calvin and Hobbes and On
# Writing. Matching on title and author flags one book in 1,277, and it
# is the right one.
#
# What this is NOT: a quality filter. The tempting fix was to demand a
# Goodreads rating, since the question bank has none -- but neither do
# Suzanne Collins, Dan Brown, Stephen King, John Green or Arundhati Roy,
# because Goodreads figures were only ever backfilled for older books.
# That rule would have removed 48 of the 59 recommendable new releases.
#
# A list of patterns only catches what somebody has already seen, which
# is why nothing is deleted: the row is kept with its reason in
# catalogue.excluded_reason, so what is held back can be read back.
NOT_BOOKS = [
    ("an exam-board book", r"\b(cbse|ncert|icse|jee main|jee advanced|neet|upsc"
                           r"|gcse|igcse|a-?levels?|ib diploma|gmat|toefl|ielts"
                           r"|lsat|mcat)\b"),
    ("an exam-prep book",  r"\b(question bank|sample papers?|previous year"
                           r"|board exams?|solved papers?|mock tests?"
                           r"|exam preparation|test prep|syllabus)\b"),
    ("a school-year book", r"\b(class (ix|xii?|xi|[6-9]|1[0-2])"
                           r"|grade ([6-9]|1[0-2])|std\.? (ix|xi{0,2}|[6-9]|1[0-2]))\b"),
    # Fires on nothing in the catalogue today. Kept because it is the
    # pattern most likely to catch the next one.
    ("a study aid",        r"\b(workbook|study guide|revision notes?|answer key"
                           r"|teacher.s (guide|edition|handbook)|coursebook"
                           r"|practice book|crash course)\b"),
    ("credited to a panel rather than an author",
                           r"(experts? compilation|editorial board|panel of experts"
                           r"|academic team|board of editors|compiled by experts)"),

    # ---- books ABOUT books, and about the people who wrote them ----
    #
    # Stefan was recommended "The Road to the Dark Tower: Exploring
    # Stephen King's Magnum Opus", which is a critic writing about
    # somebody else's novels. Nothing scored it wrongly: it is filed
    # under Fantasy & sci-fi, it is well rated and people have read it.
    # It is simply not the thing a reader asking for fantasy meant.
    #
    # THE SUBJECT TAGS ARE NO USE HERE, for exactly the reason they were
    # no use for the question bank: good books get taught. Across this
    # catalogue, "history and criticism" is carried by Hamlet, On The
    # Road, Shakespeare's Sonnets and a Kazuo Ishiguro; "criticism and
    # interpretation" by Paradise Lost, A Tale of Two Cities, Guns Germs
    # and Steel and Emily Dickinson. Nine books tagged, two of them
    # companions, seven of them the best things on the shelf.
    #
    # Title and author only, then. A companion book says what it is in
    # its own title, because saying so is how it gets bought.
    #
    # DELIBERATELY NOT CAUGHT: books about the CRAFT of writing. Stephen
    # King's On Writing and Anne Lamott's Bird by Bird are memoirs that
    # readers love and ask for by name; they are about a life spent
    # writing, not about somebody else's novel. An earlier draft of
    # these patterns matched both, along with "The Emperor of All
    # Maladies: A Biography of Cancer", which is a biography of a
    # disease. All three now survive.
    ("a companion to somebody else's book",
                           r":\s*exploring\b|\band philosophy\b|\bcompanion to\b"
                           r"|\breader.s guide\b|\bcritical (essays|companion|guide)\b"
                           r"|\bthe annotated\b|\bunauthori[sz]ed\b"),
    ("a tie-in rather than the book itself",
                           r"\bfilm wizardry\b|\bthe art of the film\b"
                           r"|\bbehind the scenes\b|\bthe making of\b"
                           r"|\bthe world of\b"),
    ("a reference book rather than one you read",
                           r"\bencyclopa?edia\b|\bno fear shakespeare\b"),
]

# If a change to the patterns above suddenly holds back a chunk of the
# catalogue, that is a bug in the patterns, not a discovery about books.
# Stop rather than quietly shipping a catalogue with a hole in it.
MAX_EXCLUDED = 0.02       # 2%, which is 25 books of 1,277


def excluded_reason(book):
    """Why this is not a book to recommend, or None.

    Reads the title and the author. Deliberately not the subjects or the
    description -- see the note above NOT_BOOKS.
    """
    text = ((book.get("title") or "") + " " + (book.get("author") or "")).lower()
    why = [label for label, pattern in NOT_BOOKS if re.search(pattern, text)]
    if not why:
        return None
    # The reasons, in the order they are listed, so the sentence reads
    # the same way every time it is regenerated.
    return "Not a book to recommend: " + "; ".join(why)


# The thirteen, spelled once. The same list as the reader card's and the
# same list as catalogue_genre_allowed's in 006_the_catalogue.sql.
# Checked here as well as in the database so a mismatch is a clear
# message on a laptop rather than a constraint violation from Postgres.
GENRES = {
    "Literary fiction", "Crime & thriller", "Fantasy & sci-fi", "Romance",
    "Comics & graphic novels", "Classics", "Biography & memoir",
    "Science & ideas", "Self-help & psychology", "Horror", "Young adult",
    "History & politics", "Poetry",
}


def row_for(book):
    """One book from books.json -> one row of public.catalogue.

    The mirror image of toBook() in netlify/lib/catalogue.mjs. If you
    rename a column, both files have to change, and they are the only
    two that do.
    """
    return {
        "id":               book["id"],
        "work_key":         book.get("workKey") or "",
        "title":            book["title"],
        "author":           book.get("author") or "",
        "author_key":       book.get("authorKey") or "",
        "year":             book.get("year"),
        "published":        book.get("published") or "",
        "series":           book.get("series") or "",
        "cover_id":         book.get("coverId"),
        "genre":            book["genre"],
        "subjects":         book.get("subjects") or [],
        "rating":           book.get("rating"),
        "goodreads_id":     book.get("goodreadsId") or "",
        "goodreads_rating": book.get("goodreadsRating"),
        # Not null in the table on purpose: every comparison in
        # matching.js is a ">=", and null >= 200 is null, not false.
        "goodreads_votes":  book.get("goodreadsVotes") or 0,
        "ol_votes":         book.get("olVotes") or 0,
        "shelved":          book.get("shelved") or 0,
        "recent":           bool(book.get("recent")),
        "description":      book.get("description"),
        "acclaim":          book.get("acclaim"),
        "excluded_reason":  excluded_reason(book),
    }


def author_row(key, entry):
    """One entry from similar.json -> one row of public.catalogue_authors."""
    return {
        "author_key": key,
        "author":     entry.get("author") or key,
        "fans":       entry.get("fans") or 0,
        "books":      entry.get("books") or [],
    }


def check(rows):
    """Everything the database would reject, said in English first."""
    problems = []
    seen = set()
    for r in rows:
        if r["genre"] not in GENRES:
            problems.append(f"{r['id']}: genre {r['genre']!r} is not one of the thirteen")
        if not (r.get("title") or "").strip():
            problems.append(f"{r['id']}: no title")
        if r["id"] in seen:
            problems.append(f"{r['id']}: appears twice")
        seen.add(r["id"])
    return problems


def post(url, key, table, rows, on_conflict):
    body = json.dumps(rows).encode()
    req = urllib.request.Request(
        f"{url}/rest/v1/{table}?on_conflict={on_conflict}",
        data=body,
        method="POST",
        headers={
            "apikey": key,
            "authorization": f"Bearer {key}",
            "content-type": "application/json",
            # merge-duplicates is what makes this an upsert rather than
            # an insert that fails the second time it is run.
            "prefer": "resolution=merge-duplicates,return=minimal",
        },
    )
    try:
        with urllib.request.urlopen(req, timeout=120) as res:
            return res.status
    except urllib.error.HTTPError as err:
        detail = err.read().decode("utf-8", "replace")[:600]
        # Never print the request headers: they carry the secret key.
        raise SystemExit(f"\nSupabase said {err.code} on {table}:\n{detail}\n")


# Where the key is looked for, in order. A FILE rather than an
# environment variable, because a key pasted at a shell prompt is echoed
# to the screen and written to ~/.zsh_history -- which has happened, and
# cost two rotations. A file is pasted into in a text editor, where
# pasting visibly works.
#
# ~/bookstore-crm/.env comes first because the key is already there for
# fetch_blurb_members.py, and one copy on a laptop is better than two.
# Neither location is inside a git repository that is published.
KEY_FILES = [
    Path.home() / "bookstore-crm" / ".env",
    Path.home() / "Desktop" / "blurb-site" / ".env",
]


def read_key(explicit=None):
    """The secret key, and where it came from. ("", "") if there is none."""
    env_key = os.environ.get("SUPABASE_SECRET_KEY", "").strip()
    if env_key:
        return env_key, "the SUPABASE_SECRET_KEY environment variable"

    for path in ([Path(explicit)] if explicit else KEY_FILES):
        if not path.exists():
            continue
        for line in path.read_text().splitlines():
            line = line.strip()
            if line.startswith("#") or "=" not in line:
                continue
            name, _, value = line.partition("=")
            if name.strip() == "SUPABASE_SECRET_KEY":
                value = value.strip().strip('"').strip("'")
                if value:
                    return value, str(path)
    return "", ""


def reapply_exclusions(args):
    """Recompute excluded_reason for the catalogue already in Supabase."""
    key, where = read_key(args.key_file)
    if not key:
        raise SystemExit("No secret key found. See --key-file.")
    print(f"key from {where}\n")

    head = {"apikey": key, "Authorization": "Bearer " + key,
            "Accept": "application/json", "Content-Type": "application/json"}
    base = os.environ.get("SUPABASE_URL", DEFAULT_URL).rstrip("/") + "/rest/v1/"

    # Paged: PostgREST caps a response at 1,000 rows and says nothing
    # about it, which is how two thirds of a catalogue gets reviewed and
    # believed to be all of it.
    rows, page = [], 0
    while page < 20:
        url = (base + "catalogue?select=id,title,author,excluded_reason"
               f"&order=id.asc&limit=1000&offset={page * 1000}")
        req = urllib.request.Request(url, headers=head)
        with urllib.request.urlopen(req, timeout=30) as res:
            got = json.load(res)
        rows += got
        if len(got) < 1000:
            break
        page += 1

    changes = []
    for r in rows:
        want = excluded_reason(r)
        if (want or None) != (r.get("excluded_reason") or None):
            changes.append((r["id"], r.get("title") or "",
                            r.get("excluded_reason"), want))

    held_after = sum(1 for r in rows if excluded_reason(r))
    print(f"{len(rows)} books in the catalogue, {held_after} held back after this "
          f"({held_after / max(len(rows), 1):.2%}, ceiling {MAX_EXCLUDED:.0%})")

    if held_after > len(rows) * MAX_EXCLUDED:
        print(f"\nThat is more than {MAX_EXCLUDED:.0%} and is almost certainly a "
              f"pattern that is too greedy rather than a catalogue full of "
              f"companions. Nothing was sent. Check NOT_BOOKS.", file=sys.stderr)
        raise SystemExit(1)

    if not changes:
        print("Nothing to change.")
        return

    print(f"\n{len(changes)} change(s):\n")
    for _bid, title, was, want in sorted(changes, key=lambda c: c[1]):
        if want and not was:
            print(f"  HOLD BACK  {title[:52]:54} {want.replace('Not a book to recommend: ', '')}")
        elif was and not want:
            print(f"  RESTORE    {title[:52]:54} (no longer matches)")
        else:
            print(f"  REWORD     {title[:52]:54} {want.replace('Not a book to recommend: ', '')}")

    if args.dry_run:
        print("\n--dry-run: nothing was sent.")
        return

    done = 0
    for bid, title, _was, want in changes:
        url = base + "catalogue?id=eq." + urllib.parse.quote(bid)
        req = urllib.request.Request(
            url, data=json.dumps({"excluded_reason": want}).encode("utf-8"),
            method="PATCH", headers={**head, "Prefer": "return=minimal"})
        try:
            with urllib.request.urlopen(req, timeout=30):
                done += 1
        except Exception as err:
            print(f"  could not update {title}: {err}", file=sys.stderr)

    print(f"\n{done} of {len(changes)} written. "
          f"netlify/lib/catalogue.mjs filters these out at load, so the engine "
          f"never sees them.")


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--dry-run", action="store_true",
                    help="check and count, send nothing")
    ap.add_argument("--key-file", default=None,
                    help="a file holding SUPABASE_SECRET_KEY=... "
                         "(default: ~/bookstore-crm/.env)")
    ap.add_argument("--data", default=str(CRM), help=f"where books.json is (default {CRM})")
    ap.add_argument("--exclusions-only", action="store_true",
                    help="re-apply NOT_BOOKS to the catalogue already in "
                         "Supabase and write nothing else")
    args = ap.parse_args()

    # A full push rewrites every column from books.json, which is the
    # right thing when the catalogue has been rebuilt and the wrong thing
    # when all that changed is a pattern above. This reads the live
    # titles, recomputes the one column, and writes only that -- so it
    # cannot touch cover_id, audience, or the eighteen books the CRM's
    # books.json has gained since this catalogue was pushed.
    if args.exclusions_only:
        return reapply_exclusions(args)

    data = Path(args.data)
    books_file = data / "books.json"
    similar_file = data / "similar.json"
    if not books_file.exists():
        raise SystemExit(f"No books.json at {books_file}")

    books = json.loads(books_file.read_text())["books"]
    rows = [row_for(b) for b in books]

    problems = check(rows)
    if problems:
        print(f"{len(problems)} problem(s), nothing sent:", file=sys.stderr)
        for p in problems[:20]:
            print("  -", p, file=sys.stderr)
        raise SystemExit(1)

    authors = []
    if similar_file.exists():
        entries = json.loads(similar_file.read_text()).get("authors", {})
        authors = [author_row(k, v) for k, v in entries.items()]

    held = [r for r in rows if r["excluded_reason"]]
    if len(held) > len(rows) * MAX_EXCLUDED:
        print(f"{len(held)} of {len(rows)} books would be held back, which is more "
              f"than {MAX_EXCLUDED:.0%} and is almost certainly a pattern that is "
              f"too greedy rather than a catalogue full of textbooks.\n"
              f"Nothing was sent. Check NOT_BOOKS.", file=sys.stderr)
        for r in held[:20]:
            print(f"  - {r['title']}  ({r['excluded_reason']})", file=sys.stderr)
        raise SystemExit(1)

    print(f"{len(rows)} books, {len(authors)} authors, from {data}")
    print(f"  with a description: {sum(1 for r in rows if r['description'])}")
    print(f"  with a jacket:      {sum(1 for r in rows if r['cover_id'])}")
    print(f"  recent:             {sum(1 for r in rows if r['recent'])}")
    print(f"  acclaimed:          {sum(1 for r in rows if r['acclaim'])}")

    # Printed every run, including when it is empty, so that a refresh
    # that starts holding back forty books is noticed the day it happens
    # rather than the day somebody wonders where a book went.
    print(f"  held back:          {len(held)}")
    for r in held:
        print(f"    - {r['title']}")
        print(f"      {r['author']}")
        print(f"      {r['excluded_reason']}")

    if args.dry_run:
        print("\n--dry-run: nothing was sent.")
        print("First row:")
        print(json.dumps(rows[0], indent=2)[:800])
        return

    key, where = read_key(args.key_file)
    if not key:
        raise SystemExit(
            "No secret key found.\n\n"
            "  Put it in a file instead of pasting it into a shell -- a key pasted\n"
            "  at a prompt gets echoed to the screen and written to ~/.zsh_history.\n\n"
            "    open -e ~/bookstore-crm/.env\n\n"
            "  and give it a line reading:\n\n"
            "    SUPABASE_SECRET_KEY=sb_secret_...\n\n"
            "  The key is on the Supabase dashboard under Project Settings ->\n"
            "  API keys. Or pass --key-file /path/to/a/file."
        )
    if not key.startswith("sb_secret_"):
        raise SystemExit(
            f"The key in {where} does not start with sb_secret_, so it is not a\n"
            "secret key. The publishable key cannot write to the catalogue."
        )
    print(f"  key read from {where}")
    url = os.environ.get("SUPABASE_URL", DEFAULT_URL).rstrip("/")

    print(f"\nSending to {url} ...")
    for i in range(0, len(rows), BATCH):
        chunk = rows[i:i + BATCH]
        post(url, key, "catalogue", chunk, "id")
        print(f"  books {i + len(chunk)}/{len(rows)}")

    if authors:
        post(url, key, "catalogue_authors", authors, "author_key")
        print(f"  authors {len(authors)}/{len(authors)}")

    print("\nDone. Check it with:")
    print("  select count(*) from public.catalogue;            -- expect", len(rows))
    print("  select count(*) from public.catalogue_authors;    -- expect", len(authors))


if __name__ == "__main__":
    main()
