# Quick Dictionary

Mac-style "Look Up" for GNOME Shell. Double-click a word in any app to see its meaning, pronunciation and part of speech.

![The dictionary card open under the word "running"](screenshots/card.png)

- Nouns, verbs, adjectives, adverbs, prepositions and more, with examples
- IPA pronunciation, and a speaker button that reads the word aloud
- Works offline: the words you look up never leave your computer
- Inflected forms also show the base word (*went* → *go*)
- Follows the light or dark theme

## Requirements

GNOME Shell 50. Developed and tested on Ubuntu 26.04 with Wayland. Also needs `python3`, `curl`, `glib-compile-schemas` (Ubuntu package `libglib2.0-bin`) and, for speech, `spd-say` (`speech-dispatcher`).

## Install

```bash
git clone https://github.com/nisarg-gandhi/quick-dictionary.git
cd quick-dictionary
./install.sh
```

The first run downloads about 534 MB and converts it to a 244 MB database, then deletes the download. Log out and back in to start the extension.

## Use

| Action | Result |
| --- | --- |
| Double-click a word | Opens the card |
| Super+Alt+D | Looks up the selected word or short phrase |
| Click elsewhere | Closes the card |
| Top-bar icon | Turns double-click lookup on or off |

It works wherever double-clicking selects text. It can't read images or scanned PDFs.

## Uninstall

```bash
gnome-extensions uninstall quick-dictionary@local
rm -r ~/.local/share/quick-dictionary
```

## Development

Run the tests with `python3 test_dictionary.py`. `build_db.py` builds the database, `extension/lookup.py` queries it and `extension/extension.js` draws the card.

## Credits

Definitions come from [Wiktionary](https://en.wiktionary.org), extracted by [kaikki.org](https://kaikki.org) with wiktextract, and are available under CC BY-SA. The dictionary data is not part of this repository. The code is licensed under GPL-3.0.
