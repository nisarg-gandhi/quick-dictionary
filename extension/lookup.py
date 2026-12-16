#!/usr/bin/python3
"""Look a word up in the offline dictionary and print it as JSON."""
import json, os, re, sqlite3, sys

DB = os.path.join(os.environ.get("XDG_DATA_HOME") or os.path.expanduser("~/.local/share"),
                  "quick-dictionary", "dict.db")
POS = {"noun": "noun", "verb": "verb", "adj": "adjective", "adv": "adverb", "prep": "preposition",
       "pron": "pronoun", "conj": "conjunction", "intj": "interjection", "det": "determiner",
       "num": "number", "name": "proper noun", "article": "article", "particle": "particle",
       "phrase": "phrase", "prep_phrase": "prepositional phrase", "proverb": "proverb",
       "contraction": "contraction", "abbrev": "abbreviation"}
MINOR = {"name", "character", "symbol", "letter"}


def clean(text):
    text = text.replace("­", "").replace("’", "'")
    return re.sub(r"\s+", " ", re.sub(r"^[\W_]+|[\W_]+$", "", text))


def spellings(word):
    """Order to try capitalisations in: 'The' is probably 'the', but 'US' is not 'us'."""
    low = word.lower()
    order = [low, word] if word[1:] == low[1:] else [word, low]
    return list(dict.fromkeys(order))


def fetch(db, word):
    found = db.execute("SELECT word,pos,ipa,senses,bases FROM entries WHERE key=? ORDER BY rowid",
                       (word.casefold(),)).fetchall()
    order = spellings(word)
    chosen = []
    for s in order:
        same = [r for r in found if r[0].replace("\u2019", "'") == s]
        chosen += sorted(same, key=lambda r: r[1] in MINOR)
    return chosen or found


def group(rows):
    """Merge rows sharing a headword and part of speech."""
    out = {}
    for word, pos, ipa, senses, _ in rows:
        g = out.setdefault((word, pos), {"word": word, "pos": POS.get(pos, pos.replace("_", " ")),
                                         "ipa": [], "senses": []})
        g["ipa"] = g["ipa"] or json.loads(ipa)
        g["senses"] += json.loads(senses)
    return list(out.values())


def lookup(db, text):
    word = clean(text)
    if not word:
        return None
    rows = fetch(db, word)
    if not rows and re.search(r"'s$", word, re.I):
        rows = fetch(db, word[:-2])
    if not rows:
        return None
    seen = {r[0] for r in rows}
    bases = []
    for r in rows:
        for b in json.loads(r[4]):
            if b not in seen:
                seen.add(b)
                bases += [x for x in fetch(db, b) if x[0] == b]
    groups = group(rows + bases)[:10]
    return {"word": rows[0][0], "ipa": next((g["ipa"] for g in groups
                                              if g["ipa"] and g["word"] == rows[0][0]), []),
            "groups": groups}


if __name__ == "__main__":
    if not os.path.exists(DB):
        sys.exit("dictionary database not found: " + DB)
    conn = sqlite3.connect(f"file:{DB}?mode=ro", uri=True)
    print(json.dumps(lookup(conn, " ".join(sys.argv[1:])), ensure_ascii=False))
