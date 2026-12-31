# Mandarinmaxxing

[![License: MITNC-1.0](https://img.shields.io/badge/License-MITNC--1.0-red.svg)](https://github.com/the-shop/mitnc/blob/main/LICENSE)

A personal Mandarin flashcard app: spaced repetition, character breakdowns, statistics and suggestions for what to learn next. It runs entirely on your own computer.

[![A one-minute tour: adding a phrase, looking inside a character, reviewing, listening, learning a text by heart and finding new words](docs/demo.gif)](docs/demo.mp4)

*A one-minute tour of Mandarinmaxxing. Click it for the sharper video.*

## Install

You need no programming knowledge. The first run needs an internet connection.

This section gets the app onto your computer, and [Run the app](#run-the-app) below starts it.

There are two tracks for installing. They give you the same app; the main difference is how you update the app to later versions.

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
npm run setup     # builds the dictionary: about 16 MB to download, a minute or so, once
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

- If you installed with the command, run the same command again (with the same `MANDARIN_DIR`, if you used one; from inside the app's folder it finds the app by itself). The command also updates a git copy, with `git pull`; if you changed the app's files yourself, git refuses and says so. It replaces the app's files with the newest ones, and reinstalls the libraries if the new version needs other ones. The download is checked before anything is replaced, so a connection that drops half-way changes nothing. `MANDARIN_DIR` can be a full path, a path relative to where you run the command, or start with `~`.
- If you downloaded the ZIP, download and unzip it again, then move your `data` folder (and `.env`, a hidden file, if you set an API key) from the old folder into the new one before opening it.

### What the install script and the launcher do

[`install.sh`](install.sh) does four things and skips any that are already done:

1. **Downloads the app's files**, only when it is run through the `curl` command of track 2. Run from inside the app's folder (track 1, or the ZIP), it skips this step.
2. **Node.js 24**, the program that runs the app. If you have no suitable one, it downloads the official one from <https://nodejs.org>, checks that the download matches the published checksum, and puts it in `.node/` inside the app's folder.
3. **The app's libraries** (`npm install`): the ones that talk to Claude, OpenAI and Gemini, in `node_modules/`. Only the optional AI features need them.
4. **The dictionary** (`npm run setup`): three open datasets, about 16 MB, built into `data/reference.db`.

It does not open the app, asks for no administrator password and installs nothing outside that folder: to uninstall, delete the folder.

**The launcher** (`start.command`) runs the install script if Node.js is missing, then starts the app and opens it in your browser. On later runs it only starts the app.

## Run the app

There are two ways to start the app.

**Double-click `start.command`** in the app's folder (Mac), or run `./start.command` in a terminal (Mac or Linux).

- A Terminal window opens and the app appears in your browser at <http://localhost:4747>. Leave the window open while you use the app; close it to switch the app off.
- The first time, macOS warns that the file comes from the internet: right-click it → **Open** → **Open**.
- If something is missing (Node.js, the libraries, the dictionary), it downloads it first. After a ZIP download that is everything, so the first start takes a few minutes. It also reinstalls the libraries when an update (a `git pull`, a new ZIP) needs other versions than the ones installed.

**Or run `npm start`** in a terminal, in the app's folder, then open <http://localhost:4747> yourself. Stop the app with `Ctrl+C`.

- This needs Node.js installed on your system, which is the case if you got it from <https://nodejs.org> or already had it.
- If the install script downloaded Node.js for you, it lives inside the app's folder (`.node/`), and your terminal does not know the `npm` command. Use `start.command` in that case.

### First steps

You start with an empty deck. The welcome screen offers 16 example cards to try the app with, or you can add your own on the **Add** page. The **?** link in the header lists the keyboard shortcuts.

### Optional: AI features

An AI can draft cards, suggest related words, explain why a character is built the way it is, explain how a sentence works, translate a whole text line by line, and write example sentences for a card (for words and short phrases; a card of more than six characters is a sentence already, so it has no such button). Without one the app still works fully and uses the dictionary instead. For the small words of grammar (的, 了, 把, 就…) it uses short meanings written for learners, since a dictionary entry for those is a list of every use on record. There are two ways to use it:

- **Any chatbot, no API key.** On the **Discover** page, press **Copy prompt**, paste it into ChatGPT, Claude, Gemini or any other chatbot, and paste its answer back. This covers word suggestions only. The prompt includes up to 150 of your cards.
- **An API key**, which does everything in one click. You pay the provider for what you use; a ChatGPT or Claude subscription does not normally cover it. In **Settings → AI**, choose Claude, OpenAI or Gemini, paste your key and press **Save key**. It works at once, with no restart. You can save a key for each and switch between them, and change the model.

| AI | Where to create a key |
|---|---|
| Claude | <https://platform.claude.com> |
| OpenAI | <https://platform.openai.com/api-keys> |
| Gemini | <https://aistudio.google.com/apikey> |

A free Gemini key allows only a few requests a day for each model, and none for some. When that limit is reached the app says so; choosing a lighter model in Settings usually helps.

Keys are saved in a file called `.env` in the app's folder, readable only by you. Keep that file private; git already ignores it. If you prefer, you can create it by hand: `cp .env.example .env`, then replace the placeholder of the AI you use with your key and restart the app.

On **Discover**, open **What are you interested in?** to steer the suggestions ("food, internet slang, a trip to Chengdu"), or to rewrite the instructions the AI gets.

**Telling the AI what you think.** Under an AI suggestion, the AI's example sentences, a "why it is built this way" sentence and a sentence explanation there are two thumbs: 👍 and 👎, with room to say why ("too formal", "give me one picture, not a list").

- What you say is told to the AI the next time it writes that kind of thing, so it adapts to your taste.
- After a 👎 on an explanation, **Write it again** asks for a new one that fixes what you criticised. The new one is shown in its place with three choices: **Keep this**, **Another**, or **Go back to the previous one**, so a rewrite that turns out worse costs you nothing but the request. A 👎 on a suggestion also dismisses it.
- Explanations already saved do not change, and no extra requests are made: an opinion only travels with requests the app was going to make anyway.
- **Settings → What you told the AI** lists every opinion, with a button to remove it, and under them the exact text the AI is sent because of them.

### Optional: import an existing deck

If you have a deck exported from the AlgoApp flashcards app (a `.zip` or `.xml` file):

```bash
npm run import -- "/path/to/deck.zip"
```

Running it again is safe: cards you already have are skipped. For cards from anywhere else, save them as a CSV file and add them on the **Add** page (see [Many cards from a file](#many-cards-from-a-file)).

## Use it

| Page | What it is for |
|---|---|
| **Review** | Study the cards that are due, all of them or one tag at a time. `Space` flips, `1`–`4` grade, `u` undoes, `t` switches typing mode, `b` shows the breakdown, `p` plays the Chinese again (`↑` while typing on a listening card). The answer side says the Chinese out loud and lists example sentences that use the word. An "Easy to mix up" box puts it beside cards of yours that look or sound like it (请 and 清, 买 and 卖), and beside any word you typed in its place by mistake. Two such words are also not introduced on the same day: the second waits until tomorrow. Settings can switch both off. Listening cards play the sound only and ask you to type what you heard. From the breakdown you can add a new card or edit an existing one in a side panel, without leaving the review. |
| **Cards** | Search, open, edit and delete everything in your deck. Pinyin can be typed without tones (`huang mao` finds 黄毛). Group cards with tags of your own ("colours", "top 100"); a card can have several. |
| **Add** | Type a phrase; see its breakdown and which parts you already know; save it as a card. Or add many cards at once from a file of your own. |
| **Texts** | Learn a passage by heart. Paste a poem, song or dialogue, put one line per row, and save: each line becomes a card, and "what comes next" cards show you the lines before and ask for the following one. After a refrain, where the same lines come before different verses, the card also shows the last line of the verse before, so you know which place in the text is meant. |
| **Tones** | Ear training. You hear a two-syllable word and say which tone each syllable has. The app schedules the tone pair (rising then falling, say), not the word, so each time it is a different word, and a pair you mishear comes back sooner. Works offline, with words from your cards and the common-word lists. |
| **Discover** | Ready-made word lists to fetch (HSK 1 to 9), a word list of your own from a link, and suggestions based on your cards: semantic ones from an AI (with an API key, or through any chatbot), and offline ones built from characters you know. |
| **Stats** | Review activity and minutes reviewed today, radicals and components across your deck, hardest cards. |
| **Settings** | New cards per day (separately for your own cards, word lists and texts), directions, listening cards on or off, speaking the answer out loud, the "Easy to mix up" box, target recall, tone colours, how deep a breakdown opens, and whether the AI is asked "why is it built this way" as soon as you open a character (off to start with: a button asks). |

### Many cards from a file

At the bottom of **Add**, drop or choose a CSV file: a table saved as text, one card per line, which any spreadsheet can save ("Save as → CSV").

```
Word,Pinyin,Meaning
苹果,píngguǒ,apple
打,dǎ,"to hit, to strike"
我们去吃饭吧。,,let's go and eat
```

- **The first line names the columns.** Only **Word** (or `Chinese`, `Hanzi`, `中文`) is needed. **Pinyin**, **Meaning** (or `English`, `Translation`), **Notes** and **Tags** (several separated by `;`) are optional, in any order; other columns are ignored. A file with no such line is read by position: Chinese, then pinyin, then meaning.
- **What is missing is filled in**, as when you add a card by hand: pinyin from the dictionary, and a meaning from the dictionary too, with the card flagged "check" because a dictionary meaning is a guess.
- **Pinyin is accepted as people write it**: `píng guǒ`, `píngguǒ` or `ping2 guo3`. If it does not fit the characters, the dictionary's is used, and you are told.
- **You see everything first.** The app shows how many cards would be added, each row as it read it, and every row it would not add, with the reason: a card you already have (left as it is), a row repeated in the file, a row with no Chinese. Nothing is stored until you press **Add**.
- **They are ordinary cards of your own.** They wait as new cards and come up in Review under your daily limit, so a file of 500 words does not land in one day. You can give them all a tag before adding.
- Files saved with semicolons or tabs between the fields, and files in the older Chinese encodings a spreadsheet may use, are read as well.

The file is your own choice of source. The app shows you what it holds before storing anything, but it cannot vouch for what someone else wrote: read the preview. Above 20,000 new cards it asks once more, because a deck that large makes the app slower; a file larger than 20 MB is not read at all (both numbers are in `public/shared/limits.js`).

### Word lists

**Discover** offers ready-made lists: the words of the official Chinese proficiency syllabus (HSK, 2025 edition), one list per level, with short meanings written for learners by [Pandarin](https://pandarin.me). The lists are used as Pandarin publishes them: this app has not checked them word by word. If a meaning looks wrong, edit the card, and your wording is kept from then on. The app does not come with these words. Pressing **Fetch** downloads the one list you chose (HSK 1 is about 10 KB) and stores it on your computer.

- **A few words a day.** Fetching makes no cards by itself. Each day the app turns just enough of the list's words into cards to fill the daily limit, most common word first. A list of 1,000 words never lands in your deck at once.
- **A limit of their own.** List cards have their own "new cards per day" in Settings (10 to start with: 5 words a day, or about 3 with listening cards on), separate from the limit for your own cards, so working through a list does not slow down what you add yourself. Texts you learn by heart have a third limit of their own (6 to start with). One switch puts everything under a single limit instead.
- **A pace, not a cap.** **More now** turns the next ten words into cards on the spot, as often as you like. You can start another list at any time, or pause one.
- **One tag per list.** Every card of a list carries its tag (`HSK 1`), so the Review page can show that list alone. A word you already have as a card is not duplicated: it gets the tag.
- **Meanings grow with the lists you fetch.** The syllabus gives some words a second meaning at a higher level: 只 is "measure word for animals" (zhī) in HSK 1 and "only" (zhǐ) in HSK 3. With only HSK 1 fetched, the card shows the first. When you fetch HSK 3, the card gains the second ("measure word for animals; (zhǐ) only") and the second tag, and the list's box tells you which cards changed. A card whose English you edited yourself is never overwritten.
- **Check what I already know first** (optional, off to start with). The check only asks about words you have probably met, going by your cards: words that appear inside one of your cards, and words made only of characters your cards contain. The list's box says how many that is before you start. For each you guess the meaning, see the answer, and say whether you knew it (nothing is typed). Words you knew are set aside and come back once in about three weeks, to confirm; words you did not know become new cards. Guessing first, even wrongly, helps a word stick. Every other word has a character you have never had, so it is taken to be new and arrives at the daily pace without asking; **Check the rest too** goes through those as well, if you want. Leave the check off if you have no patience for it: every word then arrives as a new card, and you press Easy on the ones you know.
- **Progress.** Each list shows how many of its words are solid (every card answered and expected to last three weeks or more), how many are in your deck, how many wait, and when you would finish at the current pace.
- **When Pandarin changes a list.** Each time you open the app, it asks Pandarin's repository whether your lists have changed (at most once every ten minutes per list). The question downloads nothing while a list is unchanged, and it sends nothing about you or your cards: only the list's address and the fingerprint of the copy you have. A change is never taken in by itself. A dot appears on **Discover**, and the list's box says how many words were changed, added and removed. **See what would change** shows every such word: what the list said, what it says now, and what that would do to your card. **Update the list** takes it in; **Ignore** leaves everything as it is. Only a card a list made, still worded as the list gave it, is updated. A card you made or reworded yourself is kept, no card is deleted (a word the list drops keeps its card and its tag), and no schedule changes. Either way, every word is written to the list's **Record of changes**, with the date and the card's text before and after, so you can always see what a change did. **Check for changes now** asks on the spot.
- **Removing a list** drops its waiting words. The cards you have stay, with their tag. The record of changes stays too.

#### A list from a link

Under the ready-made lists, **A list from a link** takes the address of any CSV file on the internet: a spreadsheet you published, a teacher's list, a textbook's. The file needs a column of Chinese words; `Pinyin` and `Meaning` columns are used if it has them (the same column names and separators as [many cards from a file](#many-cards-from-a-file)). **Look** shows what the file holds and stores nothing; **Add this list** keeps it under a name of your choosing, which is also the tag of its cards. From then on it behaves like a ready-made list: a few words a day (in the file's order), the check, More now, and the question "has it changed?" when the app is opened.

The source is your own choice. The app has not seen the file before and cannot vouch for it, so it is careful, and it tells you what it does:

- **It asks once per site, before contacting it.** Asking a site for a file shows that site your internet (IP) address, as visiting it in a browser would. If that site passes the app on to another one (a redirect, as from `github.com` to `raw.githubusercontent.com`), the app stops and asks about the second site too before contacting it. A yes is remembered once the site has answered with a list; **Sites you take lists from**, under the address box, shows them, and **Forget** takes a yes back. Nothing about you or your cards is sent: no cookies, no name, only the address of the file and a fixed description of the app.
- **Only `https://` addresses on the public internet.** An address on your own computer or on a home or company network (`localhost`, `192.168.…`) is refused, and so is one that leads there by a redirect. Without this, someone who talks you into pasting a link could use the app to look at things only your computer can reach.
- **Nothing downloaded is run.** The file is read as text and nothing else. A web page instead of a file, a file of another kind (JSON, Markdown), lines of prose, a file over 10 MB or 50,000 lines, or one that takes more than half a minute is refused, each with its reason. Above 20,000 words the app asks once more.
- **It never rewords a card you have.** A word you already have as a card gets the list's tag and keeps its text, whoever made the card. Where a ready-made list and a linked one both have a word, the card says what the ready-made list says.
- **A missing meaning is a guess.** A word the file gives no meaning gets the dictionary's, and its card is flagged "check". Pinyin that does not fit the characters is replaced by the dictionary's. The preview lists every word that gets something from the dictionary.
- **The file's order is kept.** Words become cards in the order their author wrote them, and if the author only reorders the file, your copy follows without a question, since no word or card changes.
- **A name of its own.** A list cannot take the name of another list, nor of a tag your own cards carry: its cards would join that tag.
- **Changes wait for you**, as with the ready-made lists. A server that gives its files no fingerprint and no date can only be asked by downloading the whole file, so such a list is compared once a day, and when you press **Check for changes now**. If the file is gone, has become something else, or its address now leads to a site you have not agreed to, the list's box says so, and your copy stays as it is. A word that leaves the list keeps its card as it is.

A breakdown of a long phrase can get large. The buttons above it choose how deep it goes (words, characters or components), and the small **+** and **−** under a word or character open or close just that one.

**Sound.** The 🔊 buttons use the Chinese voice built into your computer (on a Mac, Tingting), through the browser. Nothing is downloaded or stored, and it works offline. Shift-click a 🔊 button to hear it slowly. If you hear nothing, check that a Chinese voice is installed: on a Mac, System Settings → Accessibility → Spoken Content → System Voice → Manage Voices.

### Listening cards

Hear the word, type what you heard, in pinyin with tones or in characters. Listening cards are **off to start with**: tick **Settings → Also study listening cards** and every card you have, and each one you add, gets one.

- **They count in your daily limits**, oldest word first, so with many cards new words arrive more slowly until the older ones have had their listening card.
- **Other characters with the same sound** (她 for 他) are told apart from a wrong answer: the check says "It sounds the same, but it is written differently" and suggests Hard.
- **Switching them off** removes the listening cards you never studied. The ones you studied are hidden and keep their progress for when you switch back on.
- **They need a Chinese voice** on your computer; Settings has a button to try it.

## Try changes safely

`npm run sandbox` starts a second copy of the app at <http://localhost:4748> with its own cards, so nothing you do there touches your real deck. It can run next to the real app.

| Command | What you get |
|---|---|
| `npm run sandbox` | The sandbox as you last left it (empty the first time) |
| `npm run sandbox -- --reset` | An empty deck, as a new user sees the app |
| `npm run sandbox -- --copy` | A fresh copy of your real deck to experiment on |
| `npm run sandbox -- --no-ai` | The AI switched off for this run; combine it with the others |

The sandbox uses your real API keys, and so your real credits, unless you add `--no-ai`.

`npm test` runs the automated tests. They use a temporary deck and never contact an AI. They do need the dictionary (`data/reference.db`), so run the app or `npm run setup` once first.

## Troubleshooting

- **No pinyin, breakdowns or suggestions appear.** The dictionary was not built, usually because the first run was offline. Close the app and open it again with the launcher while online, or run `npm run setup`.
- **macOS will not open the launcher ("cannot be opened because it is from an unidentified developer").** Right-click the file → **Open** → **Open**. This is needed once.
- **`node: command not found` after using the installer.** The installer put Node.js inside the app's folder (`.node/`), not on your system. Open the app with the launcher (`./start.command`), which uses that copy. To use `node` and `npm` yourself in a terminal, add it to the terminal's path first, from inside the app's folder: `export PATH="$PWD/.node/bin:$PATH"`.
- **`npm start` fails with an error mentioning `node:sqlite`.** Your Node.js is too old. Install version 24 or newer.
- **"Port 4747 is already in use".** Another copy is running: open <http://localhost:4747>, or close that copy first. To run a second one anyway, pick another port: `PORT=4800 npm start`. The sandbox says the same about its own port (4748), and wipes or copies nothing until the port is free.
- **"Another program is using port 4747"** (from the launcher). Something that is not this app has taken the port, so the launcher does not open its page. Close that program, or start on another port as above.
- **AI features do nothing.** Open Settings and check under "AI" that the provider you chose has a key saved; paste it there if not. The message that appears when a request fails says why (no credits, a daily limit, an unknown model).

## Your data

Everything you create lives in `data/user.db`. **To back up, press "Download a backup" in Settings**: it saves a complete copy of your deck as one file in your Downloads folder. Do not copy `data/user.db` by hand instead: the database keeps its latest changes in a second file beside it (`user.db-wal`), so the main file alone can be missing recent work. To put a backup back: stop the app, delete `user.db`, `user.db-wal` and `user.db-shm` from `data/`, put the backup there named `user.db`, and start the app again. `data/reference.db` and `data/raw/` can always be rebuilt with `npm run setup`.

## Learn how it works

See [docs/HOW_IT_WORKS.md](docs/HOW_IT_WORKS.md) for a guided tour of the code and the reasons behind the design.

## Feedback

Found something that does not work, or have an idea for the app? Both are welcome.

- **With a GitHub account:** [open an issue](https://github.com/alv31415/Mandarinmaxxing/issues/new/choose) and pick "Something is not working" or "I have an idea". The **?** page in the app has buttons that do the same and fill in which version you are running.
- **Without a GitHub account:** fill in [this short form](https://forms.gle/xEZEFmLiTAadQX6r9). Only the author sees the answers.
- The app sends nothing by itself: no error reports and no usage statistics. What you write in an issue is public.

## Build your own

This project is meant as a base, not only as a finished app. Fork it, change it, and build your own app from it: for another language, another subject, or the same one done your way. You do not need to ask.

- [docs/HOW_IT_WORKS.md](docs/HOW_IT_WORKS.md) explains the whole code base for someone new to it, and ends with where to change what.
- There is no framework and no build step: plain JavaScript files, one database file, and a handful of packages that only the optional AI features use.
- It has been done already. [Spanishmaxxing](https://github.com/alv31415/Spanishmaxxing) started as a copy of this repository.
- `npm run sandbox` gives you a copy of the app with its own deck to try changes on, and `npm test` tells you whether you broke something.
- In your fork, point the feedback buttons at your own repository: change `REPO` in [public/shared/feedback.js](public/shared/feedback.js).

The [licence](LICENSE) allows all of this; keep the copyright notice and the licence text in your copy.

## Licence

The code is released under the [MIT + NO CLAUDE licence (MITNC-1.0)](LICENSE): MIT-style terms for everyone except Anthropic, PBC. The reference data it downloads is not part of this repository and keeps its own licences, listed below.

## Data sources

- [CC-CEDICT](https://www.mdbg.net/chinese/dictionary?page=cc-cedict) (CC BY-SA 4.0): dictionary
- [Make Me a Hanzi](https://github.com/skishore/makemeahanzi) (LGPL / Arphic PL): character decomposition and etymology
- [complete-hsk-vocabulary](https://github.com/drkameleon/complete-hsk-vocabulary) (MIT): HSK levels and word frequency
- Word lists: Pandarin (https://pandarin.me), CC BY 4.0. These are the lists offered on the Discover page and the meanings on their cards, downloaded from [Pandarin's repository](https://github.com/NapoleonB17/pandarin-hsk-3.0-vocabulary-list) only when you fetch one. Changes made here: the words are put in order of how common they are, the pinyin is rewritten in this app's style (the list only decides which reading a single character has), and the meanings a word has in several lists are joined on one card
