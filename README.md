# Mandarinmaxxing

A personal Mandarin flashcard app: spaced repetition, character breakdowns, statistics and suggestions for what to learn next. It runs entirely on your own computer.

## Install

You need a Mac with an internet connection for the first run. Windows and Linux are untested.

**1. Install Node.js 24 or newer.** Download the installer from <https://nodejs.org> (or run `brew install node` if you use Homebrew). Check it worked:

```bash
node --version    # must print v24 or higher
```

**2. Download the app and its one dependency.**

```bash
git clone https://github.com/alv31415/Mandarinmaxxing.git
cd Mandarinmaxxing
npm install
```

**3. Build the dictionary.** This downloads three open datasets (about 25 MB) and takes a minute or so. You only do it once.

```bash
npm run setup
```

**4. Start the app.**

```bash
npm start
```

Open <http://localhost:4747> in your browser. Stop the app with `Ctrl+C` in the terminal. From now on, `npm start` is the only command you need.

You start with an empty deck. The welcome screen offers 16 example cards to try the app with, or you can add your own on the **Add** page. The **?** link in the header lists the keyboard shortcuts.

### Optional: Claude features

Claude can draft cards, suggest related words, explain why a character is built the way it is, translate a whole text line by line, and write example sentences for a card. Without it the app still works fully and uses the dictionary instead.

To turn it on, get an API key from <https://platform.claude.com>, open **Settings** in the app, paste the key under "Claude" and press **Save key**. It works at once, with no restart. The same place replaces or removes the key.

The key is saved in a file called `.env` in the app's folder, readable only by you. Keep that file private; git already ignores it. If you prefer, you can create it by hand: `cp .env.example .env`, then replace the placeholder with your key and restart the app.

### Optional: import an existing deck

If you have a deck exported from the AlgoApp flashcards app (a `.zip` or `.xml` file):

```bash
npm run import -- "/path/to/deck.zip"
```

Running it again is safe: cards you already have are skipped. Other export formats are not supported.

## Use it

| Page | What it is for |
|---|---|
| **Review** | Study the cards that are due, all of them or one tag at a time. `Space` flips, `1`–`4` grade, `u` undoes, `t` switches typing mode, `b` shows the breakdown, `p` plays the Chinese again. The answer side says the Chinese out loud and lists example sentences that use the word. Listening cards play the sound only and ask you to type what you heard. From the breakdown you can add a new card or edit an existing one in a side panel, without leaving the review. |
| **Cards** | Search, open, edit and delete everything in your deck. Pinyin can be typed without tones (`huang mao` finds 黄毛). Group cards with tags of your own ("colours", "top 100"); a card can have several. |
| **Add** | Type a phrase; see its breakdown and which parts you already know; save it as a card. |
| **Texts** | Learn a passage by heart. Paste a poem, song or dialogue, put one line per row, and save: each line becomes a card, and "what comes next" cards show you the lines before and ask for the following one. |
| **Discover** | Suggestions: semantic ones from Claude, and offline ones built from characters you know. |
| **Stats** | Review activity, radicals and components across your deck, hardest cards. |
| **Settings** | New cards per day, directions, listening cards on or off, speaking the answer out loud, target recall, tone colours, how deep a breakdown opens. |

A breakdown of a long phrase can get large. The buttons above it choose how deep it goes (words, characters or components), and the small **+** and **−** under a word or character open or close just that one.

**Sound.** The 🔊 buttons use the Chinese voice built into your computer (on a Mac, Tingting), through the browser. Nothing is downloaded or stored, and it works offline. Shift-click a 🔊 button to hear it slowly. If you hear nothing, check that a Chinese voice is installed: on a Mac, System Settings → Accessibility → Spoken Content → System Voice → Manage Voices.

## Try changes safely

`npm run sandbox` starts a second copy of the app at <http://localhost:4748> with its own cards, so nothing you do there touches your real deck. It can run next to the real app.

| Command | What you get |
|---|---|
| `npm run sandbox` | The sandbox as you last left it (empty the first time) |
| `npm run sandbox -- --reset` | An empty deck, as a new user sees the app |
| `npm run sandbox -- --copy` | A fresh copy of your real deck to experiment on |
| `npm run sandbox -- --no-ai` | Claude switched off for this run; combine it with the others |

The sandbox uses your real Claude key, and so your real credits, unless you add `--no-ai`.

`npm test` runs the automated tests. They use a temporary deck and never contact Claude.

## Troubleshooting

- **No pinyin, breakdowns or suggestions appear.** The dictionary was not built. Stop the app, run `npm run setup`, start it again.
- **`npm start` fails with an error mentioning `node:sqlite`.** Your Node.js is too old. Install version 24 or newer.
- **"Address already in use".** Another copy is running. Close it, or start on another port: `PORT=4800 npm start`.
- **Claude features do nothing.** Check that `.env` exists and contains `ANTHROPIC_API_KEY=` followed by your key, then restart.

## Your data

Everything you create lives in `data/user.db`. To back up, copy that file while the app is stopped. `data/reference.db` and `data/raw/` can always be rebuilt with `npm run setup`.

## Learn how it works

See [docs/HOW_IT_WORKS.md](docs/HOW_IT_WORKS.md) for a guided tour of the code and the reasons behind the design.

## Licence

The code is released under the [MIT + NO CLAUDE licence (MITNC-1.0)](LICENSE): MIT-style terms for everyone except Anthropic, PBC. The reference data it downloads is not part of this repository and keeps its own licences, listed below.

## Data sources

- [CC-CEDICT](https://www.mdbg.net/chinese/dictionary?page=cc-cedict) (CC BY-SA 4.0): dictionary
- [Make Me a Hanzi](https://github.com/skishore/makemeahanzi) (LGPL / Arphic PL): character decomposition and etymology
- [complete-hsk-vocabulary](https://github.com/drkameleon/complete-hsk-vocabulary) (MIT): HSK levels and word frequency
