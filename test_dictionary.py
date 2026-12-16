import gzip, json, os, sqlite3, sys, tempfile, unittest
sys.path[:0] = [os.path.dirname(os.path.abspath(__file__)),
                os.path.join(os.path.dirname(os.path.abspath(__file__)), "extension")]
from build_db import build
from lookup import lookup

def e(word, pos, gloss, **sense):
    return {"word": word, "pos": pos, "senses": [{"glosses": [gloss], **sense}]}

DATA = [e("run", "verb", "to move fast"), e("run", "noun", "an act of running"),
        e("running", "verb", "present participle of run", form_of=[{"word": "run"}]),
        e("the", "article", "definite"), e("The", "name", "a surname"),
        e("US", "name", "United States"), e("us", "pron", "me and others"),
        e("US", "noun", "Initialism of unconditioned stimulus", alt_of=[{"word": "under"}], tags=["initialism"]),
        {"word": "that", "pos": "det", "senses": [{"glosses": ["The one:", "...already mentioned"]}]},
        e("under", "prep", "beneath"), e("Paris", "name", "a city"), e("don’t", "verb", "do not"),
        {"word": "lead", "pos": "noun", "sounds": [{"ipa": "/uk/", "tags": ["UK"]}, {"ipa": "/us/", "tags": ["US"]}],
         "senses": [{"glosses": ["old"], "tags": ["obsolete"]}, {"glosses": ["metal"]}]}]

class T(unittest.TestCase):
    def setUp(self):
        d = tempfile.TemporaryDirectory(); self.addCleanup(d.cleanup)
        with gzip.open(d.name + "/s.gz", "wt") as f:
            f.writelines(json.dumps(x) + "\n" for x in DATA)
        build(d.name + "/s.gz", d.name + "/d.db")
        self.db = sqlite3.connect(d.name + "/d.db"); self.addCleanup(self.db.close)
    def words(self, t):
        r = lookup(self.db, t); return r and [(g["word"], g["pos"]) for g in r["groups"]]
    def test_parts_of_speech(self): self.assertEqual(self.words("run"), [("run", "verb"), ("run", "noun")])
    def test_preposition(self): self.assertEqual(self.words("under"), [("under", "preposition")])
    def test_inflection_adds_base(self): self.assertEqual(self.words("running")[:2], [("running", "verb"), ("run", "verb")])
    def test_capitals(self):
        self.assertEqual(self.words("The")[0], ("the", "article"))
        self.assertEqual(self.words("US")[0][0], "US")
        self.assertEqual(lookup(self.db, "PARIS")["word"], "Paris")
    def test_punctuation(self):
        self.assertEqual(lookup(self.db, " “under,” ")["word"], "under")
        self.assertEqual(lookup(self.db, "Paris’s")["word"], "Paris")
        self.assertIsNotNone(lookup(self.db, "don't"))
    def test_ipa_and_obsolete_last(self):
        r = lookup(self.db, "lead")
        self.assertEqual(r["ipa"], [["UK", "/uk/"], ["US", "/us/"]])
        self.assertEqual([s["d"] for s in r["groups"][0]["senses"]], ["metal", "old"])
    def test_abbreviation_does_not_pull_in_expansion(self):
        self.assertNotIn(("under", "preposition"), self.words("US"))
    def test_fragment_joined_to_parent(self):
        self.assertEqual(lookup(self.db, "that")["groups"][0]["senses"][0]["d"], "The one ...already mentioned")
    def test_missing(self):
        for t in ("zzqx", "", "..."): self.assertIsNone(lookup(self.db, t))

unittest.main()
