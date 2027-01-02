# Mandarinmaxxing

[![License: MITNC-1.0](https://img.shields.io/badge/License-MITNC--1.0-red.svg)](LICENSE)

A personal Mandarin flashcard app: spaced repetition, character breakdowns, statistics and suggestions for what to learn next. It runs entirely on your own computer.

[![A two-minute tour of every page: reviewing, your cards, adding a phrase, texts, tones, word lists and new words, stats, and choosing your colours](docs/demo.gif)](docs/demo.mp4)

*A two-minute tour of Mandarinmaxxing, page by page. Click it for the sharper video.*

## Install

You need no programming knowledge. The first run needs an internet connection.

There are two ways to install the app:

| | With git | Without git |
|---|---|---|
| To update | `git pull` | Run the install command again, or download the ZIP again |
| Best if | you want quick updates or plan to change the code | you just want to use the app |

Updating never touches your cards (`data/`) or your API keys (`.env`).

### With git

You need **git**. Check with `git --version` in a terminal; if it is missing, get it from <https://git-scm.com/downloads> (on a Mac, typing `git --version` offers to install it).

**Mac or Linux:** this takes a few minutes.

```bash
git clone https://github.com/alv31415/Mandarinmaxxing.git
cd Mandarinmaxxing
bash install.sh
```

**By hand (Mac, Windows or Linux):** install [Node.js](https://nodejs.org) 24 or newer, then run:

```bash
git clone https://github.com/alv31415/Mandarinmaxxing.git
cd Mandarinmaxxing
npm install
npm run setup     # builds the dictionary: about 16 MB to download, a minute or so, once
```

Windows is untested.

**To update later**, close the app and, in its folder:

```bash
git pull
```

### Without git

**One command (Mac or Linux).** Open the Terminal (on a Mac: `Cmd+Space`, type "Terminal", Enter), paste this and press Enter:

```bash
curl -fsSL https://raw.githubusercontent.com/alv31415/Mandarinmaxxing/main/install.sh | bash
```

This installs the app in a `Mandarinmaxxing` folder in your home folder, and takes a few minutes. To install it somewhere else, set `MANDARIN_DIR` to a new or empty folder:

```bash
curl -fsSL https://raw.githubusercontent.com/alv31415/Mandarinmaxxing/main/install.sh | MANDARIN_DIR="$HOME/Documents/Mandarinmaxxing" bash
```

**No terminal (Mac).** On GitHub, press **Code → Download ZIP**, unzip the file and put the folder wherever you like. The app finishes installing the first time you open it.

**To update later:**

- **If you used the command:** close the app and run the same command again, with the same `MANDARIN_DIR` if you set one. This replaces the app's own files, so don't keep your own files in its folders.
- **If you downloaded the ZIP:** download it again, then copy your `data` folder and `.env` file from the old folder to the new one. On a Mac, press `Cmd+Shift+.` to see `.env`.

### What the install script and the launcher do

[`install.sh`](install.sh) does the following, skipping anything that's already done:

1. Downloads or updates the app (only when run with `curl`).
2. Downloads [Node.js](https://nodejs.org) 24 if you don't have a recent enough version, and verifies its checksum.
3. Installs the libraries for the optional AI features.
4. Downloads three open datasets (about 16 MB) and builds the dictionary from them.

Everything goes in the app's folder, and it never asks for your password. To uninstall, delete the folder. This also deletes your cards, so download a backup first if you want to keep them.

`start.command` installs anything that's missing, then opens the app in your browser.

## Run the app

**Double-click `start.command`** in the app's folder (Mac), or run `./start.command` in a terminal (Mac or Linux).

- The app opens in your browser at <http://localhost:4747>. Keep the Terminal window open while you use it, and close it to stop the app.
- The first time, macOS will block the file. Close the warning, go to **System Settings → Privacy & Security**, scroll down and press **Open Anyway**. (On macOS 14 or older, right-click the file and choose **Open**.)
- If you downloaded the ZIP, the first start takes a few minutes.

**Or run `npm start`** in a terminal, in the app's folder, then open <http://localhost:4747> yourself. Stop the app with `Ctrl+C`.

This only works if you installed Node.js yourself. If the install script did it for you, use `start.command`.

### First steps

Start with the 16 example cards, add your own on the **Add** page, or get a [word list](#word-lists) from **Discover**. Press **?** in the header for help and keyboard shortcuts.

### Optional: AI features

The app works without AI, but with it you can also draft cards, translate texts, and get example sentences, word suggestions and explanations of sentences and characters. There are two ways to use it:

- **Any chatbot, without a key.** On **Discover**, press **Copy prompt**, paste it into any chatbot, and paste the answer back. This only covers word suggestions. The prompt includes up to 150 of your cards.
- **An API key, for everything.** In **Settings → AI**, choose Claude, OpenAI or Gemini and paste your key. A ChatGPT or Claude subscription usually doesn't include one.

| AI | Where to create a key |
|---|---|
| Claude | <https://platform.claude.com> |
| OpenAI | <https://platform.openai.com/api-keys> |
| Gemini | <https://aistudio.google.com/apikey> |

A free Gemini key only allows a few requests a day. If you reach the limit, try a lighter model in Settings.

Your keys are saved in the `.env` file in the app's folder. Don't share this file.

The AI is only used when you press a button, and its answers are saved so you don't pay for them twice. To get explanations automatically, turn on **Explain characters and words automatically** in **Settings → AI**.

To get more relevant suggestions, add your interests under **What are you interested in?** on **Discover**.

**Feedback.** Use 👍 and 👎 on anything the AI writes, and add a reason if you like ("too formal", "give me one picture, not a list"). It will take this into account next time. After a 👎 on an explanation, you can ask for a new version, and go back to the old one if you prefer it. You can see and remove your feedback in **Settings**.

### Optional: import an existing deck

If you have a deck exported from the AlgoApp flashcards app (a `.zip` or `.xml` file), import it with:

```bash
npm run import -- "/path/to/deck.zip"
```

Cards you already have are skipped, so it's safe to run twice. For cards from anywhere else, [import a CSV file](#many-cards-from-a-file).

## What it does

- **Tone colours.** See the tone of every character and syllable at a glance: mā, má, mǎ, mà. You can choose the colours in Settings.
- **Character breakdowns.** See how a character is built and why: 好 is a woman (女) with a child (子). Click any part to look inside it.
- **Typing mode.** Type your answer in characters or pinyin and see exactly which characters, syllables or tones you got wrong.
- **Listening cards.** Hear a word and type it. You can turn these on in Settings.
- **Tone training.** Hear a two-syllable word and say which tones it has. Pairs you mishear come back sooner, each time with a different word.
- **Lookalikes.** Characters like 请 and 清, or 买 and 卖, are shown side by side so you stop mixing them up. The app also remembers the ones you've confused before.
- **Words in context.** See each word in sentences from your other cards and texts. An AI can write more.
- **Sentence explanations.** Get short notes on the small words of grammar (的, 了, 把, 就), written for learners. An AI can explain any sentence part by part.
- **Works without a mouse.** Reach every button, link and box with Tab. Enter opens a link or presses a button, space also presses buttons, and Esc closes the side panel. Review also has its own shortcuts, listed on the Help page (**?** in the menu).

| Page | What it's for |
|---|---|
| **Review** | Study the cards that are due. A review is there from 04:00 on the day it's due. |
| **Cards** | Search, edit and tag your cards. |
| **Add** | Add a word or phrase, or [import a file](#many-cards-from-a-file). |
| **Texts** | Learn a poem, song or dialogue by heart, line by line. |
| **Tones** | Train your ear to tell the tones apart. |
| **Discover** | Get [word lists](#word-lists) from HSK 1 to 9 or from a link of your own, and suggestions for what to learn next. |
| **Stats** | See your progress, and the radicals and components in your deck. |
| **Settings** | Change your daily limits, card types, colours, sound and AI, and back up your cards. |

### Many cards from a file

On **Add**, you can import a CSV file with one card per line. Any spreadsheet can save one (**Save as → CSV**).

```
Word,Pinyin,Meaning
苹果,píngguǒ,apple
打,dǎ,"to hit, to strike"
我们去吃饭吧。,,let's go and eat
```

- **Columns.** Only **Word** (or `Chinese`, `Hanzi`, `中文`) is required. **Pinyin**, **Meaning**, **Notes** and **Tags** (separated by `;`) are optional and can be in any order. If there are no column names, the app works the columns out from the rows: Chinese first, then pinyin (with or without tones) if most rows have it, then the meaning. A list of places with their English names (`北京,Beijing`) is read as words and meanings.
- **Preview.** You'll see which cards will be added, and why any will be skipped, before you confirm. It also points out rows with more fields than the file has columns. That usually means a meaning has a comma in it and needs double quotes around it, as in the third line above.
- **Missing pinyin and meanings** come from the dictionary, and the meanings are marked for you to check. If the file gives the pinyin, the meaning goes with that reading: 便宜 with `piányi` is "cheap".
- **Pinyin** can be written as `píng guǒ`, `píngguǒ` or `ping2 guo3`. If it doesn't fit the characters, or has other words in it (`píngguǒ (fruit)`), the dictionary's is used instead, and the preview says so.

Files can be up to 20 MB.

### Word lists

**Discover** has the word lists of the HSK syllabus (2025 edition), from HSK 1 to HSK 7–9: 11,000 words with short meanings by [Pandarin](https://pandarin.me). They haven't been checked word by word for this app, so edit a card if its meaning looks wrong.

- **A few words a day.** You'll get new words from a list each day, starting with the most common: about 5 a day, which you can change in Settings. Press **More now** to add ten more.
- **Tags.** Each card is tagged with its list, so you can review a list on its own. The tag belongs to the list: if you already use a tag called HSK 1 for other cards, rename it before adding that list.
- **Meanings by level.** Some words gain a meaning at a higher level: 只 is "measure word for animals" in HSK 1 and "only" in HSK 3. When you add the higher list, its meaning joins the card you have, unless you've edited that card.
- **Skip what you know.** With **Check what I already know first**, the app shows you words you've probably met. The ones you know are set aside, and come back once in about three weeks to make sure.
- **Updates.** If a list is updated, you'll see what changed on **Discover** and can choose whether to accept it. Cards you made or edited never change.
- **Removing a list** keeps the cards you already have.

#### Add a list from a link

You can also add your own list, or one somebody shared, from a link to a Google Sheet or a CSV file. It needs a column named **Word** and, if possible, ones named **Pinyin** and **Meaning**.

- **Google Sheets.** Share the sheet with **Anyone with the link**, then copy its link into the app.
- **GitHub.** Open the file, press **Raw** and copy the address of that page.

Press **Preview** to see the words before you add them.

- **Permission.** The app asks before it contacts a new site, because the site will see your IP address. If you remove a site from **Allowed sites**, you'll keep its lists, but they won't be checked for updates.
- **Order.** The words arrive in the order of the file.
- **Missing meanings** come from the dictionary, and are marked for you to check. If an HSK list you have has the word, you'll get its meaning instead.
- **Your cards keep their wording.** Adding a list never rewords a card you have, unless its meaning is still the dictionary's guess, which an HSK list replaces.
- **Limits.** The link must start with `https://`, and the file can have up to 50,000 lines or 10 MB. You're asked to confirm above 20,000 words.

## Try changes safely

To try things without affecting your cards, run `npm run sandbox`. This opens a second copy of the app at <http://localhost:4748>.

| Command | What you get |
|---|---|
| `npm run sandbox` | The sandbox as you last left it (empty the first time) |
| `npm run sandbox -- --reset` | An empty deck, as a new user sees the app |
| `npm run sandbox -- --copy` | A fresh copy of your real deck |
| `npm run sandbox -- --no-ai` | The AI switched off for this run; combine it with the others |

The sandbox uses your real API keys, so AI requests cost money unless you add `--no-ai`.

To run the tests, use `npm test`. You'll need to have started the app once, so the dictionary is there.

To check how the pages look, use `npm run check-pages`. It opens every page in light and dark, on a wide and a narrow window, and tells you which ones have an error, don't fit, or would be hard to use with a screen reader. It takes less than a minute and needs Chrome.

## Troubleshooting

- **A message says Mandarinmaxxing isn't running.** The app was stopped while its page stayed open, for example because the Terminal window was closed. Open it again as in [Run the app](#run-the-app), then reload the page.
- **No pinyin, breakdowns or suggestions.** The dictionary is missing. Stop the app, run `bash install.sh` in its folder and start it again.
- **macOS won't open `start.command`.** See [Run the app](#run-the-app).
- **`node: command not found`.** Open the app with `start.command` instead.
- **An error mentions `node:sqlite`.** Your Node.js is too old. Install version 24 or newer, or run `bash install.sh` and use `start.command`.
- **The app says it can't open your deck.** See [If the app can't open your deck](#if-the-app-cant-open-your-deck).
- **Port 4747 is already in use.** The app is probably already open at <http://localhost:4747>. If not, use another port: `PORT=4800 npm start`.
- **AI features do nothing.** Check in **Settings → AI** that the provider you chose has a key saved.
- **No sound.** The app uses your computer's Chinese voice. On a Mac, check that one is installed in System Settings → Accessibility → Spoken Content → System Voice → Manage Voices.

## Your data

Your cards and progress are saved on your computer, in `data/user.db`.

- **To back up,** press **Download a backup** in Settings. Don't copy `data/user.db` yourself, as it may be missing your latest changes.
- **To restore a backup** or move to another computer, press **Upload a backup**. This replaces your current deck, but the last five decks you replaced are kept in case you change your mind.
- **To go back to a deck you replaced,** choose it under **Previous decks** in Settings.
- **To go back to your deck from before an update,** press **Upload a backup** and choose a file from `data/before-upgrade`. The app saves a copy there when an update changes how your deck is stored, and keeps the last five. The highest number in the name is the newest.

Backups don't include your API keys or colours. They don't change which sites you've allowed either, so a linked list that comes with a backup isn't checked for updates until you allow its site.

See [docs/HOW_IT_WORKS.md](docs/HOW_IT_WORKS.md) for a guided tour of the code.

### If the app can't open your deck

The reason is in the window you started the app from.

- **Your deck was last used with a newer version of the app.** [Update the app](#install) and open it again.
- **Your deck is being used by another program.** Close that program, for example one you opened the deck file with, and open the app again.
- **Your deck couldn't be upgraded.** Your deck hasn't changed. Make sure your disk isn't full and open the app again. If that doesn't help, [report it](#feedback) with the text from that window.
- **Your deck can't be read.** Start again from a copy:
  1. Close the app.
  2. Move `user.db` from the `data` folder to another place, along with `user.db-wal` and `user.db-shm` if they're there. Don't delete them.
  3. Open the app. Your deck will be empty.
  4. In Settings, go back to one of your **Previous decks**, or press **Upload a backup** and choose the newest copy you have: a backup you downloaded, or a file from `data/before-upgrade`.

## Feedback

Found a problem or have an idea?

- [Open an issue](https://github.com/alv31415/Mandarinmaxxing/issues/new/choose) on GitHub. Issues are public.
- No GitHub account? Use [this form](https://forms.gle/xEZEFmLiTAadQX6r9). Only the author sees your answers.

The app doesn't collect any data about you. If you've added a word list, it checks the list's source for updates when it opens.

## Build your own

Feel free to fork this project and make it your own, for another language, another subject, or just the way you like it.

- [How it works](docs/HOW_IT_WORKS.md) explains the code, and where to change what.
- It's plain JavaScript, with no framework or build step.
- [Spanishmaxxing](https://github.com/alv31415/Spanishmaxxing) started as a copy of this project. With both folders side by side, `npm run compare` shows where the two differ in the files they share.
- Use `npm run sandbox` to try your changes, and `npm test` and `npm run check-pages` to check them.
- In your fork, change `REPO` in [public/shared/feedback.js](public/shared/feedback.js) so feedback goes to you.

The [licence](LICENSE) allows all of this, as long as you keep the copyright notice and licence text.

## Licence

The code is released under the [MIT + NO CLAUDE licence (MITNC-1.0)](LICENSE): MIT-style terms for everyone except Anthropic, PBC. The reference data it downloads is not part of this repository and keeps its own licences, listed below.

## Data sources

- [CC-CEDICT](https://www.mdbg.net/chinese/dictionary?page=cc-cedict) (CC BY-SA 4.0): dictionary
- [Make Me a Hanzi](https://github.com/skishore/makemeahanzi) (LGPL / Arphic PL): character decomposition and etymology
- [complete-hsk-vocabulary](https://github.com/drkameleon/complete-hsk-vocabulary) (MIT): HSK levels and word frequency
- Word lists: Pandarin (https://pandarin.me), CC BY 4.0. These are the lists offered on the Discover page and the meanings on their cards, downloaded from [Pandarin's repository](https://github.com/NapoleonB17/pandarin-hsk-3.0-vocabulary-list) only when you add one. Changes made here: the words are put in order of how common they are, the pinyin is rewritten in this app's style (the list only decides which reading a single character has), and the meanings a word has in several lists are joined on one card
