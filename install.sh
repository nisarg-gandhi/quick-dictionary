#!/bin/bash
# Installs Quick Dictionary for the current user. The first run downloads the
# dictionary (about 534 MB) and converts it to a 244 MB offline database.
set -e
cd "$(dirname "$0")"
id=quick-dictionary@local
data="${XDG_DATA_HOME:-$HOME/.local/share}"
dest="$data/gnome-shell/extensions/$id"
db="$data/quick-dictionary/dict.db"
url="${DICTIONARY_URL:-https://kaikki.org/dictionary/English/kaikki.org-dictionary-English.jsonl.gz}"

if [ ! -f "$db" ]; then
    mkdir -p "$(dirname "$db")"
    tmp=$(mktemp -d "$(dirname "$db")/download.XXXXXX")
    trap 'rm -rf "$tmp"' EXIT
    echo "Downloading the dictionary (about 534 MB)..."
    curl -fL --retry 3 -o "$tmp/en.jsonl.gz" "$url"
    echo "Building the offline database (a few minutes)..."
    python3 build_db.py "$tmp/en.jsonl.gz" "$db"
fi

glib-compile-schemas --strict extension/schemas
mkdir -p "$dest"
cp -r extension/. "$dest/"
rm -rf "$dest/__pycache__"
python3 - "$id" <<'PY'
import ast, subprocess, sys
cmd = ["org.gnome.shell", "enabled-extensions"]
cur = subprocess.check_output(["gsettings", "get", *cmd], text=True).strip().removeprefix("@as ")
ids = ast.literal_eval(cur)
if sys.argv[1] not in ids:
    subprocess.check_call(["gsettings", "set", *cmd, str(ids + [sys.argv[1]])])
PY
echo "Installed. Log out and back in to start it."
