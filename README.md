# Mandarinmaxxing

[![License: MITNC-1.0](https://img.shields.io/badge/License-MITNC--1.0-red.svg)](https://github.com/the-shop/mitnc/blob/main/LICENSE)

A personal Mandarin flashcard app: spaced repetition, character breakdowns, statistics and suggestions for what to learn next. It runs entirely on your own computer.

## Install

You need no programming knowledge. The first run needs an internet connection.

Installing and running are two separate steps. This section gets the app onto your computer; [Run the app](#run-the-app) below starts it, and works the same however you installed.

There are two tracks for installing. They give you the same app; the difference is how you get later versions.

| | Track 1: with git | Track 2: plain files |
|---|---|---|
| You need beforehand | git | nothing |
| Getting a later version | `git pull` | run the install command again, or download the ZIP again |
| Suits you if | you want updates to be one short command, or you plan to change the code | you just want to use the app |

**Why git makes updating easy.** `git clone` downloads more than the app's files: it also keeps a hidden `.git` folder holding the project's history and the address it came from. Because of that, `git pull` can ask GitHub "what has changed since my copy?" and apply only those changes. A ZIP or a plain download is a snapshot: it has no memory of where it came from or which version it is, so the only way to update it is to fetch the whole thing again.

On either track, your cards (`data/`) and your API key (`.env`) are never part of a download or an update, so updating cannot overwrite them.

### Track 1: with git (updates with `git pull`)

You need **git**. Check with `git --version` in a terminal; if it is missing, get it from <https://git-scm.com/downloads> (on a Mac, typing `git --version` offers to install it).

**The easy way (Mac or Linux):** let the install script prepare everything else.

```bash
git clone https://github.com/alv31415/Mandarinmaxxing.git
cd Mandarinmaxxing
bash install.sh
```

**By hand (Mac, Windows or Linux):** install **Node.js 24 or newer** from <https://nodejs.org> first (download button, open the installer, "Continue" throughout; `node --version` must then print `v24` or higher), then:

```bash
git clone https://github.com/alv31415/Mandarinmaxxing.git
cd Mandarinmaxxing
npm install
npm run setup     # builds the dictionary: about 25 MB to download, a minute or so, once
```

Windows is untested.

**To update later**, in the app's folder:

```bash
git pull
```

Your database is brought up to date by itself the next time the app starts.

### Track 2: plain files (no git)

**One command (Mac or Linux).** Open the Terminal (on a Mac: `Cmd+Space`, type "Terminal", Enter), paste this and press Enter:

```bash
curl -fsSL https://raw.githubusercontent.com/alv31415/Mandarinmaxxing/main/install.sh | bash
```

It downloads the app's files into the `Mandarinmaxxing` folder of your user and prepares everything it needs.

To choose another folder, name it with `MANDARIN_DIR` (it must be empty or not exist yet):

```bash
curl -fsSL https://raw.githubusercontent.com/alv31415/Mandarinmaxxing/main/install.sh | MANDARIN_DIR="$HOME/Documents/Mandarinmaxxing" bash
```

**No terminal at all (Mac).** On the project's GitHub page press the green **Code → Download ZIP** button and unzip the file (double-click). Put the folder wherever you like, for example in Documents. That is all: there is no install step, because the launcher prepares whatever is missing the first time you run the app.

**To update later:**

- If you installed with the command, run the same command again (with the same `MANDARIN_DIR`, if you used one). It replaces the app's files with the newest ones.
- If you downloaded the ZIP, download and unzip it again, then move your `data` folder (and `.env`, a hidden file, if you set an API key) from the old folder into the new one before opening it.

### What the install script and the launcher do

[`install.sh`](install.sh) is about 100 commented lines, which you can read before running. It does four things and skips any that are already done:

1. **Downloads the app's files**, only when it is run through the `curl` command of track 2. Run from inside the app's folder (track 1, or the ZIP), it skips this step.
2. **Node.js 24**, the program that runs the app. If you have no suitable one, it downloads the official one from <https://nodejs.org>, checks that the download matches the published checksum, and puts it in `.node/` inside the app's folder.
3. **The app's library** (`npm install`): the Claude library, in `node_modules/`.
4. **The dictionary** (`npm run setup`): three open datasets, about 25 MB, built into `data/reference.db`.

It does not open the app, asks for no administrator password and installs nothing outside that folder: to uninstall, delete the folder.

**The launcher** (`start.command`) runs the install script if Node.js is missing, then starts the app and opens it in your browser. On later runs it only starts the app.

## Run the app

There are two ways to start the app. Which one you use has nothing to do with how you installed it.

**Double-click `start.command`** in the app's folder (Mac), or run `./start.command` in a terminal (Mac or Linux).

- A Terminal window opens and the app appears in your browser at <http://localhost:4747>. Leave the window open while you use the app; close it to switch the app off.
- The first time, macOS warns that the file comes from the internet: right-click it → **Open** → **Open**.
- If something is missing (Node.js, the library, the dictionary), it downloads it first. After a ZIP download that is everything, so the first start takes a few minutes.

**Or run `npm start`** in a terminal, in the app's folder, then open <http://localhost:4747> yourself. Stop the app with `Ctrl+C`.

- This needs Node.js installed on your system, which is the case if you got it from <https://nodejs.org> or already had it.
- If the install script downloaded Node.js for you, it lives inside the app's folder (`.node/`), and your terminal does not know the `npm` command. Use `start.command` in that case.

### First steps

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

- **No pinyin, breakdowns or suggestions appear.** The dictionary was not built, usually because the first run was offline. Close the app and open it again with the launcher while online, or run `npm run setup`.
- **macOS will not open the launcher ("cannot be opened because it is from an unidentified developer").** Right-click the file → **Open** → **Open**. This is needed once.
- **`node: command not found` after using the installer.** The installer put Node.js inside the app's folder (`.node/`), not on your system. Open the app with the launcher, or run `bash install.sh` again.
- **`npm start` fails with an error mentioning `node:sqlite`.** Your Node.js is too old. Install version 24 or newer.
- **"Address already in use".** Another copy is running. Close it, or start on another port: `PORT=4800 npm start`.
- **Claude features do nothing.** Open Settings and check that the "Claude" section says a key is set up; paste it there if not.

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
