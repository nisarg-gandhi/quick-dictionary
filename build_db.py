#!/usr/bin/python3
"""Build the offline dictionary: build_db.py kaikki-English.jsonl.gz dict.db"""
import gzip, json, os, sqlite3, sys

MAX_SENSES = 12
STALE = {"obsolete", "archaic", "dated", "historical", "rare"}
ALTERNATIVE = {"alternative", "misspelling"}
LABELS = STALE | {"slang", "informal", "colloquial", "vulgar", "offensive", "derogatory",
                  "formal", "literary", "figuratively", "transitive", "intransitive",
                  "dialectal", "nonstandard", "humorous", "US", "UK", "plural-only"}


def key(word):
    return word.replace("’", "'").casefold()


def pick_ipa(sounds):
    """One British and one American transcription, else the first one listed."""
    uk = us = first = None
    for s in sounds:
        ipa = s.get("ipa")
        if not ipa:
            continue
        tags = set(s.get("tags", []))
        first = first or ipa
        if tags & {"Received-Pronunciation", "UK"}:
            uk = uk or ipa
        if tags & {"US", "General-American"}:
            us = us or ipa
    if uk and us and uk != us:
        return [["UK", uk], ["US", us]]
    best = uk or us or first
    return [["", best]] if best else []


def convert(entry):
    senses = []
    for s in entry.get("senses", []):
        glosses = s.get("glosses")
        if not glosses:
            continue
        tags = s.get("tags", [])
        refs = s.get("form_of", []) + (s.get("alt_of", []) if ALTERNATIVE & set(tags) else [])
        examples = [e["text"] for e in s.get("examples", [])
                    if e.get("text") and len(e["text"]) <= 140 and "\n" not in e["text"]
                    and e.get("type") != "quotation"]
        gloss = glosses[-1]
        if len(glosses) > 1 and gloss.startswith(("...", "\u2026")):   # continues its parent
            gloss = glosses[-2].rstrip(" :.\u2026") + " " + gloss
        senses.append({"d": gloss,
                       "t": [t for t in tags if t in LABELS][:3],
                       "e": examples[0] if examples else "",
                       "_bases": [r["word"] for r in refs if r.get("word")],
                       "_stale": bool(STALE & set(tags))})
    senses.sort(key=lambda s: s["_stale"])   # stable: current meanings first
    if not senses:
        return None
    # "ran" should also show "run", but only when that is the word's leading meaning.
    bases = [] if senses[0]["_stale"] else senses[0]["_bases"]
    for s in senses:
        del s["_stale"], s["_bases"]
    return (key(entry["word"]), entry["word"], entry.get("pos", ""),
            json.dumps(pick_ipa(entry.get("sounds", [])), ensure_ascii=False),
            json.dumps(senses[:MAX_SENSES], ensure_ascii=False),
            json.dumps(bases[:2], ensure_ascii=False))


def rows(path):
    with gzip.open(path, "rt", encoding="utf-8") as f:
        for line in f:
            entry = json.loads(line)
            if entry.get("word") and (row := convert(entry)):
                yield row


def build(src, dst):
    tmp = dst + ".tmp"
    if os.path.exists(tmp):
        os.remove(tmp)
    db = sqlite3.connect(tmp)
    db.execute("PRAGMA journal_mode=OFF")
    db.execute("PRAGMA synchronous=OFF")
    db.execute("CREATE TABLE entries(key TEXT, word TEXT, pos TEXT, ipa TEXT, senses TEXT, bases TEXT)")
    db.executemany("INSERT INTO entries VALUES(?,?,?,?,?,?)", rows(src))
    db.execute("CREATE INDEX entries_key ON entries(key)")
    db.commit()
    count = db.execute("SELECT count(*) FROM entries").fetchone()[0]
    db.close()
    os.replace(tmp, dst)
    return count


if __name__ == "__main__":
    print(build(sys.argv[1], sys.argv[2]), "entries")
