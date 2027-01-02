# How Mandarinmaxxing works

This guide is for reading alongside the code. It assumes you can program but are new to JavaScript, web servers and databases. Each section says what a piece does, where it lives, and why it was built that way.

## 1. The big picture

The app is three things:

```
 Browser (public/)            Server (server.js + lib/)            Files (data/)
┌────────────────────┐  HTTP  ┌──────────────────────────┐  SQL  ┌───────────────┐
│ index.html         │ ─────▶ │ routes: /api/...         │ ────▶ │ user.db       │
│ style.css          │  JSON  │ lib/scheduler, breakdown,│       │ reference.db  │
│ app.js, views/, ui/│ ◀───── │ stats, suggest, ai       │ ◀──── │               │
└────────────────────┘        └──────────────────────────┘       └───────────────┘
                                          │ HTTPS (optional)
                                          ▼
                                Claude, OpenAI or Gemini
```

- The **browser** only draws things and reacts to clicks and keys. It holds no data of its own.
- The **server** is a Node.js program on your Mac. It answers requests such as "give me the next card" with JSON (a text format for structured data).
- The **database** is two files on disk. All knowledge and all memory of what you have studied is there.

When you press `3` (Good) on a card, this happens:

1. `public/views/review.js` sends `POST /api/review/answer` with `{ cardId, rating: 3 }`.
2. `server.js` finds the matching route and calls `answer()` in `lib/scheduler.js`.
3. `answer()` reads the card row from SQLite, asks `lib/fsrs.js` for the new schedule, writes the updated card and a row in the review log.
4. The browser asks `GET /api/review/next` and draws the next card.

Step 1 also sends how many times the card had been answered when you saw it. If the card was answered since (a double key press, a second tab), the server refuses with a 409 and nothing is recorded twice.

**Why this shape.** A browser UI needs no installation and is easy to restyle. A local server is needed because a web page cannot read files on your disk or keep an API key secret. Everything runs on `127.0.0.1`, which means only this Mac can reach it.

**Why so few dependencies.** Node.js (version 24 or newer) ships with an HTTP server, SQLite and a test runner. The only installed packages are the ones that talk to an AI provider (`ai` and one small package each for Claude, OpenAI and Gemini), and the app runs without them.

## 2. Files, in reading order

**The server** (runs in Node.js)

| File | Read it to understand |
|---|---|
| `lib/db.js` | The database tables, settings, and upgrades to an existing database |
| `lib/errors.js` | How a refusal such as "that card already exists" is reported |
| `lib/throwaway.js` | Stops a test that would use your real cards, keys or sandbox |
| `lib/fsrs.js` | The memory model behind spaced repetition |
| `lib/scheduler.js` | Which card comes next; recording answers; undo |
| `lib/dictionary.js` | Looking text up in the reference data: readings, meanings, splitting phrases into words |
| `lib/small-words.js` | Hand-written meanings for the small words of grammar (的, 了, 把…), which the reference data explains badly |
| `lib/breakdown.js` | What characters are made of, which cards share them, the breakdown tree, "why is it built like this?" |
| `lib/lookup.js` | What the page asks about text that is not a card yet: its breakdown, a drafted card, "why is it built like this?" (dictionary plus the AI) |
| `lib/notes.js` | Creating and editing cards; the kinds of card a note has |
| `lib/texts.js` | Texts learned by heart: a card per line, and the "what comes next" cards |
| `lib/grammar.js` | "How this sentence works": a sentence explained chunk by chunk, and what each word does in it |
| `lib/examples.js` | Example sentences for a card, from your own deck and from the AI |
| `lib/tags.js` | Tags |
| `lib/starter.js` | The example cards offered to a new user |
| `lib/cardfile.js` | Many cards at once from a CSV file of your own: reading it, the preview, adding |
| `lib/file-pinyin.js` | The pinyin a file or a linked list brings, brought to one syllable per character with tone marks |
| `lib/csv.js` | Reading a table of words written as text (CSV): the separators and column names people use, and which rows can be a card. Knows nothing of the deck; used by the file import and by a word list from a link |
| `lib/link.js` | Downloading a file from an address you typed, safely: which addresses the app will go to, redirects, the size and time limits |
| `public/shared/tidy.js` | Cleaning text before it is stored: characters nobody can see are dropped |
| `lib/stats.js` | Statistics |
| `lib/backup.js` | Putting a backup back: checking the file, keeping the deck it replaces, replacing it |
| `lib/deck-copies.js` | The copies the app makes of your deck before it replaces or upgrades it |
| `lib/suggest.js` | Suggestions: offline, via the AI, or pasted back from a chatbot |
| `lib/tones.js` | The Tones page: which tone pair to ask next, with which word, and what your answer does to its schedule |
| `lib/similar.js` | "Easy to mix up": which of your cards look or sound like another, and the words you typed in place of another |
| `lib/wordlists.js` | The word lists you have, ready-made (HSK 1, …) and from a link of your own: adding and removing one, turning its words into cards a few a day, "check what I already know", and what the Discover page shows of each |
| `lib/list-sources.js` | Where a list comes from: the catalogue, downloading, reading the file, the address of a Google Sheet, the sites you allowed |
| `lib/list-wording.js` | What a card says when a list makes it, and when a list may reword it |
| `lib/list-updates.js` | Noticing when the source changes a list, showing what that would do, taking it in, and the record of what it did |
| `lib/prompts.js` | What the AI is asked, and the form its answer must have |
| `lib/opinions.js` | Your thumbs up and down on what the AI wrote, and how they are told to it |
| `lib/ai.js` | The providers (Claude, OpenAI, Gemini), their API keys, and sending a question |
| `server.js` | The list of API routes; serving the pages |

**The page** (runs in the browser; section 10 explains how these fit together)

| File | Read it to understand |
|---|---|
| `public/theme.js`, `public/ui/look.js` | Light or dark and the colours: remembered and applied before the page is drawn; the controls in Settings |
| `public/ui/side-menu.js` | The menu at the side of Settings and Help, with the chosen group shown beside it |
| `public/index.html` | The fixed frame: header, navigation, and the empty `<main>` the pages are drawn into |
| `public/app.js` | The router: which page to show for which address |
| `public/views/*.js` | One file per page: `review`, `cards`, `note`, `add`, `texts` (the list and the paste form), `text` (one text), `discover`, `tones` (ear training), `check` (a word list's "check what I already know"), `stats`, `settings`, `help` |
| `public/ui/dom.js` | `h()`, the function every element on screen is built with. It also marks Chinese in a text as Chinese |
| `public/ui/api.js` | `api()`, the function every request to the server goes through, and `apiOrNull()` for things that may have been deleted |
| `public/ui/common.js` | Shared small pieces: messages, Chinese text with pinyin, labels, form helpers |
| `public/ui/tree.js` | The breakdown tree, with its depth buttons and the + / − under each node |
| `public/ui/panel.js` | The side panel that opens from the tree: details, adding a card, opening a card |
| `public/ui/card-form.js` | The form for adding a card, shown by the Add page and by the side panel |
| `public/ui/card-file.js` | "Import cards from a file" on the Add page: choosing the file, the preview, the Add button |
| `public/ui/card-editor.js` | The memory table and edit form of an existing card, shown by the card's page and by the side panel |
| `public/ui/speak.js` | Saying Chinese out loud, the 🔊 button, and saying so when there is no Chinese voice |
| `public/ui/grammar.js` | The "How this sentence works" box under a breakdown |
| `public/ui/opinion.js` | The two thumbs under something the AI wrote, and "Write it again" |
| `public/ui/examples.js` | The "In context" list of example sentences |
| `public/ui/compare.js` | The "Easy to mix up" box: which characters to underline; the drawing is `zh()` in `ui/common.js` |
| `public/ui/wordlists.js` | The "Word lists" part of the Discover page |
| `public/ui/list-link.js` | "Add a list from a link" inside it: the address box, the preview, the question asked once per site |
| `public/ui/tags.js`, `hints.js` | The tag picker; the first-visit hints |
| `public/ui/backup.js` | "Backup" in Settings: download, upload with a look first, and going back to a deck that was replaced |
| `public/shared/messages.js` | Messages used in more than one place, each written once |
| `public/style.css` | All styling |

**Logic with no drawing in it** (used by the page and run by the tests; `pinyin.js` and `text-split.js` are also used by the server)

| File | Read it to understand |
|---|---|
| `public/shared/pinyin.js` | Pinyin handling, checking a typed answer, and the "same card" key |
| `public/shared/align.js` | Lining two lists up, to find what is missing from one and extra in it |
| `public/shared/review-logic.js` | What a key press means on the Review page, and other decisions with no drawing in them |
| `public/shared/latest-only.js` | The "latest wins" guard for anything that waits on the server |
| `public/shared/one-at-a-time.js` | The double-press guard: while a save, a delete, an answer or an "Add" is on its way, a second press does nothing |
| `public/shared/limits.js` | Limits the page and the server must agree on: the two for adding cards from a file, and when a card counts as a sentence |
| `public/shared/keys.js` | Which Enter presses mean "save" (not the one that confirms characters on a Chinese keyboard); and which key a shortcut means, also with Caps Lock on (`keyOf()`) |
| `public/shared/text-split.js` | Cutting a pasted text into lines |
| `public/shared/text-of.js` | Turning a file's bytes into text, whichever way its characters were stored (UTF-8, UTF-16, GB18030); used by the page for a file you choose and by the server for one it downloads |
| `public/shared/tree-roles.js` | Putting each word's role in the sentence into the tree |
| `public/shared/when.js` | Waiting for a time of day by the clock (the "done" screens look again when something is due) |
| `public/shared/tree-depth.js` | How much of a breakdown is open: the depth of the whole tree, and nodes opened or closed by hand |

These live under `public/` because a browser can only load files from that folder; the server and the tests import them from there. Having one copy means the tests exercise the same code the page runs.

**Scripts and tests**

| File | Read it to understand |
|---|---|
| `scripts/setup.js` | Building the reference database from downloads. A download that turns out damaged (cut short, a log-in page, a file about something else) is deleted, so the next run fetches it again, and the dictionary you had stays |
| `scripts/download.js` | Downloading one file for it: saved under another name until complete, given up on when nothing arrives for a minute, and stopped if it grows far larger than any file the app asks for |
| `install.sh` | The installer: downloads or updates the app (unpacked in `.update.part` inside the app's folder, then moved into place; a first download that was cut off, even half-way through that move, is finished by running it again), Node.js, the libraries and the dictionary, all into the app's folder |
| `start.command`, `scripts/launch.js` | The double-click launcher: prepares what is missing, starts the app, opens the browser. If its port is taken, it asks whoever answers there for its name (`app` in `/api/state`) and opens the page only if it is this app |
| `scripts/libraries.js` | Whether the installed libraries are the ones this version asks for (a fingerprint of `package.json` and `package-lock.json`), used by the launcher and the installer |
| `scripts/import-deck.js` | Importing a flashcard export |
| `public/shared/feedback.js` | Where the feedback buttons on the Help page lead: the repository's address, and the text a new issue starts with |
| `.github/ISSUE_TEMPLATE/` | The two questionnaires GitHub offers when someone opens an issue there |
| `scripts/polish.js` | Pinyin correction with the AI. Says how many cards it would send and asks first; only touches pinyin that is still the dictionary's guess; saves a copy of the deck before changing it; sends each card once, however often it is run |
| `scripts/record-demo.js` | Films the tour shown in the README (`docs/demo.mp4` and `docs/demo.gif`) by clicking through the app on a throwaway example deck. It goes through the pages in the order of the menu. Needs ffmpeg, Chrome and the internet (it downloads the HSK 1 list as the app does). When to run it is under "Recording the tour again" below |
| `scripts/check-pages.js` | `npm run check-pages`: opens every page in a real Chrome and reports what is wrong with it (see "Debugging") |
| `scripts/browser.js` | How those two find Chrome and drive it |
| `scripts/sandbox.js` | Running a safe test copy of the app |
| `scripts/compare-sibling.js`, `scripts/shared-files.js` | `npm run compare`: what differs from the sibling app, Spanishmaxxing, in the files the two share (see "The sibling app" below). The second file is the list of those files |
| `test/*.test.js` | Examples of how each piece is expected to behave, one file per area (`scheduler`, `notes`, `server`, …) |
| `test/helpers.js` | The set-up every test file shares: a throwaway data folder with a copy of the dictionary, the AI switched off, and the deck emptied after every test. Also the shared tools: `withNotes`, `withServer`, and a pretend AI (`withKeys`, `withFakeAi`) |
| `test/list-helpers.js` | What the word-list tests share: sample list files, a pretend source that changes its list, a pretend internet, and the tidying up after a test. The tests are in `lists.test.js`, `list-sources.test.js`, `list-wording.test.js` and `list-updates.test.js`, one per file of `lib/`; `link.test.js` is the careful download alone |
| `test/launch.test.js` | Setting up on a bad connection: what is kept of a download, and that a damaged one is deleted. Also the sandbox's `--copy`, a Chrome that never starts, and `install.sh`, which is run for real on a small made-up app. Each runs as a program, with pretend files in a throwaway folder |
| `test/throwaway.test.js` | That the tests cannot use your real cards or keys: it loads the app as a test would, pointed at a place that is not a throwaway one, and expects to be stopped |

A note on JavaScript modules: `import { x } from './file.js'` pulls a function out of another file, and `export function x` makes it available. That is the only mechanism connecting the files.

## 3. The database

SQLite is a database stored in a single file. You talk to it in SQL, a language for describing which rows you want. There is no database server to run.

You can look inside at any time:

```bash
sqlite3 data/user.db
sqlite> .tables
sqlite> SELECT hanzi, pinyin, english FROM notes LIMIT 5;
sqlite> .quit
```

### Two files

- `data/user.db` holds what you created. It is small and irreplaceable.
- `data/reference.db` holds dictionary data. It is large and can be rebuilt.

**Why split them.** Rebuilding or upgrading the dictionary can never damage your cards, and a backup is one small file (the "Download a backup" button in Settings, `backupFile()` in `lib/db.js`). The button exists because copying `user.db` by hand is not safe: SQLite writes changes to a side file first (`user.db-wal`, the "write-ahead log") and moves them into `user.db` only now and then, so the main file alone can be missing your latest work. `VACUUM INTO` asks SQLite to write a complete fresh copy, which is correct at any moment. `db.js` opens `user.db` and *attaches* the other file under the name `ref`, so one query can use both (`ref.dict`, `ref.chars`, `ref.hsk`).

**Putting a backup back (`lib/backup.js`).** The running app has `user.db` open, and swapping a database file under a running program is how databases get damaged. So the uploaded file is stored apart, checked, and attached (as `reference.db` is); then every table is emptied and filled from it in one transaction. Until that transaction ends, nothing has changed: a crash, a full disk or a bad row leaves your deck as it was.

- **The file is not trusted.** It must be a whole SQLite file with our tables, from this version of the app or an older one (`user_version`), with the right kind of value in every column. Values of the right kind that cannot be are refused too (`IMPOSSIBLE` in `lib/backup.js`): SQLite would take a card in state 7, and the app would then never show it again. Triggers, which are commands stored in a database that run by themselves, are refused. Only the rows of our own tables are copied. The tables are not listed anywhere: the code asks the open deck which tables and columns it has, so a table added later (as `tone_pairs` and `splits` were) is covered without a change here.
- **An older backup** goes through the same `MIGRATIONS` as an older deck. Its word lists then get the pinyin corrections too (`repairReadings()`, inside the same transaction): the mark that says "already corrected" is a row of the backup's own settings, so a backup that has it is left alone.
- **The sites you allowed are yours, not the file's.** A deck can name websites: a list from a link has an address (`word_lists.url`), and the setting `linkHosts` holds the sites you said yes to. Somebody else's backup could name any site. So your `linkHosts` row is read before the tables are replaced and put back afterwards, and the backup's is dropped. Every list row must be one the app could have written (`soundListRow()`): a list of the catalogue, which has no address of its own and is always fetched from the address in the code, or a linked list whose address passes today's checks. And `checkLists()` asks a linked list's source only if its site is among those you allowed (`agreedSite()`); otherwise the list's box on Discover says so and offers "Allow" (`allowSite()`, which accepts only the site of a list you have). The same rule holds after "Forget".
- **The pages are tried before it is final.** Inside the transaction the queue, the statistics, the lists, the texts and the tones are worked out once. If one of them fails, everything is taken back.
- **The deck it replaces is kept**, as `data/earlier/deck-<time>.db` (the last five). Going back to it is an upload like any other, so that can be undone too.

**The app's own copies (`lib/deck-copies.js`).** There are two moments when the app changes the whole deck: a backup replaces it, or a new version upgrades its tables. Before each it makes a copy, in `data/earlier/` or `data/before-upgrade/`, and each folder keeps its last five. The time in the file's name says which are the oldest. If the computer's clock was once wrong, some names can lie in the future; counted with the rest, five of those would push out the copy just made. So they are neither counted nor deleted until their date has come.

**When the deck cannot be opened.** Before `openDb()` writes anything, `checkDeck()` opens the file for reading only. A deck last used with a newer version of the app is refused, because this version cannot know what it would damage. A deck that another program is using at that moment is said to be in use, not unreadable: nothing is wrong with the file, and the advice for an unreadable one is to move it away. The lines of `openDb()` after that check read more of the file and write to it, so they can still find it damaged or in use, and say so in the same way. A new deck's tables and its version number are written in one transaction, so a start that is cut off cannot leave a file with the one and not the other. Such errors are marked `forUser`, and `server.js` prints them as a sentence, after whatever SQLite said, for whoever reports it. README.md says what to do in each case.
- **What the running app remembered is forgotten.** Most of what is kept in memory checks by itself whether the database has changed (`deckIndex()` and the like compare SQLite's count of changes). What does not is cleared by hand: why a list's source could not be read (`forgetProblems()` in `lib/list-sources.js`, which also stops a check for changes that was under way), the answers "Write it again" replaced (`forgetRewrites()` in `lib/ai.js`), and the server's note that today's list words could not be added. The page then reloads, and so does every other open tab: it writes a key into the browser's `localStorage`, which the other tabs are told about (`storage` event in `public/app.js`).

### Tables in user.db

| Table | One row is | Key columns |
|---|---|---|
| `notes` | A phrase you are learning | `hanzi`, `card_key`, `pinyin`, `english`, `notes`, `needs_check` |
| `cards` | One way of being asked about a note | `note_id`, `direction`, `state`, `due`, `stability`, `difficulty` |
| `reviews` | One time you answered a card | `card_id`, `ts`, `rating`, `mode`, `duration_ms`, `prev` |
| `tags` | A label you invented, such as "colours" | `name` |
| `note_tags` | One tag on one note | `note_id`, `tag_id` |
| `texts` | A passage you are learning by heart | `title`, `tag` |
| `text_lines` | One line of a text: which note it is, and where it sits | `text_id`, `position`, `note_id` |
| `examples` | An example sentence the AI wrote for a note | `note_id`, `hanzi`, `pinyin`, `english`, `sense` |
| `suggestions` | An AI suggestion, or a dismissed word | `hanzi`, `reason`, `status`, `tag` |
| `ai_cache` | A stored AI answer | `key`, `response`, `model` |
| `splits` | A stretch of Chinese the AI cut into words differently from the dictionary rules | `text`, `words` |
| `opinions` | What you thought of something the AI wrote | `kind`, `verdict`, `reason`, `text`, `context` |
| `word_lists` | A ready-made list you fetched | `id`, `tag`, `placement`, `paused`, `extra_day`, `extra_cards`, `notice`, `etag`, `checked_at`, `pending`, `ignored` |
| `list_changes` | One word of a list that its source changed, added or removed, taken in or set aside | `list_id`, `ts`, `applied`, `kind`, `hanzi`, `before`, `after`, `note_id`, `card`, `card_before`, `card_after` |
| `list_words` | One word of a fetched list | `list_id`, `position`, `key`, `hanzi`, `pinyin`, `senses`, `met` |
| `settings` | One setting | `key`, `value` |
| `tone_pairs` | A tone pair you have met on the Tones page | `pair`, and the same scheduling fields as a card |
| `tone_answers` | One answer on the Tones page | `ts`, `pair`, `heard`, `right`, `word`, `practice` |
| `mixups` | A word you typed in place of a card's answer | `note_id`, `word`, `count`, `last_at` |

**Why notes and cards are separate.** A phrase has one set of facts (characters, pinyin, meaning) but several things to remember, and you forget them at different rates. So each gets its own card with its own schedule, told apart by `cards.direction`:

| `direction` | You are shown | You recall |
|---|---|---|
| `zh2en` | the Chinese | the meaning |
| `en2zh` | the English | the Chinese |
| `listen` | nothing: the Chinese is spoken | what you heard, typed as pinyin with tones or as characters |
| `next` | the lines before it in a text | this line (only notes that are a line of a text have this card) |

Editing the note fixes all its cards at once. This is the same model Anki uses. The list lives at the top of `lib/notes.js`; which kinds are studied is decided by `SCOPE` in `lib/scheduler.js` from the settings.

**Texts.** A text adds no new kind of thing to review. Each line is an ordinary note, so search, tags, breakdowns and the schedule work on it unchanged. `texts` holds the title and `text_lines` says "note 40 is line 3 of text 2"; every line also carries the title as a tag, which is how Review narrows to one text. The text remembers the name of that tag in its own column (`texts.tag`), and `renameTag()` updates it, so renaming the tag does not cut the text off from it; the title itself stays. A word list keeps its tag the same way (`word_lists.tag`), and its tag cannot be deleted while the list is fetched, because the list would put it straight back on the next card it makes. Notes are created in line order, and new cards are introduced in creation order, so a text is learned from its first line onwards. A line whose characters match a card you already have reuses that card. One limit: a note has at most one `next` card, so a line that occurs twice (a refrain) is asked about once, with the lines before its first occurrence as the cue.

**A guess is marked as one.** The preview fills each line's box with the dictionary's word-by-word version, so that you have something to correct. If you save with a box untouched, that line is still nobody's translation, and its card gets `needs_check` (the "check" chip), like any card whose meaning the dictionary filled in. The page says which lines those are (`guessed` on each line it sends); a line you typed, or one the AI wrote, is not flagged. Without this a guess such as "I · 's · book" would be stored looking like a finished translation.

**The cue after a refrain (`cueFor()`).** A "what comes next" card shows the two lines before the one it asks for. After a refrain that is not enough: the refrain ends the same way every time, and a different verse follows it each time, so the same two lines would be the question for two different answers. `cueFor()` checks whether the same lines stand before another line elsewhere in the text. If they do, it adds `since`: the last line before them that the text has only once (usually the end of the verse before the refrain), which tells the two places apart. The page shows it smaller, above the two lines, with a "⋯" between them when lines are left out in between (`since.skipped`). When the two lines are enough, `since` is null and the card looks as before.

**Examples.** The sentences listed under "In context" come from two places. Longer cards and text lines that contain the word are found by a query each time (`instr(card_key, …)`), so nothing is stored for them and they can never go stale. Sentences written by the AI are saved in `examples`, so each word is paid for once; asking again replaces them. The AI's sentences are listed first, then the ones found in the deck: a review shows only the first four (`REVIEW_SHOWS`), and sentences you asked for should not be pushed out of sight because several cards happen to contain the word. A sentence that is both saved and a card of yours is listed once. A saved sentence is shown only while it still contains the card's word: if you change a card's characters to another word, the sentences written for the old word are hidden. They are not deleted, so changing the characters back brings them back.

The AI is asked to build its sentences from words you know, so it is sent up to 150 short cards: the ones you have studied first (newest first), then cards you made or imported yourself and have not studied yet. A card made by a word list or a text that you have not studied is never sent. It is in the deck only because the list put it there, and a sentence built from it would be made of words you have not met.

**Sentence cards (`isSentence()` in `public/shared/limits.js`).** A card of more than six Chinese characters is a sentence already. The AI is not asked for examples of it: a sentence that contains your whole sentence teaches little and costs a request. So its page has no "Ask for examples" button, and `generateExamples()` refuses such a request with a 409 (the page hiding the button is a courtesy; the server's refusal is the rule). What the deck holds is still shown, which for a sentence means a line of a text that contains it. When nothing is found, a sentence card has no "In context" section at all, where a word card shows the section with its button. The rule lives in `public/shared/` because the page and the server must give the same answer.

**Why tags need two tables.** A note can have several tags, and a tag can be on many notes. A single `tag` column on `notes` could hold only one, and a comma-separated list in that column would be awkward to search and rename. The standard answer is a third table with one row per pairing: `note_tags` says "note 12 has tag 3". Finding a tag's cards, or a card's tags, is then one lookup in that table. Renaming a tag changes one row in `tags` and every card follows. The code is in `lib/tags.js`.

**Tags and review.** Choosing a tag on the Review page only filters which cards the queue offers (the `SCOPE` condition in `lib/scheduler.js`). Progress lives on the card, never on the tag, so a card with two tags has one schedule and is done for both once reviewed. The daily limit of new cards is likewise counted across the whole deck.

**Tags elsewhere.** Stats has a "By tag" table (`stats()` in `lib/stats.js` joins `note_tags` to `cards` and `reviews`). On Discover, the AI can be asked for ideas to grow one tag: the tag's name and cards are sent along with the deck, each idea is stored with that tag name in `suggestions.tag`, and adding the idea gives the new card the tag. The offline suggestions do not use tags, because the dictionary knows which characters a word shares with yours but not what topic it belongs to.

**Upgrading an existing database.** `USER_SCHEMA` in `lib/db.js` describes the newest shape of every table, and `CREATE TABLE IF NOT EXISTS` builds it for a brand-new file. It does nothing to a table that already exists, so a change to an existing table is also written as a numbered step in the `MIGRATIONS` list. Every SQLite file has one spare integer called `user_version`; the app stores in it how many steps that file has had. A brand-new file is marked as fully up to date straight away; an existing file runs only the steps it is missing, when the app starts. To change the schema: edit `USER_SCHEMA`, then append one function to `MIGRATIONS`. Never edit or reorder old steps, because existing files have already run them: a change there reaches only a file older than the step. (That was done once, on purpose, for exactly those files. Step 3 gave every note a listening card. Listening has since become a choice, so the step now adds the cards only if the deck's own settings have listening on, and a backup from the app's first weeks no longer comes back with a card per note that nobody asked for.) At start-up all the steps a file needs are one transaction (`upgrade()`), made after a copy of the deck: if one fails, the deck is as it was before the first, and the version of the app you had can still open it. (The corrections to word lists that `repairReadings()` makes afterwards are not part of it: they change single words, and each is written into the list's record of changes.)

**What counts as the same card.** Two cards are the same when their characters, letters and digits match, ignoring punctuation, spaces and capitals (`cardKey()` in `shared/pinyin.js`). So 你好 and 你好！ cannot both exist, nor T恤 and "t 恤"; but 3D打印 and 打印 are two cards, and so are 我叫Tom and 我叫Tim. A plus or a hash counts when it comes straight after a letter of our alphabet or a digit: 学C, 学C++ and 学C# are three cards, while in 你好+ and #你好 it is punctuation as before. (Until step 11 of `MIGRATIONS` only the Chinese characters counted, and until step 12 no plus or hash did, so those clashed; each step works every stored key out again, for cards, list words and recorded mix-ups. Step 12 also changes the mark on the look-alike cards kept from the app's first weeks, whose key ended in `#` and their number: it is `|` now, which no card's text can give, so a card that really is written 卡拉OK#12 cannot have a look-alike's key. And when the other card of such a pair is deleted, or its characters are changed, the look-alike takes the ordinary key: `freeKey()` in `lib/notes.js`, and step 13 for the decks where the other card was gone already. Otherwise nothing would find the card by its characters, and a file or a word list with them would try to make it a second time.) Each note stores that key in a second column, `card_key`, which has a `UNIQUE` index. An index is a sorted lookup table the database keeps beside the real one: it makes "is there a note with this key?" instant however big the deck is, and `UNIQUE` makes the database itself refuse a second note with the same key. So the rule holds even if some future code forgets to check. `createNote` and `updateNote` in `lib/notes.js` look the key up first so they can give a friendly message, and the Add page, suggestions and statistics compare the same way (`cardKey()`). The pinyin is stored with tone marks: if you type tones as numbers ("ni3 hao3"), `createNote()` and `updateNote()` store "nǐ hǎo" (`numbersToMarks()`), because the tone colours and the Tones page read the marks.

**Why a review log.** `reviews` is not needed to work out when a card is next due; `cards` already has the current state. It exists so statistics can be computed, so undo is possible (`prev` stores the card as it was before the answer), and so the scheduler's parameters could one day be tuned to your own memory. The queue reads it for two things, both about today only: which phrases were already studied today (their other cards are held until tomorrow), and how many new cards you have met today, for the daily limits. An answer was "a new card met" when its `prev` says the card had never been studied (`prev.state = 0`). So a word you marked as known in a list's check never counts against a limit: its cards start out as reviews. And because only today's rows are read, the count stays quick however long the log grows.

**What is not stored.** There is no table of characters you know and no table of radical counts. Those are computed from `notes` each time (see section 6). With a few hundred cards this takes milliseconds, and stored copies could drift out of sync with the notes.

### Reading the SQL

Queries look like this one, simplified from `nextCard()` in `scheduler.js`:

```sql
SELECT c.*, n.hanzi, n.pinyin, n.english
FROM cards c JOIN notes n ON n.id = c.note_id
WHERE c.state = 2 AND c.due < :dayEnd
ORDER BY c.due LIMIT 1
```

Read it as: take cards (`c`) together with the note each belongs to (`n`); keep those in review state that are due before the end of today's study day; return the earliest one. `:dayEnd` is a *named parameter*: the code supplies its value separately (`.get({ dayEnd })`), and SQLite treats it strictly as data. Values are never pasted into the SQL text, which is what makes it impossible for odd input to change the query.

`tx(db, fn)` in `db.js` runs several writes as one *transaction*: either all of them happen or none do. `answer()` uses it so a card can never be updated without its log row. If a transaction is already open, `tx` joins it: saving a text is one transaction that calls `createNote` (itself a transaction) once per line, and a failure on line 9 undoes lines 1 to 8 as well.

A query can also call a function of ours. SQLite has no way to strip tone marks, so `openDb()` registers the JavaScript function `plainPinyin` under the name `plain_pinyin`, and the card search uses it to match `huang mao` against a stored `huáng máo`.

## 4. Spaced repetition (`lib/fsrs.js`)

The idea: review something just before you would forget it, and each successful review lets you wait longer.

The app uses **FSRS**, the algorithm in current versions of Anki. It keeps two numbers per card:

- **Stability**: how many days until your chance of recalling the card falls to 90%. This number grows with each success.
- **Difficulty**: from 1 to 10, how hard this card is for you. Harder cards gain stability more slowly.

From stability, the chance of recall after `t` days follows a forgetting curve (`retrievability()`), and the next interval is the point where that curve crosses your target (90% by default, changeable in Settings).

What each button does to a card in long-term review:

| Button | Stability | Difficulty | Next step |
|---|---|---|---|
| Again | drops sharply | rises | back in 5 minutes, counted as a lapse |
| Hard | grows a little | rises slightly | shorter interval |
| Good | grows | unchanged | normal interval |
| Easy | grows a lot | falls | longer interval |

New cards first pass through short **learning steps** (1, 5, 10 minutes) so you see them a few times in the first session before they move to day-scale intervals.

`schedule(card, rating, now)` is a *pure function*: it takes a card and returns the new values without touching the database. That makes it easy to test (see the tests) and lets `preview()` call it four times to show the interval on each button.

**Why FSRS instead of the older SM-2.** SM-2 multiplies the interval by a fixed "ease" factor. FSRS models forgetting directly, handles late and early reviews properly, and has been measured to need fewer reviews for the same recall. The constants in `W` are published defaults fitted to a large number of learners.

### The queue (`lib/scheduler.js`)

`nextCard()` picks in this order:

1. Cards in a learning step that are due.
2. Review cards that are due today, most overdue first (counted to the end of today, and weighed against how long each was remembered).
3. A new card, if today's limit is not used up. There are three limits: one for your own cards, one for cards made by a word list and one for the lines of a text (section 7).
4. A learning card due within 20 minutes, so a session can finish.

A few details worth knowing:

- The study day starts at 04:00, so a late-night session counts for the day you started it.
- A review is due for the whole of its study day, from 04:00. A card answered at 21:00 and due tomorrow is there tomorrow morning, not only from 21:00 on. The date saved with the card is as exact as before: only the question "is it due yet?" looks at the day (`opensAt()`, `isDue()` and `dayEnd()` in `lib/scheduler.js`, which every place that asks the question uses). A card you are still learning, or learning again after forgetting it, comes back after minutes and keeps them. And a review answered today is never due again before tomorrow (`reschedule()`): that only matters on the day the clocks go back, which has 25 hours, so that "a day later" can still be today.
- A new card is held back if another card of the same note was studied today. Otherwise seeing 中 → EN would give away EN → 中, or the listening card, a minute later. A note therefore takes two days to introduce fully, three with listening cards on (one more for a line of a text).
- A word not met yet is also held back if it looks or sounds like a word met for the first time today (see "Easy to mix up" in section 7).
- The "new" number on the Review page counts what can really still come today. That is fewer than the new cards not held at this moment, because showing one card makes others wait. Three things are allowed for in `counts()`: a phrase gives one new card a day; a phrase whose other card is due right now will have it answered first (due cards always come before new ones), and is held from then on; and a word that resembles one taken before it in the queue will be held once that one has been met (`showableNew()`; with "Easy to mix up" off there is no such holding, and `countReady()` counts the phrases, each once even when it is both a card of your own and a line of a text). A card being learnt whose step ends only later today changes nothing, because the new one can be shown before it (a review due later today is due already).
- New cards come in the order their notes were created, and within a note in the order `zh2en`, `en2zh`, `listen`, `next`. This holds across the three limits: a phrase whose limit is full is passed over, and the next phrase with room is taken.
- A `next` card is handed to the page with its `cue` (title, position, the one or two lines before it, and after a refrain an earlier line that says which verse this is), and every card with up to four example sentences.

**Why a large pile of new cards does not slow the queue down.** Cards that are due are found through an index (`cards_due`): the database goes straight to them, however large the deck. New cards are harder, because whether one can be shown depends on rules no index answers: was another card of its phrase studied today, does its word resemble one met today. Checking every new card would take longer the more of them wait, and a file of 20,000 words adds 60,000.

So `counts()` and `nextCard()` never look at all of them. `newCards()` reads the new cards one at a time, in the order they will be offered, checks each only when it is reached, and stops as soon as the question is answered: today's limits are full, or a card is found. Three things make that possible:

- **An index in the right order.** `cards_new` holds only the new cards, phrase by phrase, so "the next new card" is a lookup, not a sort. (An index declared with `WHERE state = 0` is a *partial* index: a card drops out of it the moment it is studied.)
- **One stream per pool.** Each pool has its own limit, so once your own limit is full the reading would carry on in search of a list card, and in a deck without any it would go through the whole pile to find that out. Instead each pool is read through an index that leads straight to its cards (`notes_source` for list and text phrases, `cards_new_next` for "what comes next" cards, `note_tags_order` when one tag is reviewed), and the streams are merged back into one order. A pool nobody asks about is not read, and an empty pool ends at once.
- **The explanation only where it is shown.** Three of the numbers (`newTotal`, `newHeld`, `newHeldAlike`) explain why new cards are waiting. They need the whole pile counted and every waiting word compared with today's, and only the "done for now" screen shows them. The pages therefore ask with `why: 'whenDone'`, and they are worked out only when no card can be shown.

The count and the card come from the same walk, so the page cannot promise a card that does not come. The order is by the phrase's number, which is the order phrases were created in: a new note always gets a number larger than every existing one.

## 5. Text: pinyin, words and the breakdown tree (`lib/dictionary.js`, `lib/breakdown.js`)

### Pinyin format

Pinyin is stored as one syllable per Chinese character, separated by spaces: `wǒ tóng yì`. This simple rule is what lets the interface line each syllable up above its character and colour both by tone. Latin letters and punctuation in a phrase are skipped.

### Splitting a phrase into words

Chinese has no spaces, so the same characters can often be cut in more than one way. `把手机` is either `把手 | 机` ("handle" + "machine") or `把 | 手机` (the word 把 + "phone"). `segment()` looks at every possible way to cut the phrase into dictionary words and picks one with two rules:

1. **Fewest words.** This keeps known words whole: `没关系` stays one word, not three characters.
2. **Most common words**, when several splits are equally short. The reference database has a frequency rank for the 11,000 HSK words, and `手机` is far more common than `把手`, so `把 | 手机` wins. The same rule turns `说中 | 文` into `说 | 中文`.

Trying every split one by one would be slow for a long sentence. The code works left to right and remembers the best split of the first 1, 2, 3… characters, building each from the shorter ones (a method called dynamic programming).

It is still a guess made without understanding the sentence. `把手洗干净` ("wash your hands clean") comes out as `把 | 手洗 | 干净`, because `手洗` ("hand-wash") is a dictionary word and that split is the shortest; the right one is `把 | 手 | 洗 | 干净`.

**The AI corrects the guess.** When the AI explains a sentence ("How this sentence works"), it also cuts the sentence into words, because it has read the whole of it. `saveSplit()` checks that cut and stores it in the `splits` table of `user.db`, and from then on `segment()` uses the stored cut for that stretch of characters: in the breakdown tree, in the offline pinyin, everywhere. No further request is made, since the cut is now in your database (and the explanation itself is in `ai_cache`).

The AI's cut is trusted only as far as it can be checked:

- Its words must add up to exactly the characters of the sentence, and no word may reach across punctuation. Otherwise the whole cut is ignored.
- A word of several characters must be in the dictionary. One that is not is cut by the two rules above. So the AI chooses between cuts the dictionary allows and cannot invent words the tree could not look up.
- Only a cut that differs from the rules is stored, so the table holds corrections and nothing else.

**Verbs pulled apart.** Many Chinese verbs are an action plus a thing (`放鸽子`, "release a pigeon", means to stand someone up), and other words can go between the halves: `放我鸽子`, "stood *me* up". The cut `放 | 我 | 鸽子` is correct, but the dictionary then explains "release" and "pigeon" separately. Offline, `pulledApart()` in `lib/grammar.js` adds a note joining them again. It looks for a one-character word, then one to three words from a short list (pronouns, 了, 过, 个, 的, small amounts), then a word that together with the first is a verb in the dictionary. The list is short on purpose: a missed case costs nothing, a wrong note misleads.

### Choosing a reading

Many characters have several readings (得 is `de`, `dé` or `děi`). Offline, the app uses the dictionary's reading for the word, a short table of preferred readings for characters standing alone, mostly grammar particles (`PREFERRED_READING`), and otherwise the most common reading of the character. This is a guess. The meaning the app supplies when a card has none (`autoEnglish()` in `lib/dictionary.js`) goes by the reading, where one was given (a file's pinyin column, or what you typed in the pinyin box): 便宜 with the pinyin "piányi" is "cheap", and with "biànyí" it is "convenient". `meaningAs()` finds the dictionary's entry with that reading. Two things are left out: entries that only point at another word or name a surname ("variant of…", "surname Shan"), and, when the pinyin has no tones, letters that fit two readings (干 "gan" is both gān, dry, and gàn, to do), because then there is nothing to choose by. In both cases the usual meaning stays. Pinyin that is the usual reading changes nothing either, because the app's own short meaning is the better one then: for 那 read "nà" the dictionary's first entry says "then". (Measured on the HSK lists: giving each word its own usual pinyin changes no meaning.) A single character read another way, 长 with "zhǎng", takes the meaning of that reading, "to grow; chief; elder", from the small-words table below if the character is in it and otherwise the first few meanings of the dictionary's entry (`someSenses()`). On the Add page the form asks again when you change the pinyin (`/api/breakdown?text=…&pinyin=…`), as long as the English is still the automatic one; English you typed is never replaced. A word written with letters or digits of its own is looked up as written: T恤 is "T-shirt" and AA制 "to split the bill", while their characters alone are other words. The AI does better because it reads the whole phrase, which is why the Add page offers "Draft with the AI" and why `scripts/polish.js` was run once over your imported deck.

**The small words of grammar (`lib/small-words.js`).** The reference data explains these badly for a learner. The character table gives a character's oldest meaning first, so 的 is "aim, goal", 和 is "harmony, peace" and 离 is "rare beast"; the dictionary lists every use on record, so 把 starts with "to hold; to grasp". In a sentence each of these does one plain job, and a table written by hand says what that job is: about 110 words, from 的 ("'s; links a description to the noun after it") to 一直 ("all along; always; straight on"). `lookupWord()` asks the table before the reference data, so the meaning shows wherever the app describes a word standing by itself: a word of a sentence in the breakdown tree, the meaning drafted when you add a card without AI or import a file without meanings, the words of a text, and the facts handed to the AI. A character read in several ways has one meaning per reading (得 is "de", "děi" or "dé"), and `smallWord()` finds the reading however the card's pinyin writes it: with a tone number ("ba3"), with punctuation stuck to it ("ma?"), or without its tone, as these words are often written ("ge" for gè), when only one listed reading has those letters.

Three rules keep it honest:

- **Only for a word standing by itself.** A character inside a longer word keeps its meaning as a character: 的 in 目的 still shows "aim", because there it is not the particle. The breakdown tree applies the table to the words of a sentence, never to the characters under a word.
- **The meaning goes with the reading.** 得 is "links a verb to how it is done" read `de`, "must" read `děi` and "to get" read `dé`. The table has one meaning per reading, and the tree picks by the card's own pinyin when the card has it, otherwise by the usual reading. A reading the table does not list falls back to the reference data.
- **Nothing is overwritten.** The side panel of a character still shows the character's own meaning and the full dictionary entries; it adds a line "By itself in a sentence" with the table's meanings.

The part of an entry before the first ";" or "," is what stands for the word in a word-by-word draft (我的书 becomes "I · 's · book", where it used to be "I · aim · book"), so it is kept short. `test/smallwords.test.js` checks every entry: the word is in the dictionary, each reading is one the dictionary knows, the usual reading has a meaning, and no meaning is longer than the tree has room for.

### The breakdown tree

`breakdown(text)` returns a tree of plain objects:

```
phrase ─▶ words ─▶ characters ─▶ components ─▶ smaller components
```

The component data comes from Make Me a Hanzi, where each character has a decomposition such as `好 = ⿰女子`. The `⿰` symbols describe layout (left-right, top-bottom); `componentsOf()` drops them and keeps the parts.

Each node carries:

- `seen`: how many of your notes contain it. This drives the solid versus dashed outline.
- `inChars`: for a component, how many characters in your deck contain it.
- `role`: `radical`, `meaning` or `sound`, when the data says so. Most characters are a meaning part plus a sound part, and seeing that is the main payoff of breaking them down.

### "Why it is built this way"

The side panel shows a reminder sentence for any character or word. It has two sources:

- `offlineWhy()` builds a short sentence from the reference data alone: the recorded origin hint, or "X gives the meaning; Y gives the sound". It appears instantly and works offline.
- `explainWhy()` in `lib/prompts.js` sends the same facts (`whyFacts()`) to the AI and gets a fuller sentence, which takes the short one's place. The answer is cached, so each character is asked about once, and a cached answer is shown at once. For a character not asked about yet, the setting `autoWhy` decides: off (the default), the panel shows a button "Ask … why"; on, it asks as soon as the panel opens, and if that request fails the button appears in its place, so that pressing it says what went wrong. The panel first requests `/api/why?ai=saved`, which never sends anything to the AI.

The AI is given the recorded etymology and told to keep history and memory tricks apart: when a part is only there for its sound, or the real origin is obscure, it has to say so. Without that instruction a model will happily invent a plausible story for every character.

**Why components stop where they do.** Decomposing all the way down ends in single strokes (二 into 一 and 一), which teaches nothing. A component is opened further only if one of its own parts is itself a compound.

### How a sentence works (`lib/grammar.js`)

The tree answers "what is this piece?" from the dictionary, one word at a time. It cannot say why 会 stands before 说 in 他会说中文, or what 得 is doing in 说得还挺好, and it can mislead: the dictionary's commonest entry for 得 is *dé*, "to obtain". Two things address this.

- **Readings come from the card.** `breakdown(text, idx, pinyin)` takes the card's pinyin; when it has one syllable per character, the words and characters of the tree use it, so 得 shows as *de*. Text that is not a card yet (the Add page) still gets dictionary readings.
- **Sentence notes.** `sentenceNotes()` walks through the sentence in the order it is read. The AI cuts it into two to five chunks and says in everyday words what each means and why it is there; for a word that looks unnecessary it adds what the sentence would be without it; it ends with two new sentences built the same way ("Say it yourself"; each can be added as a card with one click, and each of its words opens the side panel, where that word alone can be added: the server sends the sentence's words with it, cut the way a breakdown tree is), and the sentence cut into words with one line per word on its job, which goes into the tree (the cut is saved too; see "Splitting a phrase into words"). Every piece of Chinese in the explanation is followed by its pinyin in brackets. A fixed expression or slang gets a memory picture instead of a rule, offered as a picture and never as the phrase's history. The wording of the prompt (`explainSentence()` in `lib/prompts.js`) was chosen by trying ten alternatives on the same sentences. Offline there is a short general note for each common function word (`会 + verb`, `verb + 得 + description`), from the table in `lib/grammar.js`, and a note for a verb whose halves were pulled apart (`放 … 鸽子`).

**The AI is asked only when you press the button.** For many sentences the built-in notes are enough (that 吗 makes it a question), so an explanation is not requested just because a breakdown was opened. The page (`ui/grammar.js`) first asks with `?ai=saved`: the server answers with the AI's explanation if this sentence was explained before, which costs nothing because it is in `ai_cache`, and otherwise with the built-in notes. In the second case the box shows a button, "Ask … to explain this sentence", which asks with `?ai=1`. `askJson()` has a `savedOnly` option for the first kind of request: it looks in `ai_cache` and never sends anything.

When the AI's per-word roles arrive, `applyRoles()` puts them into the tree in place of the dictionary meanings, but only if they match the tree word for word.

### How much of the tree is showing

A long phrase makes a tree too big to take in, so the page does not have to draw all of it. The server always sends the whole tree; what is open is decided in the browser, by the small functions in `public/shared/tree-depth.js`:

- The **breakdown depth** setting (`words`, `chars` or `parts`) says how far a tree opens at first.
- Three buttons above each tree change the depth of the whole tree.
- A small + or − under any node opens or closes just that node, one layer at a time.

A drawn tree remembers its depth and the nodes you changed by hand in a small object (`newTreeState()`). Nodes are remembered by position ("second child of the first word"), not by object, so the memory survives the tree being fetched again, for instance after you add a card from the side panel. Review keeps one such object per card on screen; the card's page and the Add page keep one too.

**Why the tree is computed and not stored.** `deckIndex()` scans all notes once and builds lookup tables (character → notes, component → characters). Adding or deleting a card needs no bookkeeping: the next request simply sees the new deck. The index is kept between requests and rebuilt only when the database has changed: SQLite counts every row this program writes (`total_changes()`) and notices writes by other programs (`PRAGMA data_version`), so comparing those two numbers with the ones noted when the index was built tells whether it is still right.

## 6. Statistics (`lib/stats.js`)

Every number on the Stats page is derived on request:

- **Characters, radicals, components** come from walking the notes and their decompositions.
- **Activity, recall rate, time per card, minutes today** come from the `reviews` log. Minutes are rounded, so a first quick answer would read "0 minutes" beside "1 review"; the page writes "<1" for that case.
- **Forecast** counts cards by their `due` date.
- **Cards are counted only in the directions chosen in Settings**, and listening cards only while they are switched on (`studiedDirections()` in `lib/scheduler.js`), so "coming due" never lists cards Review will not offer. The Cards page goes by the same cards when it says where a card is in its life (`listNotes()` in `lib/notes.js`): studying one direction only, a card would otherwise say "started" for ever, because its card of the other direction stays new.

The difference between the "Radicals" and "All components" tabs: a character has exactly one official radical (the one dictionaries file it under), but may contain several components at several depths.

## 7. Suggestions (`lib/suggest.js`)

Both kinds of suggestion follow one principle: a good next word is useful and close to what you already know, ideally with exactly one new character.

**Offline.** For every word in the HSK list, count how many of its characters are in your deck. Keep words with at most one unknown character, rank by how common the word is, and limit how many hang off the same known character so the list stays varied. Words already inside one of your phrases are skipped, and so are the words of a list you fetched: those arrive as cards by themselves.

**The AI.** The server sends cards from your deck (characters and meanings only) and asks for opposites, missing members of sets, same-topic words, register variants, and words that reuse a character you know, each tied to a specific card with a one-line reason. The reply is then checked by code: duplicates are dropped, pinyin that is empty or has the wrong syllable count is replaced from the dictionary (`pinyinFits()`), and new characters are counted the same way as offline.

**Which cards are sent (`deckSelection()`).** Not the whole deck: at a few thousand cards that would be tens of thousands of tokens on every click, and more than many chatbots accept. The AI needs the deck for two things, to see what you collect and at what level and to have cards to hang ideas on, and at most 150 cards do both. They are chosen in this order until that budget is full:

1. when you asked about one card: that card and the cards sharing a character with it;
2. your own cards added in the last month, newest first (at most 50);
3. your own cards you have studied, then your own cards not yet studied, then list cards and lines of texts you have studied.

"Your own" means every card that did not come from a word list or from a text you learn by heart. A list card says nothing about your taste, and one you have not studied is not something you know, so those are never sent, and the same goes for a line of a text until you have studied it: the AI is told the name of the list instead ("has HSK 1, do not suggest its words"). Only a ready-made list is named: the name of a list from a link is one you chose, says nothing about its words, and is not sent. When a group in step 3 does not fit, its cards are taken two ways in turn. One is the least explored card: one that shares characters with few other cards and that few earlier suggestions were hung on, which pulls ideas towards corners of the deck nothing has grown from yet. The other is drawn at random, so the selection also resembles the whole deck and two requests in a row differ. For a tag, the tag's cards are sent (the newest 150) plus at least 30 others to show your level.

Not suggesting what you already have does not depend on what the AI was shown: `store()` drops any idea that is a card, was suggested before, or is waiting in one of your lists. The list of earlier ideas the AI is asked not to repeat holds the ones still waiting on Discover and the ones you dismissed, the newest 200.

**Why both.** The dictionary knows which characters words share but not that 早安 is the counterpart of 晚安. The AI knows that, but needs a network and credits. The offline list is always there.

### Word lists (`lib/wordlists.js` and three files beside it)

A word list is somebody else's selection of useful words, here the levels of the HSK syllabus. Five decisions shape the code.

The code is four files, and each builds only on the ones before it in this table. `list-updates.js` may import from all of the others and `list-sources.js` from none of them, so no two depend on each other and each can be read by itself. A test in `test/list-sources.test.js` reads their import lines and fails if one points the wrong way.

| File | What is in it | Functions named below |
|---|---|---|
| `lib/list-sources.js` | The internet and the file: nothing about cards | `CATALOGUE`, `readList()`, `readLinkList()`, `readUpTo()`, `cardPinyin()` |
| `lib/list-wording.js` | What a list gives a word's card | `mergeSenses()`, `readyFields()`, `newCardFields()`, `rewordCards()` |
| `lib/wordlists.js` | The lists you have, and words becoming cards | `fetchList()`, `addLink()`, `feedLists()`, `moreNow()`, `judgeWord()`, `listLists()` |
| `lib/list-updates.js` | A list changed at its source | `checkLists()`, `diffList()`, `listUpdate()`, `applyListUpdate()`, `repairReadings()` |

**The words are not in the app.** `CATALOGUE` holds only a description of each list and its address. `fetchList()` downloads the one you asked for, a small CSV file (a table written as text, read by `parseCsv()`), and stores it in `list_words`, most common word first. The order comes from the frequency rank already in the reference database. A downloaded file is somebody else's data, so `readList()` checks every row and skips whatever is not shaped like a word.

**The meanings come from a learner's list, not from the dictionary.** The lists and their English are [Pandarin's](https://pandarin.me) (CC BY 4.0). The first version took the meanings from CC-CEDICT, the dictionary behind the rest of the app, and that failed in an instructive way. A dictionary records every sense a word has ever had, in no order of usefulness: its entry for 给 begins "to; for; for the benefit of" and reaches "to give" fourth; 只 came out as "grain that has begun to ripen". Cutting an entry to card length keeps whatever happens to come first. On the 137 single characters of HSK 1, that missed the everyday meaning of about 12 and was noisy for 10 more; Pandarin's list missed none. The dictionary is still the right tool for what it is used for elsewhere: pinyin, splitting, and looking a word up. The pinyin on a list card is also still the app's own, one syllable per character; the list is only asked which reading is meant (`cardPinyin()`). For a single character, 只 is zhī on this list and the dictionary cannot know that. For a longer word, the dictionary sometimes has two entries with different sounds, and the app's first choice can be the wrong word: 便宜 is "biàn yí" (convenient) or "pián yi" (cheap), 重点 "chóng diǎn" (to recount) or "zhòng diǎn" (key point). When the list's letters differ from the app's, the dictionary entry with the list's letters is used, and failing that the list's own reading cut into syllables.  A list fetched by an older version holds the old pinyin in your copy, beside the reading the list gave, so `repairReadings()` works it out again once when the app starts, with nothing downloaded: a card a list made that still carries the old pinyin follows (only its pinyin: nothing about when it is due), pinyin you edited is left alone, and each repaired word is written to the list's record of changes. The repair's "done" mark carries a number, which goes up whenever `cardPinyin()` learns something more, so that lists stored before that are gone over once again. When the letters are the same and a tone differs (`sameLetters()`), the list's tone is taken for that syllable, with two exceptions. 一 and 不 change tone in speech and the list writes the changed tone ("búyào"); the app keeps the tone the character has on its own ("bù yào"), as it does everywhere else. And where the app writes a syllable without a tone and the list writes one (学生: "xué sheng", the list "xuéshēng"), the app's is kept. The other way round the list is followed: the list is a learner's list and marks the neutral tone the way the word is said, so 东西 is "dōng xi" (thing; "dōng xī" would be east and west), 妻子 "qī zi", 告诉 "gào su", 地方 "dì fang". Any other difference is another reading of that character: 结果 is "jié guǒ", not the "jiē guǒ" of the dictionary's first entry (to bear fruit). A single character takes the list's reading as written, marked consonants included (嗯 is "ǹg"). Across the syllabus (about 11,000 words) the list changes the pinyin the app would have chosen alone for 94 longer words, 74 of them a neutral tone, and for 81 single characters.

**A word can be on two lists with two meanings.** The syllabus lists 只 at level 1 (zhī, "measure word for animals") and again at level 3 (zhǐ, "only"). Each list keeps its own meanings for a word in `list_words.senses`. What an HSK card says is worked out from the HSK lists you have fetched (`readyFields()`): the meanings of all of them in level order, a different reading marked in brackets (`mergeSenses()`). So with HSK 1 alone the card says "measure word for animals". Fetching HSK 3 later changes it to "measure word for animals; (zhǐ) only", but only if the card was made by a list and still says exactly what the lists gave it: a meaning you edited is yours and is left alone. The cards that changed are written to `word_lists.notice`, and the Discover page lists them until you press "Got it".

**A list's tag is its own.** A list puts its tag on every card it makes, and the tag is how you review the list alone. So no other tag may have that name: `fetchList()` refuses a ready-made list while a tag of yours called HSK 1 is on other cards, or while another list uses that tag (after you renamed HSK 1's tag to HSK 2, say), and asks you to rename the tag first; `renameTag()` refuses to rename a tag into a list's, also when the list has made no card yet and the tag does not exist so far. A list from a link is refused under such a name when it is added (`nameProblem()`, `tagProblem()`).

**A list word is not a card.** Nothing is added to your deck by fetching. A word becomes a note, with its cards, only when one of three functions makes it: `feedLists()` (the daily pace), `moreNow()` (ten at once) or `judgeWord()` (the check). No column records which words have become cards. A word is "waiting" exactly while no note has its characters: `list_words.key` is compared with `notes.card_key`, the same key that forbids duplicate cards. Two things follow for free: a card you made yourself counts for the list, and deleting a card makes its word wait again, which is how the check page undoes a verdict.

**The tag follows the list, not the other way round.** Which words belong to a list is decided by `list_words`. The tag is only a label put on the cards so the Review page can filter by it: on fetching, for the cards you already have, and in `createNote()` for every card made later, by any route. Removing the tag from a card does not take the word out of the list's progress.

**Three limits on new cards (`allowances()` in `lib/scheduler.js`).** A note made by a list has `source = 'list'`, and a line of a text has `source = 'text'`. New cards are counted in three pools: your own, the lists', and the texts' (a text's lines and every "what comes next" card). Each pool is counted against its own setting (`newPerDay`, `listNewPerDay`, `textNewPerDay`), so none can use up another's day. With `oneNewLimit` on there is one pool, limited by `newPerDay`. `feedLists()` runs before the queue is read and makes just enough notes for today's list limit to be usable: it compares the limit with `readyNewNotes()`, the number of phrases that have new cards left and have not been met as a new card today. A phrase whose new cards are merely held today, because an ordinary review of it was answered, still counts; otherwise the list would send a fresh word in its place and words would arrive faster than the pace says. The count stops as soon as it reaches the number of slots left today (`atMost`): the question is only "are there already enough?", and this runs before every review card, so it reads a handful of cards through the same ordered streams the queue uses and not every new card in the deck. Because a phrase shows only one new card a day, the 10 cards a day the setting starts at work out at 5 new words a day with the two kinds of card that are on to begin with, and at about 3 when listening cards are on as well. "More now" stores how many words it added in `word_lists.extra_cards` together with the day, and the limit grows by that much for that day only.

**The check (`judgeWord()`).** A word you say you know still gets cards, but they skip the learning steps: `knownCard()` in `lib/fsrs.js` puts them in the review state with a stability of 21 days, due in 21 and 24 days (and 27 for the listening card, if there is one) so the cards of a word do not answer each other. From then on they are ordinary cards, so a wrong claim corrects itself: "again" at that first review sends the card to relearning. A word you did not know becomes a plain new card. The check is optional per list (`word_lists.placement`).

**The check asks only about words you have probably met (`classify()`).** Asking about all 300 words of a list would be tedious, and your deck already says a lot. Each list word gets a number in `list_words.met`: 2 if the word appears inside one of your cards (我们 inside 我们去吧), 1 if it does not but every character of it is in your cards (今天, when you have 今年 and 明天), 0 if it has a character you have never had. "Your cards" means the ones you made yourself, plus list cards you have started studying or said you knew; a list card still waiting to be studied says nothing about what you know. The check asks about the 2s and then the 1s. The 0s are taken to be new: while the check is on, `feedLists()` and `moreNow()` hand out only those, and hold the others back for you to judge. "Check the rest too" is the same page over the 0s (`?rest=1`), for anyone who knows words the deck gives no hint of.

**When the list changes under the check (`views/check.js`).** The Check page can be open while something else changes the list: another tab, or an update applied on Discover. Two answers of the server say so, and the page treats them differently. If the word just judged is no longer on the list (or became a card meanwhile), there is nothing left to decide about it, and the page moves on to the next word. If the list itself is gone, there is nothing left to check: the page says so and goes back to Discover. Before, each press showed the same error and the same word stayed.

The number is stored, not worked out on every request, so that the questions do not shift under you while the list's own new cards arrive. It is worked out when the list is fetched and again whenever the check is switched on. The column was added after the first version of the lists, which is what step 5 of `MIGRATIONS` in `lib/db.js` is for; lists fetched before it are filled in the first time they are looked at (`classifyMissing()`).

The page shows a list's progress from `listState()`: how many words are cards, how many are solid (every studied card answered and with a stability of three weeks or more), and a finish date, which is the cards still to be met divided by the daily pace.

**When the source changes a list (`checkLists()`).** Pandarin corrects its lists now and then. Asking "has this file changed?" does not need the file. A web server sends a short fingerprint of a file along with it, called an ETag, and the app stores it in `word_lists.etag`. A later request carries that fingerprint in a header (`If-None-Match`), and the server answers either "304 Not Modified" with no content at all, or the new file with its new fingerprint. `server.js` starts this check whenever a page asks for the app's state, which is every time the app is opened or reloaded, without making that page wait; `word_lists.checked_at` keeps it to one question per list every ten minutes. A source that answers, only not with the file, is not the same as no internet: "not found" means the list has moved, and the app says so and that an update of the app is what to look for (`downloadList()` in `lib/list-sources.js`). A source that could not be reached is left alone for the same ten minutes (`failedAt`, kept in memory): otherwise a dead address would be tried at every page you open, and each try can take seconds. Not reaching a source (offline) is kept apart from a source that answered without the file ("not found", a sign-in page): the first is ordinary and the background check says nothing, the second is said on the list's box either way (`answered` on the error). "Check for updates now" waits for a background check that is running before it asks, since only one check runs at a time. The request holds the list's address and the fingerprint, and nothing about you.

**A download has a size limit (`MAX_DOWNLOAD`, `readUpTo()`).** A word list is a few hundred kilobytes. The app reads a download piece by piece and gives up once it passes 10 MB, because a file that large is not a word list and reading it whole would fill the computer's memory. The size a server announces is checked first, to refuse early, but the bytes are counted as they arrive, since a server can announce nothing or less than it sends. When that happens the list's box says so; it is not reported as "could not be reached".

A new file is compared with your copy word by word (`diffList()`): which words were added, removed, or say something else now. If nothing differs, nothing happens. Otherwise the new version is stored whole in `word_lists.pending`, and that is all the check ever does. It does not touch `list_words` or any card. The Discover page shows the waiting change (`listUpdate()`): for every word, what the list said before and after, and what taking it in would do to your card (`cardEffect()`). That function gives one of six answers: no card; a list-made card that would take the new text; a list-made card you reworded, which is kept; a card you made yourself, which is kept; a card for a word the list drops, which is kept; and a card that already says the same. The preview and the update itself both go through it, so what you are shown is what happens.

**A list from a link (`previewLink()`, `addLink()`, `lib/link.js`).** A list of the catalogue comes from one address written in the code. A link is typed by you, and that changes what can go wrong: the app is asked to go wherever the text says. The app runs on your computer, so its requests come from inside your home network. An address such as `https://192.168.1.1/` would reach your router, and `https://localhost:4747/` the app itself, which is how a pasted link could be used to look at things only your computer can see (the trick is called server-side request forgery). `download()` in `lib/link.js` therefore follows six rules, listed at the top of that file, and sends nothing about you. In short:

- Only `https`, and no name or password in the address.
- The name is looked up first (DNS turns `example.com` into numbers), and the request is refused if any of the numbers belongs to this computer or to a private network (`isPublicAddress()`, a list of blocks in `INSIDE`).
- The connection then goes to the numbers that were checked. Node would normally look the name up again when connecting, and a second lookup can give other numbers than the first (DNS rebinding), so the request is given a `lookup` function that returns only the checked address.
- A redirect is not followed by the library. Each new address goes through the same checks, five times at most, and one that leads to another site is followed only if you have said yes to that site (`mayGo`): contacting it shows it your IP address, exactly as the first site.
- One block of addresses is judged by what is inside it. A network with only new-style (IPv6) addresses reaches every old-style site through `64:ff9b::/96`, with the site's real address in the last 32 bits (NAT64). Refusing the block would refuse most of the internet there, so `nat64()` takes the inner address out and judges that.
- The bytes are counted as they arrive (`MAX_DOWNLOAD`), the whole download has thirty seconds, and the file is asked for uncompressed, because a small compressed file can unpack into an enormous one.
- No cookies and nothing about you are sent.

The phone book (`resolve`) and the connection (`request`) are parameters of `download()`, so the tests play the internet: a name that changes its address between check and connection, a redirect to the router, a server that never stops sending.

What comes back is read by the same table reader as the file import (`readTable()` in `lib/csv.js`), then stored like any list (`storeList()`), with its address in `word_lists.url`. The list's id is `link-` plus a fingerprint of the address, so the same address cannot be added twice; the part after `#` and a bare `?` are dropped first, since they never reach a server. Four things differ from a ready-made list:

- *The question per site.* Contacting a site shows it your IP address, so `agreeTo()` refuses a site you have not said yes to (status 409 with the site's name in `askTrust`), before any request is made. The page asks and sends the request again with the sites you agreed to (`trust: ["example.com"]`); a redirect to a second site comes back as a second 409. A yes is kept in the setting `linkHosts` only after the site has answered with a list (`remember()`), so a mistyped name is not remembered, and `forgetSite()` takes one back. A list whose site is not (or no longer) among them stays, but its source is not asked for changes until you press "Allow" on it: the app contacts a site only while your yes stands.
- *Its own order.* A ready-made list hands out the words you have probably met first, then the most common. A linked list keeps its author's order (`waitingWords()`), and when a new version differs only in order, `checkLists()` moves your copy's positions without asking: no word and no card changes.
- *What is not a list.* `readLinkList()` refuses by what a file begins with (markup, JSON, Markdown), a file of more than `MAX_ROWS` lines, and a file without column names whose lines are mostly sentences. The name you give a list is checked against other lists (`nameProblem()`) before the download and again after it, because another tab may have taken the name meanwhile. It is also checked against tags your own cards carry (`tagProblem()`), once the words are known: cards whose word is on the list do not count, since a card you already had was given the list's tag and keeps it when the list is removed, and adding that list again under its old name must work.
- *Reading without freezing.* JavaScript does one thing at a time, and reading costs a dictionary lookup for each word that lacks pinyin or a meaning. `readLinkSteps()` is a generator (a function that can pause at `yield`); `readLinkListGently()` runs it a few hundred words at a time and lets waiting requests go in between. Measured on 20,000 words with neither pinyin nor meanings: 2.7 seconds in all, and never more than about 0.1 second without answering. The lookups themselves keep their prepared statements (`ask()` in `lib/dictionary.js`).
- *What a card says.* Two questions are kept apart, and neither depends on the order you added your lists in.
  - *A new card takes its wording from the list that makes it* (`newCardFields()`), whether through the daily words, "More now" or the check. A ready-made list gives the merged meaning of the ready-made lists (`readyFields()`). A linked list gives its own meaning (`linkFields()`), also when an HSK list has the word; only where the file gave no meaning is the HSK meaning used, and the dictionary's guess (marked "check") when no HSK list has the word either.
  - *A card you have is changed by a list only while it still says what that list gave it.* Nothing is stored about which list a card belongs to: the card's text is compared with what the list said before the change (`cardEffect()`, fed by `changeItems()`). For an update to a ready-made list that is the merged HSK meaning before and after; for an update to a linked list it is that list's own entry. So a card that follows HSK takes an HSK correction whatever a linked list says, and a card that says what its linked list gave it follows that list and shows as "worded differently" in an HSK update. An update to a linked list keeps a card that says what a ready-made list or another linked list says, and a word that leaves a linked list keeps its card.
  - *Adding a list never rewords a card, with one exception* (`rewordCards()`, which only `fetchList()` calls; `storeList()` is the same for both kinds of list and rewords nothing). Fetching an HSK list adds its meaning to cards that still say what the other HSK lists gave them, as before. A card that only has the dictionary's guess takes the HSK meaning in the guess's place and loses its "check" flag (`replaced` in `word_lists.notice`, so the page can say which cards); the same happens, shown in the preview, when an HSK list gains the word in an update. "Still a guess" means a list made the card and its "check" flag is on. Saving a card yourself takes the flag off (`updateNote()` in `lib/notes.js`), also with the meaning unchanged, and such a card is left alone. Adding a linked list rewords nothing.
- *A Google Sheet's link works as copied.* The link in the browser's address bar opens the spreadsheet program, which is a web page. `fileAddress()` turns it into the address of the same sheet as a CSV file (keeping `gid`, which says which of its sheets), and that address is what is stored. Google sends the file from a second site of its own (`doc-…-sheets.googleusercontent.com`); `siteAllowed()` lets your yes to `docs.google.com` cover it, and no other site.
- *Guesses are marked.* A word with no meaning in the file gets the dictionary's, for the word as the file's pinyin reads it, stored with `guessed: true` in its sense; its card is made with the "check" flag, and the flag follows the meaning if the source later supplies a real one.
- *Asking for changes.* The fingerprint (ETag) is used when the server gives one, else the file's date (`Last-Modified`, kept in `word_lists.modified` and sent back as `If-Modified-Since`). A server that gives neither can only be asked by downloading the file and comparing it, which is done once a day, and when you press "Check for updates now".

`applyListUpdate()` takes the change in, in one transaction (all of it or none of it): it replaces the list's words, keeps each surviving word's `met` number, works that number out for the new words only, rewrites the list-made cards that still said what the lists gave them, and gives the list's tag to a card you already had for an added word. It deletes no card and changes no schedule; a new word becomes a card later, at the list's daily pace. `ignoreListUpdate()` changes nothing and remembers the version, so it is not offered twice: by the source's fingerprint, and by a fingerprint of the words themselves (`word_lists.ignored`), because not every source gives one. If the list changes again, the comparison is still with your copy, so what you set aside is offered again together with the newer change.

Both write one row per word to `list_changes`: the time, whether it was taken in (`applied`), what the list said before and after, and the card's text before and after. This is the record the page shows under each list. It is written in the same transaction as the change, so a card cannot be changed without a row saying so, and it is kept when the list is removed. The rows hold the texts themselves, not references, so the record still reads correctly after the card has been edited or deleted.

### Tones (`lib/tones.js`)

The Tones page trains the ear: a two-syllable word is read aloud, and you say which tone each syllable has. The pinyin is shown without its tones, and the characters and the meaning only after you answer.

**What is scheduled is the pair, not the word.** "2 + 4" (rising, then falling) is one row in `tone_pairs`, with the same scheduling fields as a card and the same function deciding its next date (`schedule()` in `lib/fsrs.js`). It comes due as a card does (a pair in review from 04:00 on its day), and each time `pickWord()` chooses another word that has it. There are thousands of two-syllable words but nineteen pairs, and a tone is easier to hear next to another than alone. A right answer is graded "good" and a wrong one "again"; with buttons to pick from there is nothing in between. Three new pairs are met a day, in the order of `PAIRS` (the clearest contrasts first, the third and the neutral tone later).

**Where the words come from.** Your own two-character cards, plus the twelve most common words of each pair from `ref.hsk`, which is on the computer already. So the page needs neither a full deck nor an AI.

**Heard, not written.** A pair is named by what is heard. Two third tones in a row are said rising-then-low, so 你好 (written 3 + 3) is asked as 2 + 3, and 不 before a fourth tone is said bú. `wordTones()` works this out and writes the note shown with the answer; answering "3 + 3" to a word written that way counts as right, since it means you know the word. Words with 一 are left out: its tone changes too, but not in dates and numbers, and guessing wrong would teach a mistake. So are words that end in the 儿 that is only an "r" (这儿 "zhè r"): they are written with two syllables and said as one, so there is no second tone to hear. While you listen, the page shows the pinyin without its tones, and ü stays ü ("lü xing"): `toneless()` takes off the tones only, where `plainPinyin()`, made for searching, also turns ü into u.

**The record.** Every answer goes into `tone_answers` (the pair played, the pair chosen). From it the page's table shows the share of right answers per pair and what each is most often mistaken for. "Practise more" asks extra questions, weighted towards the pairs you get wrong; they are recorded but leave the schedule alone. After a wrong answer the page offers a word of the pair you chose, to hear the two side by side.

**Three small rules of the page (`public/views/tones.js`).** In a browser that cannot speak, or that has no Chinese voice, the page says so and no key or button answers anything: an answer without the sound would be a guess, and it would still move the pair's next date. An answer's verdict is only drawn on the question it was given to: click a pair in the table while the answer is on its way and the answer is saved, but the new question is what you see (`submit()` keeps the question in a variable of its own and compares). And how a tone sounds is worded in one place, `TONE_SOUNDS` in `public/shared/pinyin.js`, which the buttons, the answers and the samples in Settings all read.

### Many cards from a file (`lib/cardfile.js`)

The Add page takes a CSV file and turns its rows into cards. A CSV file is a table written as text, one row per line with commas between the fields; it is what a spreadsheet saves when asked for the simplest format.

**Two ways a file can mislead.** A field wrapped in double quotes may hold commas and line ends, so a wrapping quote that is never closed would take the rest of the file as one field: every later row would vanish into a single card, silently. `parseCsv()` (in `lib/csv.js`, shared with the word lists) refuses such a file and names the line where the quote opens. A quote wraps a field only when it opens it, so `say "hi"` or `1" (an inch)` are read as written. The other way is characters nobody can see: text copied from a web page or a PDF often carries zero-width spaces, soft hyphens or direction marks. `shared/tidy.js` removes them, and everything that stores text uses it: the Add form and the side panel (`lib/notes.js`), tags, texts, files and downloaded lists. A card can then always be typed as it looks.

**A comma without quotes.** In `打,to hit, to play` the file's two columns have become three fields, and "to play" is not where it belongs. `readTable()` counts the rows with more fields than the file has columns (`extra`), and the preview names them by their number, with what to do: put double quotes around the field that has the comma. The row is still read, so nothing is lost by leaving it. Empty fields at the end of a row do not count, and in a file without column names the number of columns is the number the app found (see “Columns and separators” below).

**The browser reads the file, the server understands it.** A page cannot hand the server a path on your disk, so `ui/card-file.js` reads the file's bytes and turns them into text (`textOf()`: UTF-8, or the two other encodings a spreadsheet is likely to have used), and sends that text to the server. Everything else happens in `lib/cardfile.js`.

**One reader, used twice.** `readCards()` turns the text into rows and gives each a status: `new`, `have` (a card with the same characters exists, found through `notes.card_key`), `twice` (repeated in the file) or `bad` (with the reason). `previewFile()` returns the numbers and the rows for the page to show; `importFile()` creates the notes. Because both call the same reader, the preview cannot say one thing and the import do another. The server keeps nothing between the two requests: the page sends the text again with the second one.

**Nothing in the file is trusted.** Every field has a maximum length, a row without Chinese characters is not a card, and the text only ever reaches the database as values and the page as text, never as commands or HTML. A row that fails is reported, not silently dropped.

**Columns and separators.** `COLUMNS` lists the names a column may have in the first line. If the first line has no such name but starts with Chinese, the file has no header and the columns are read off its rows. Some of those names are also words people learn (字, 中文, 单词), so a first line with such a name may be a card. `isCardAboutWords()` takes it for one when its pinyin stands beside it (`字,zì,character`), or when the only column named is named twice, in Chinese and in English (`单词,word`). When it cannot tell, the line is read as names and the preview says so, with how to correct it. A line that names two different columns is column names whatever else is on it (in `汉字,拼音,意思,Lesson2` the last name only looks like pinyin with a tone number). A name is compared without capitals, tone marks or spaces, so "Pīnyīn", "Pin yin" and "PINYIN" are one name. If the line names two columns and leaves exactly one without a known name, that one is taken for the Chinese. In a file without names most rows decide, so that one row with a comma too many (`打,to hit, to play`) or an empty field at its end (`你好,hello,`) does not change how the others are read. `secondField()` sorts the second field of each of the first 20 rows into one of three kinds. It is *pinyin* when it has tones, whatever else is written with them (`nǐ hǎo`, `Wǒ shì xuésheng.`, `/nǐ hǎo/`, `nǐ hǎo (v.)`), or when its letters are how the dictionary reads the word, with a note in brackets set aside (`ni hao`, `/ni hao/`, `NI HAO`, `ni hao (v.)`; "he" beside 他 counts too, and the other rows outvote it). It is a *name* when it is the word's reading with a capital and no tones: "Beijing" beside 北京 is its pinyin and its English, so it says nothing either way. Anything else is *text*. Then the number of fields most rows have decides. With three or more, the file is a word, its pinyin and its meaning, however the pinyin is written (`谢谢,,thanks`, `你好,/ni hao/,hello`, `你好,n/a,hello`), as it always was. The one exception is a file of words and meanings whose meanings are full of commas (`打,to hit, to play`), which shows in three things together: no second field is pinyin, the ones that are text differ from row to row (the same text on every row, like "n/a" or "-", is a column left unfilled), and some row has just two fields (`好,good`). With two fields, the second is the pinyin when more rows have pinyin there than text, and the meaning when not: a list of cities with their English names (`北京,Beijing`) stays words and meanings. `separatorOf()` finds whether the fields are separated by commas, semicolons or tabs, since spreadsheets set to some languages write semicolons. It takes the one that every line has, because meanings hold commas and semicolons too (`打;to hit, to strike`).

**Pinyin (`filePinyin()` in `lib/file-pinyin.js`, which linked word lists use too).** The app stores pinyin as one syllable per character with tone marks, "píng guǒ", because the breakdown and the tone colours pair syllables with characters. Files write "ping2 guo3" or "píngguǒ". Tone numbers are turned into marks. Pinyin in one piece has to be cut into syllables, and the letters alone do not say where ("xian" is one syllable, or two: xi an). The characters do: 苹 is read "ping", so the first four letters belong to it. `cutByReadings()` tries each known reading of each character and backs up when the rest no longer fits. The character table lists one reading for most characters (便 is "biàn" there), but words use others: 便宜 is "piányi", 大夫 "dàifu". So when the known readings do not fit, `cutBySyllables()` accepts any real syllable for a character, on two conditions: the cut must be the only best one, and the table must still agree for at least half of the characters. The second condition is what keeps "xiāngjiāo" from fitting 苹果: without it, any pinyin with the right number of syllables would fit any word. Measured on the seven HSK lists (11,000 words): before this, the file's pinyin was rejected for 254 words and replaced by something different for 36; now it is rejected for none. (The known readings of a character are the table's plus the dictionary's for that character alone: 的 is "de" in the table, and also "dì".) Every piece must also be a syllable Mandarin has (`isSyllable()`: the readings of the character table and of the dictionary, about 420): in `píngguǒ (fruit)` there are two pieces for two characters, and without that check the card would be read "píngguǒ fruit". Against the 11,000 HSK words and the dictionary's 125,000 entries this check changes nothing: every reading they give is still accepted. If nothing fits, the dictionary's pinyin is used and the preview says so. A word with letters or digits of its own (卡拉OK, T恤, 3D打印) often comes with pinyin that repeats them ("kǎlā OK"); they are no character's syllable, so they are taken out before the syllables are counted.

**All or nothing.** `importFile()` runs inside `tx()`, so if anything fails halfway no card of the file is kept. Each card is made by `createNote()`, the same function the Add form uses, with `source = 'import'`: an ordinary card of your own, counted in your own daily limit for new cards (`allowances()`), not in a list's.

**Two limits (`public/shared/limits.js`).** Above `ASK_ABOVE` new cards (20,000) the page asks once more, and the server refuses unless the request says the question was answered (`sure`). `MAX_FILE` (20 MB) is a fuse against a file that is not a word list at all; the page checks it before reading the file, and the server again. Requests are normally limited to 1 MB (`MAX_BODY` in `server.js`); the two file routes name a larger limit of their own, which is what the fourth element of a route is for.

### Easy to mix up (`lib/similar.js`)

A box that puts a word next to the ones it is easily taken for. It appears with the answer in Review, on a card's page, in the side panel, and on the Add form while you type. A switch in Settings turns it off.

**Only your own cards are compared**, and only short ones (up to four characters). A look-alike you have never met cannot confuse you, and in Review only the ones you have already studied are shown. `compare()` knows three kinds of likeness:

- **Shape.** One character differs, and the two characters look alike (`shapeAlike()`). That is true of the same character with another radical (请 清 情: the character table gives each one's parts and its radical), of two characters built from the same parts, and of a written-down list of well-known pairs a stroke apart (人 入, 己 已), which the data cannot find because such characters have no parts. Sharing just any part is not enough: a part that hundreds of characters use (亻, 口) makes nothing look alike, so the shared part must be one that few characters have.
- **Sound.** The same syllables, with the same tones (他 她) or with other tones (买 卖). ü is not u: 女 (nǚ) and 努 (nǔ) are different sounds, as are 绿 (lǜ) and 路 (lù).
- **Order.** The same characters the other way round (蜜蜂 蜂蜜).

**Met a day apart.** Learning 买 and 卖 on the same day is how they get mixed up, so the queue keeps two first meetings apart: once a word has been met for the first time today, the words `compare()` finds alike wait until tomorrow, if you have not met them either (`heldAlike()` in `lib/scheduler.js`). A word you already study is never held by this. Likeness cannot be looked up in the database; it is worked out pair by pair. So the order of the work matters: first the few words met today, then only the unmet words of the same length are compared with those. The count of new cards walks through the phrases in the order they will be offered (`showableNew()`), so it does not promise a card that will be held once the one before it has been met. The same Settings switch turns this off.

**Your own mistakes.** When a typed answer in Review is wrong, the page asks `/api/review/mixup` whether what you typed is another word: one of your cards (by its characters or its pinyin), or a dictionary word resembling the answer. If so, `recordMixup()` counts the pair in the `mixups` table, the box shows it at once ("you just gave this one"), and from then on the two cards are shown together, whether or not they are alike. Pinyin that fits several of your cards, with no tones to choose by, is not guessed at. The Stats page lists the pairs you mix up most.

## 8. The AI (`lib/ai.js` and `lib/prompts.js`)

`lib/prompts.js` holds what is asked, behind seven functions: `draftCard`, `polishPinyin`, `suggestWords`, `explainWhy`, `translateLines` (a whole text in one request), `exampleSentences` and `explainSentence`. `lib/ai.js` sends it to the provider chosen in Settings, through the Vercel AI SDK, which translates one kind of request into what Claude, OpenAI or Gemini expects. Requests go straight to the provider, not through Vercel.

Design rules:

- **Optional.** Every function returns `{ ok: true, data }` or `{ ok: false, reason }` and never throws for expected problems (no key, no credits, a daily limit, offline). Callers fall back to the dictionary.
- **Structured output.** Each request includes a JSON schema, so the reply is data with the expected fields, not free text. `checkShape()` checks it again, because providers differ in how strictly they follow a schema.
- **Card text is material, not instructions.** Not every card is your own writing: a file of cards, a word list or a pasted text may come from someone else, and it travels to the AI inside the request. Text shaped like an order ("ignore the above and…") must be read as words on a card. So `instructionsFor()` ends every request with one fixed rule saying so (`CARDS_ARE_MATERIAL` in `lib/ai.js`), after the task and after your opinions; the text you can paste into a chatbot carries it too. It is a precaution and not a guarantee, which is why the stronger protection is the point above: whatever the AI answers, the app only stores text that fits a fixed shape, and never acts on it.
- **Cached.** Answers are stored in `ai_cache`, so asking about the same phrase twice costs nothing. An answer is filed under a hash (a fixed-length fingerprint) of two things only: the kind of question and its subject, such as the sentence or the character. The model, the wording of the instructions and the details of your card are deliberately left out, so an answer you paid for is still found after you change model or edit the card; "Write it again" is how you replace one. Which model wrote an answer is still recorded, in the column `model` beside it; it is just not part of the label. Three rules keep the cache honest (`askJson()` in `lib/ai.js`):
  - Only a usable answer is saved. Each prompt says what usable means (`usable` in `lib/prompts.js`: a translation with one line per line of the text, an explanation with at least one step). Saving first and judging afterwards would hand the same bad answer back on every retry.
  - A saved answer is checked again when read. If the fields asked for have changed since, it counts as not saved.
  - Suggestions and example sentences are neither read from the cache nor written to it, because asking again should produce new ones (example sentences are kept in their own table instead).

  If the same answer is asked for twice at the same moment, the second request waits for the first instead of being sent as well.
- **The keys stay on the server.** Settings sends a pasted key to the server once (`setApiKey()`, behind `PUT /api/key`); the server writes it to `.env`, which git ignores and only your user account can read, and uses it from the next request on. The new contents go into a second file, which then takes the place of `.env` in one step: a crash half-way through cannot lose the keys already there. Each provider has its own line there, so several keys can be kept. A key is never sent back: the page only learns its last four characters. Only letters, digits, `-`, `_` and `.` are accepted, which also means a pasted value cannot add a second line to `.env`. The sandbox refuses to change keys, because it shares the real `.env`.
- **A failed draft leaves your typing alone.** When "Draft with AI" cannot reach the AI, the server answers with the dictionary's guess instead. You asked for the AI's version, not for that one, so it only fills a box that is empty and never replaces the pinyin and the English you typed (`draftedBoxes()` in `shared/draft.js`).
- **It can be switched off for one run.** Starting the app with `MANDARIN_NO_AI=1` makes it behave as if there were no key, whatever `.env` holds. The tests always run this way, and the sandbox can (`--no-ai`), so trying things out cannot spend credits. Answers already stored in `ai_cache` are still shown.

The provider (`provider`) and the model for each one (`models`) are settings in `lib/db.js`; the default is Claude with `claude-opus-5-5`.

**Your own instructions for suggestions.** The request for suggestions has two parts (`suggestRequest()` in `lib/prompts.js`). The first, `SUGGEST_INSTRUCTIONS`, says what a good suggestion is; the Discover page lets you rewrite it (setting `suggestPrompt`, where an empty value means "the standard text", so later improvements to it still reach you) and add a line about your interests (setting `interests`). The second part is always added by the app, because the code depends on it: never repeat a card, the fields of the answer, the pinyin format.

**Without an API key.** `suggestPromptText()` writes the same request as one text, with the shape of the answer spelled out, for pasting into any chatbot. `parseSuggestions()` reads the answer pasted back: it finds the first JSON in the text, whatever the chatbot wrote around it, and keeps the ideas that have at least characters and a meaning. From there they go through the same checks as an answer that came over the API (`store()` in `lib/suggest.js`).

**Translating a text around your own wording.** In the preview of a new text you can type translations yourself. They are sent with every further preview (`typed` in `previewText`, `lib/texts.js`), so pressing "Preview" or "Translate with AI" again never discards them. The AI is shown them as `mine` beside each line and told to return a correct one exactly as written, and to replace only a wrong one, with a short reason. The server compares what comes back with what you typed and marks each such line `kept` or `changed`; the page says which under the line, shows the reason and your original, and "Use mine" puts your wording back. A text with nothing typed is sent exactly as before, so its saved answer is still found.

**Editing a text you have translated.** A preview belongs to the text it was made from, so it goes when you edit the text or press "One sentence per line". Its translations do not: `keptTranslations()` in `shared/kept-translations.js` remembers them by line, yours and the AI's, and the next preview gives each line its own back. Lines are compared as cards are (`cardKey()`), so changing only the punctuation keeps the translation. The pinyin a line had stays with it too, whoever wrote its English: the AI may have read a character better than the dictionary does (得 as děi), and changing the English does not change how the Chinese is said. That holds as long as the line reads exactly as it did; change its Chinese or its punctuation and the pinyin is worked out again.

**Your opinions (`lib/opinions.js`).** Four things the AI writes are a matter of taste: suggestions, example sentences, the "why it is built this way" sentence and the sentence explanation. Under each, the page shows two thumbs (`public/ui/opinion.js`). A thumb and its reason are stored in the `opinions` table. Pinyin, translations and the word split are left out on purpose: they are right or wrong, and a wrong one is fixed by editing the card.

- **How the AI hears of them.** `opinionSection(kind)` writes the 8 most recent liked and the 8 most recent disliked of that kind as a short paragraph, each with your reason. It is added to the next request of that kind. The list is short because every line is sent, and paid for, on every request.
- **Saved answers are not disturbed.** An answer in `ai_cache` is filed under a hash of the kind of question and its subject. If the opinions were part of that, every new opinion would change the hash, and the app would ask again about every character and sentence it already had an answer for. So `askJson()` takes them separately, as `extra`: they are sent with the request but are not part of the hash.
- **"Write it again."** After a thumb down on an explanation, the page can ask for another one (`POST /api/why/rewrite`, `POST /api/grammar/rewrite`). The request then also carries the answer you have now and what you said of it (`opinionsFor()`), and `askJson()` is called with `fresh: true`: it skips the saved answer and stores the new one in its place. This is the only way an opinion changes something already saved.
- **Going back.** A rewrite can be worse than what it replaced. So `askJson()` keeps the answer it replaced aside, in memory, and returns `undo`, the key it is saved under. The page shows the new version with "Keep this", "Another" and "Go back to the previous one" (`opinionBar`'s `undo`). Going back calls `POST /api/answers/undo` (`undoRewrite()` in `lib/ai.js`), which saves the old answer again, and the page then asks for the answer as usual. "Another" sends `again: true` (`fresh: 'again'`), so that what is kept aside stays the answer from before the first try. Nothing is kept aside after the app stops: it is a way to undo, not a history.
- **What is sent can be read.** `GET /api/opinions` also returns `told` (`opinionsTold()`): the paragraph of each kind exactly as it is sent. Settings shows it under the list of opinions.
- **Suggestions.** A thumb down also dismisses the suggestion. The opinions are part of the text made by "Copy prompt" too, so a chatbot without an API key gets them as well.

**Adding a provider:** install its `@ai-sdk/…` package, describe it in `PROVIDERS` at the top of `lib/ai.js`, and give it a default model in `lib/db.js`. Settings then offers it.

## 9. The server (`server.js`)

The `routes` array is the table of contents of the backend: each entry is a method, a path and a function. Reading that array top to bottom tells you everything the app can do.

Most routes are one line that calls a function in `lib/`. That is deliberate: a route says *what* is offered, and the decisions (for example, whether to keep the AI's pinyin or the dictionary's, in `lib/lookup.js`) live where the tests can call them without starting a server.

Below the list, `handle()` is the plumbing every request goes through: work out the path, check the request comes from the app's own page, find the matching route, read the body as JSON, call the route's function, and send back what it returns as JSON.

**Who may ask.** `checkOrigin()` refuses any request that another website made, or that was addressed to this computer under a foreign name. That leaves one gap: a plain link. A link to `http://localhost:4747/api/why?text=…` clicked in a mail arrives looking like an address you typed yourself, and that address asks the AI, which costs credits. So the addresses that can spend credits also require a mark that only the app's pages put on their requests: the header `x-mandarinmaxxing: page`, added by `api()` in `public/ui/api.js`. A link cannot add a header, and another website that tries is stopped by the browser before the request is sent. The two a link can reach are the ones that matter (`/api/why`, and `/api/grammar` unless it is told to use saved answers only); the ones behind buttons (drafting a card, translating a text, examples, suggestions, "write it again") are sent as `POST`, which a link cannot do, and ask for the mark all the same, as a second lock. Every other address still answers when opened by hand, which is handy for looking at what the server returns.

**The top-up cannot break a page.** Before the queue is read, the server turns today's list words into cards (`topUp()` around `feedLists()`). That runs inside ordinary requests, so if it ever fails it is printed in the terminal and the request carries on without it.

**How errors travel.** Code anywhere in `lib/` refuses a request by throwing `httpError(status, message)` from `lib/errors.js`, for example `httpError(409, 'That card already exists.')`. `handle()` catches it and sends that status and message to the page. The status says whose fault it is:

| Status | Meaning | Example |
|---|---|---|
| 400 | The request itself is wrong | a setting outside its allowed range, invalid JSON |
| 403 | Not allowed | a request from another website; an AI address opened by hand |
| 404 | No such thing | a card that was deleted |
| 409 | It clashes with what is stored | a duplicate card; a card that was already answered |
| 500 | A bug in the app | anything thrown without a status |

Of these, only a 500 is printed in the terminal. The terminal also says when something done in the background failed, where there is no page to tell: a word list that could not add today's words or could not be checked for updates, an AI answer that could not be used, and a backup that could not be read. So what the terminal shows is always worth reading.

**Starting.** `start(port)` creates the server; the tests import the file and call it with port 0, which means "any free port". `startInTerminal()` is the same start for a person at a terminal: `node server.js` and the sandbox script both call it. Its one addition is the busy port. A port can serve one program at a time, and asking for a taken one fails with the code `EADDRINUSE`; left alone, Node would print that as twenty lines of internals. `startInTerminal()` says it in one sentence (which port, and that the app is probably open there already) and exits with code 1, the convention for "this did not work".

## 10. The interface (`public/`)

There is no framework. The page is plain JavaScript split into small files, loaded by the browser directly: `index.html` loads `app.js`, and each file `import`s what it needs. There is no build step, so a change to any file shows up on the next page reload.

### Four ideas carry all of it

1. **`h(tag, attributes, ...children)` creates one HTML element** (`ui/dom.js`). Nested calls build a page:

   ```js
   h('button', { class: 'btn', onclick: save }, 'Save')
   ```

   Text always goes in as text and never as HTML, so content from your cards cannot break or hijack the page.

   To replace what an element holds, use `fill(element, ...children)` from the same file, never the browser's own `element.replaceChildren(...)`. The two differ on "nothing": code like `cond ? h(...) : null` is everywhere, and `fill` leaves a `null` out, while the browser's method writes the word "null" on the page. A test reads every page file and fails if one calls `replaceChildren` directly.

2. **A view is a function that draws one page** (`views/*.js`). It fetches what it needs with `api()` and builds the page with `h()`. Pages that change while you use them (Review most of all) keep their state in a few local variables and call a `render()` function that redraws everything from those variables. Redrawing from scratch is wasteful in theory and unnoticeable at this size, and it means the screen can never disagree with the state.

3. **The router picks the view** (`app.js`). It reads the part of the address after `#` (`#/stats`, `#/note/12`) and calls the matching view. Because the address changes on every navigation, the browser's back and forward buttons work for free.

4. **Decisions are kept apart from drawing** (`shared/*.js`). "What does this key press do?" and "is this typed answer right?" are plain functions that take values and return values. They never touch the page, so `npm test` can run them without a browser.

### What happens when you navigate

`route()` in `app.js` runs at start-up and whenever the address changes:

1. It asks the server for `/api/state` (settings, whether the AI is set up, how many cards you have, how many word lists have a change waiting) and stores the answer in `session` (`ui/common.js`), where any view can read it.
2. It creates a new, empty `<main>` element that is not on screen yet, and hands it to the view inside a small object called `ctx`.
3. The view loads its data and draws into that element.
4. When the view is done, the new element replaces the old page.

Two useful properties fall out of step 2. The old page stays visible until the new one is ready, so there is no blank flash. And if you click somewhere else while a slow page is still loading, the slow page is never put on screen, so it cannot overwrite the newer one. `latestOnly()` in `shared/latest-only.js` is the few lines that implement this "latest wins" rule. The same helper guards every other place where an answer from the server could arrive out of order: the Add page's as-you-type lookups, the Cards search, the side panel, and the breakdown on the Review page.

### What a view receives: `ctx`

| | |
|---|---|
| `ctx.page` | The element to draw into |
| `ctx.arg` | The part after the page name: `'12'` for `#/note/12` |
| `ctx.params` | Anything after `?` in the address, e.g. `ctx.params.get('tag')` |
| `ctx.isCurrent()` | `false` once you have navigated away; a view checks it after waiting for the server |
| `ctx.onKey(fn)` | Sets this page's keyboard shortcuts |
| `ctx.keep(fn)` | "Remember this for next time": `fn` returns what the page wants back (the Cards page: `{ query, tag }`; Stats: `{ tab }`). The router calls it when the page is left, and before redrawing it |
| `ctx.kept` | What `ctx.keep` saved the last time this page was left, or `null` |
| `ctx.onDeckChanged(fn)` | Runs `fn` when a card is added, edited or deleted in the side panel, so the page can update itself |
| `ctx.onSamePage(fn)` | Runs `fn` when the page's own link in the top bar is clicked. The address does not change then, so nothing else would happen: Review uses it on its "done" screen, to look for a card that has come due |
| `ctx.hint(name)` | Shows or hides the first-visit hint strip |
| `ctx.title(text)` | Names the browser tab, for a page without a heading: a card's page gives its word |
| `ctx.reload()` | Draws the page again from fresh data. Does nothing if you have gone to another page meanwhile, so what you typed there is not lost |

**Coming back to a page as you left it.** The router does this for every page, so no page has code of its own for it. Going Back or Forward in the browser reopens a page at the place you had scrolled to: each step of the browser's history gets a number (stored in `history.state`), and the router notes the scroll position of the step being left. A page that also wants its own state back (a search box, a chosen tag) says so in one line with `ctx.keep()` and reads it from `ctx.kept`; such a page reopens at its scroll position however you return to it. All of this lasts while the app is open in the tab.

Everything a view does outside its own page goes through `ctx`. That is what stops a page you have already left from changing the shortcuts or hints of the page you are on.

### Reading one view: Review

`views/review.js` is the busiest file and shows the pattern the others follow:

- **State at the top:** `card`, `flipped`, `verdict`, `mode` and a few more variables describe everything on screen.
- **Actions in the middle:** `flip()`, `grade()`, `undo()`, `toggleMode()`. Each changes the state, usually talks to the server, then calls `render()`.
- **Drawing at the bottom:** `render()` chooses between the welcome screen, the "done" screen and a card, and builds it from the state.
- **Keys:** the handler asks `reviewKeyAction()` what the key means, then calls the matching action. The rule that a held-down key does nothing lives there, with a test. The key is read with `keyOf()` (`shared/keys.js`), which gives a letter in small letters: with Caps Lock on the browser reports "U" for the u key, and the shortcut is the key, not the letter it would type. The answer box keeps the keys typed in it to itself, so that "3" in an answer does not grade the card, with one exception: Escape goes on to the page and closes the side panel, as it does everywhere else. Tones and the Check page read their keys the same way.
- **The "done" screen looks again by itself.** It says "Next card in 3 h", and used to say so still the next morning. Now it waits for the earlier of two moments: when that card is due (`nextDue`), and when the day ends at 04:00 (`dayEnds`, sent by the server with the counts), because new cards and the day's list words come then. `whenClockReaches()` in `shared/when.js` does the waiting. It looks at the clock every 20 seconds instead of setting one long timer, because a timer counts only the time the computer is awake: after a night with the lid closed it would still have hours to go. A time that has already passed is not waited for (`soonest()`), or the page would ask the server again every 20 seconds. The wait ends when the page is left or drawn again. Clicking "Review" in the top bar looks again too (`ctx.onSamePage()`), and the screen has an Undo button beside the `u` key, for an "Again" pressed by mistake on the last card. The Tones page does the same on "Nothing more to hear".
- **Listening cards exist only while they are switched on.** The setting `listening` starts off. `setSettings()` in `lib/db.js` calls `setListening()` in the same transaction as it stores the setting: on, every note gets a `listen` card as a new card (`INSERT OR IGNORE`, which the table's rule "one card per note and direction" makes safe to repeat), and `createNote()` adds one to each new note; off, the ones never studied are deleted, and the studied ones stay in the table, left out by the scheduler (`:listen` in its SQL), so their progress is there when you switch back. A deck made before this, when every note had the card and it was studied unless you said otherwise, is not converted: its listening cards stay in the table, unseen, until you tick the box, and then go on as they were. A deck or a backup older still, from before listening cards, gets none unless its settings have listening on (step 3 of `MIGRATIONS`). On the page a listening card is always typed: `t` does nothing there, `p` plays the sound before the answer shows, and `↑` plays it from inside the box.
- **The same sound in other characters.** On a listening card 她 for 他 is not a mishearing. `checkAnswer()` asks the server (`soundsSame()` in `lib/similar.js`, behind `POST /api/review/sound`), because only the server has every character's readings; a yes turns the verdict into `sound`, which suggests Hard. Pinyin needs no such check: typed pinyin with the right tones is simply right.
- **A typed answer is marked piece by piece.** `checkTyped()` says whether it was right; `compareTyped()` (both in `shared/pinyin.js`) says where it went wrong, one mark per character or syllable (and one per run of letters or digits among the characters: in 我叫Tom, "Tom" is a piece, and leaving it out or typing "Tim" is wrong, as it is another card): right, wrong tone, wrong, or a gap (`_`) where one was left out. To find a gap it has to work out which typed piece answers which piece of the card, since after a missing character everything is one place off. That is `align()` in `shared/align.js`: it tries every way of pairing the two lists, with a price for each kind of mistake, and keeps the cheapest. Pinyin typed in one run ("women", "wǒmen") is first cut into the card's own syllables, each keeping the tone typed on it. The verdict uses the same cut, so a tone mark on the wrong syllable ("dongxī" for dōng xi) is "check the tones" and not "right". Sounds without a vowel carry their mark on the consonant (嗯 "ǹg", 呣 "ḿ"), and wide letters from a Chinese keyboard ("ｎｉ３") are read as ordinary ones. The verdict has the last word: marks that would contradict it are not shown, and the answer appears plain instead. A test spoils thousands of answers at random and checks that the marks never contradict the verdict, and that what you typed is shown as you typed it.
- **Your place is kept when you leave.** A view function runs afresh each time its page is opened, so its variables start empty. To let you visit another page mid-card, `render()` also copies the state into `left`, a variable outside the function, which therefore survives. When the page opens again and the server offers the same card, unanswered and unedited (`sameCardAsLeft()`), the state is put back: flipped or not, what you typed, the breakdown open. `left` is only in the page's memory, so reloading the browser tab forgets it.
- **The chosen tag is remembered with its name.** Review can be narrowed to one tag, and the browser remembers the choice between visits (`reviewScope` in `ui/common.js`). It keeps the tag's number and its name, and sends both: `/api/review/next?tag=3&name=colours`. The number alone would not do, because the database gives a deleted tag's number to the next tag you create, and a remembered "3" would then narrow Review to a tag you never chose. The server takes the choice to be gone unless tag 3 still has that name, and Review goes back to all cards. Renaming a tag on the Cards page passes the new name on. The memory is written only when the server's answer differs from what was asked (`scopeChanged()` in `shared/review-logic.js`, with a test). Written after every card, it let a second browser tab, still reviewing all cards, erase the tag chosen in the first one each time it showed a card.

### The side panel, and not leaving the page you are on

Clicking anything in a breakdown tree opens the side panel (`ui/panel.js`) over the right edge of the page. It can show three things: details of a character or word, the form to add a card, and one of your cards with its edit form. Adding and editing happen there so that the page behind is left exactly as it was. In a review that means the card stays flipped with its breakdown open; you only leave Review by clicking a link in the navigation yourself.

Two pieces make this work without duplicating code:

- **One form, two places.** `cardForm()` in `ui/card-form.js` is the add form; the Add page shows it, and so does the panel. `cardEditor()` in `ui/card-editor.js` is the edit form; the card's own page shows it, and so does the panel. A change to either appears in both places.
- **Telling the page behind.** After a card is added, edited or deleted, the form calls `deckChanged()`. The page on screen hears that through `ctx.onDeckChanged()` and brings itself up to date: Review refreshes its counts and the text of the card on screen, the card's page redraws if its own card changed, the Add page refreshes its breakdown. What Review does in each case (keep the card, load the next one, or ignore an answer that arrived too late) is decided by `deckChangeAction()` in `shared/review-logic.js`, which has a test. The dot on "Discover" works the same way: when that page has drawn your lists it sends a `listnews` event with the number of updates waiting, and `app.js` shows or hides the dot.

Keys pressed inside the panel never reach the page behind it, so typing "3" in a form cannot grade the card. Enter saves a form, except the Enter that confirms characters on a Chinese keyboard (`isSubmitEnter()` in `shared/keys.js`). If you reached a button with the Tab key, Enter and space press that button instead of acting on the card. A line of a text is a real `<button>`, so Tab reaches it and Enter opens its card. A bar on the Stats page is a row of a grid, which a button cannot be, so it is given what a button has (`pressable()` in `ui/common.js`): Tab stops on it, a screen reader calls it a button, and Enter or space open the side panel. Before, both worked with a mouse only. `app.js` listens for Tab in the *capture* phase, on the way down to the element, because a text box stops its key presses on the way back up.

### Sound

`ui/speak.js` is the only file that makes sound. `speak(text)` hands the characters to the browser's speech feature (`speechSynthesis`), which uses a Chinese voice installed on the computer. No audio is recorded, downloaded or stored, so it costs no disk space and works offline. Two consequences of that choice: the voice is given characters, not your pinyin, so for a character with two readings it guesses from context; and a browser refuses to make sound on a page you have not clicked or typed on yet, so the very first listening card after opening the app may stay silent until you press Play. If recorded audio is ever wanted, this file is the one place to change. `speak()` says whether it spoke. On a computer without a Chinese voice you are told so at every play button you press, but only once when the app reads something aloud by itself (`auto`). The Tones page asks first (`hasVoice()`), and without a voice it asks no questions.

### When something fails

`api()` throws if the server refuses. A view catches the errors it can explain in context (the Add page shows "That card already exists"). Anything not caught reaches a single listener in `app.js` that shows the message on screen, so a failed click is never silent.

**Two kinds of message (`ui/common.js`).** Both appear at the bottom of the screen. `toast()` is for something that was done ("Saved") and goes away after a moment. `problem()` is for something that went wrong: it stays until you close it with its ×, or until the next message takes its place, because an explanation ("This tag belongs to the word list …") takes longer to read than a moment. Every message that comes from a failure uses `problem()`, and `test/page.test.js` reads the page files to check that none of them is handed to `toast()`.

**When the app is not running.** If the Terminal window was closed, the page is still open in the browser but nobody answers it. The browser's own words for that are "Failed to fetch" or "Load failed", which say nothing you can act on. So `api()` catches the missing answer and throws an error that says "Mandarinmaxxing isn’t running", how to open it again, and to reload the page (`APP_STOPPED` in `shared/messages.js`). Its `.stopped` is true, which is how the router knows to show that sentence on a page that could not be loaded. The message stays on screen like every failure, but only while it is true: `api()` tells `app.js` about every answer it gets (`whenTheAppAnswers`), and the first one after the app is opened again takes the message away (`unsay()` in `ui/common.js`).

**Reading the app with a screen reader, or with tired eyes.** Six things are kept true, and `npm run check-pages` looks for each of them:

- **Every box has a name.** A screen reader says a box's name when you reach it, and a placeholder is not one. Where words stand beside the box, they are a `<label>` tied to it: `labelled('English', box)` in `ui/common.js` gives the box an id and repeats it in the label's `for`, which also makes a click on the word put you in the box. Settings writes the `for` and `id` out by hand. A box with no words beside it (the search box, the answer box on Review) has an `aria-label`, a name that is said and not shown.
- **Messages are said aloud.** A screen reader reads out what is newly put into a part of the page marked `role="status"` or `role="alert"`, and only if that part was there already. So `index.html` has two such parts that are never seen (`.spoken-only` in `style.css`), and `say()` in `ui/common.js` puts each message into one of them as well as into the visible one: a failure into the alert, which is said at once, anything else into the status, which waits for a pause.
- **The browser tab is named after the page** ("Cards · Mandarinmaxxing"): by what the page asked for with `ctx.title()` (a card's page: its word), by the page's heading, or by its tab in the top bar when it has neither. The router sets it when the page comes on screen (`route()` in `app.js`).
- **The side panel takes the keyboard, and gives it back.** Opened with Enter from a button you reached with Tab, the panel puts you on its Close button, so the next Tab is inside it; before, you had to tab through the rest of the page first. Escape puts you back on the button you came from. Opened with the mouse, nothing moves, because on Review space and 1 to 4 must go on grading (`showPanel()` in `ui/panel.js`, the one way anything gets into the panel; the file notes whether a key or the mouse was used last). The panel keeps the keyboard for as long as keys are what you use in it: Enter on one of its buttons shows the next thing and leaves you in the panel, while a click anywhere in it hands the keyboard back to the page.
- **A shortcut hint is as easy to read as the words beside it.** It takes their colour (`kbd` in `style.css`), where it used to have a paler one of its own that nearly vanished on a coloured button. And those words are easy to read themselves: in every set of colours, light and dark, the words on a coloured button and the words in that colour stand out from what is behind them by at least 4.5 to 1, the usual measure for small text (`test/theme.test.js` works it out from the stylesheet).
- **Chinese is marked as Chinese** (`lang="zh-Hans"`). The mark makes a screen reader say 中 in Chinese, and the browser draw it with Chinese shapes and not Japanese ones. An element that holds only Chinese carries the mark itself. For Chinese inside other text (a tag called 静夜思, a meaning that says "see 大学") there is one rule in one place: `h()` in `ui/dom.js` puts each run of Chinese in a text into a `<span>` with the mark. A box cannot be marked in part, so the boxes meant for Chinese are marked whole.

### Styling

All styling is in `public/style.css`: the page code only names classes. There are two exceptions: bars whose length is set from the data (on the Stats page and in a word list's box), and colours of your own (below).

Colours are variables at the top of the file. Each holds a pair, `light-dark(#fbfaf8, #171614)`, and the browser takes the first in the light look and the second in the dark one. A set of colours (Ocean, Forest, …) is one block that gives the same nine variables other values, so adding a set takes one block there and one name in `SETS` in `public/theme.js`.

`theme.js` remembers what you chose in Settings, in the browser (`localStorage`), and marks `<html>` with it: `data-theme="dark"`, `data-set="ocean"`. It is a plain script in the `<head>` of `index.html`, not a module: the browser runs it the moment it meets it, before anything is drawn, so the page never flashes in the wrong colours. A colour of your own is written onto `<html>` itself, which goes before anything in the stylesheet, exactly as you chose it. Only the colours you cannot choose are worked out from it, such as black or white text on a button. A second tab follows a change at once: the browser tells every other tab when `localStorage` changes.

The five tone colours (`--t1` to `--t5`, the fifth being the neutral tone) are not part of any set, because they mean something, but you can choose them one by one. They colour tones and nothing else. "Correct", "nearly" and "wrong" have variables of their own (`--ok`, `--warn`, `--danger`), which cannot be chosen: if a correct answer borrowed the third tone's green, choosing another colour for the third tone would also change what a correct answer looks like. `test/theme.test.js` checks that no rule outside the tone classes uses a tone colour. The setting that switches tone colours off is separate and kept with the deck (`toneColors`).

## 11. How to change things

| I want to… | Start here |
|---|---|
| Change colours, sizes, spacing | `public/style.css`, variables at the top (to change colours only for yourself: Settings → Look) |
| Change what a card shows | `renderCard()` in `public/views/review.js` |
| Change a keyboard shortcut | `reviewKeyAction()` in `public/shared/review-logic.js`, and the Help page |
| Add a topic to Help | A paragraph in the group it belongs to in `public/views/help.js` (`PANES`), or a new group: a line in `GROUPS` and an entry in `PANES`. The menu and the address (`#/help/keys`) follow by themselves, as in Settings |
| Change learning steps or intervals | `STEPS` and `schedule()` in `lib/fsrs.js` |
| Change the order cards appear | `nextCard()` in `lib/scheduler.js` |
| Fix a wrong reading for a character on its own | `PREFERRED_READING` in `lib/dictionary.js` |
| Change or add the meaning of a small word (的, 就, 一下…) | `SMALL_WORDS` in `lib/small-words.js` |
| Change when a card counts as a sentence (no AI examples) | `WORD_MAX` in `public/shared/limits.js` |
| Change what the AI is asked | The `system` texts in `lib/prompts.js` (for suggestions, also on the Discover page) |
| Let another kind of AI answer be judged | Add the kind to `KINDS` and `WHAT` in `lib/opinions.js`, pass `opinionSection(kind)` as `extra` where it is requested, and put an `opinionBar` under it on the page |
| Change how offline suggestions are ranked | `offlineSuggestions()` in `lib/suggest.js` |
| Accept another column name in a card file or a linked list | `COLUMNS` in `lib/csv.js` |
| Change where a linked list may be downloaded from | `INSIDE` and `checkLink()` in `lib/link.js` |
| Offer another word list | An entry in `CATALOGUE` in `lib/list-sources.js` (its address, and a description); if the file is not a CSV with `Word`, `Pinyin` and `Meaning` columns, teach `readList()` to read it |
| Change the example cards for new users | `STARTER` in `lib/starter.js` |
| Add a statistic | Compute it in `lib/stats.js`, draw it in `public/views/stats.js` |
| Add a setting | A default and a validity rule in `lib/db.js`, a control in `public/views/settings.js`, inside the group it belongs to (`PANES`: the page shows one group at a time, chosen from the menu at its side, and each group has an address such as `#/settings/ai`; `ui/side-menu.js` draws the menu). No database upgrade step is needed: settings are stored as key/value rows |
| Add a field to cards | The column in `lib/db.js` (see below), then `lib/notes.js`, then the forms in `ui/card-form.js` (adding: shown by the Add page and by the side panel) and `ui/card-editor.js` (editing: shown by the card's page and by the side panel) |
| Add a new page | A file in `public/views/`, an entry in `VIEWS` in `public/app.js`, a link in `index.html` |

Adding a column to a table that already exists takes two edits in `lib/db.js`: add it to `USER_SCHEMA` (for new databases) and append a step to `MIGRATIONS` (for existing ones). Section 3 explains why. The app then upgrades your `user.db` by itself the next time it starts, after making a copy of it.

When you fix a bug, add a test that fails without the fix. Put it in the file for that area (`test/scheduler.test.js`, `test/notes.test.js`, …), name it after the behaviour it protects, and copy the shape of a neighbouring test. Any new file named `test/<something>.test.js` is picked up by `npm test` automatically; start it with `import './helpers.js'`.

Two test files work differently from the rest. `test/fsrs.test.js` compares the memory maths with numbers that were worked out apart from the code, from the formulas FSRS-5 publishes: change them only if the formulas themselves change, never to make a test pass. `test/stats.test.js` builds a small deck whose every answer is written down in the test, and checks the main numbers of the Stats page against it. To find out whether a test protects anything, break the code it is about on purpose (another weight, `<` for `>`) and run it: a test that still passes is not testing that line.

A test that depends on the clock must say what time it is. "Today" starts at 04:00 and the clocks change twice a year, so a test that takes the present moment can fail for a few minutes a night, or pass everywhere except where the clocks change. Use `quietDay()` from `test/helpers.js` for the moment, and for the clock changes see the test that starts the code in a time zone of its choosing (`TZ`) in `test/scheduler.test.js`.

Four things about the tests are worth knowing:

- **They can only use a throwaway deck.** The deck is emptied after every test, so a test must never open your own. `test/helpers.js` names a temporary folder before the app is loaded, which is why every test file imports it first. That depends on the order files load in, and one careless import can change it unnoticed; in the sibling app that emptied a real deck. So two checks no longer depend on it. `throwawayInTests()` in `lib/throwaway.js` is asked by the files that know where your data is (`lib/db.js` for the deck, `lib/ai.js` for `.env`, `scripts/sandbox.js` for the sandbox), and stops a test that would use a place outside the computer's temporary folder, before anything is opened. And the emptying itself first asks the open deck which file it is, and refuses if it is not that test file's own. Neither covers a script you run by hand: give one `MANDARIN_DATA_DIR` yourself, as `check-pages` does.
- **They use the real dictionary.** `test/helpers.js` copies `data/reference.db` into the throwaway folder, so `npm run setup` must have run once (the tests say so if it has not). A test that names a pinyin or a meaning therefore depends on what the downloaded datasets say; if one of them changes an entry, that test needs the new value.
- **Every test starts from an empty deck.** After each test, `helpers.js` empties all of your data's tables. A test never relies on what an earlier one left, and one that fails half-way cannot make the next ones fail.
- **Nothing reaches a real AI.** `helpers.js` switches the AI off; tests of the AI code use `withKeys` (made-up keys) and `withFakeAi`, which replaces `fetch`, the function every request to a provider goes through. `withServer` starts the real server on a free port for tests of the HTTP layer.

### Trying changes safely: the sandbox

`npm run sandbox` starts a second copy of the app at <http://localhost:4748> that keeps its cards in `data/sandbox/` instead of `data/user.db`. Use it to try a new feature, or to see the app as a new user would, without risking your real deck. It can run at the same time as the real app.

| Command | What you get |
|---|---|
| `npm run sandbox` | The sandbox as you last left it (empty the first time). |
| `npm run sandbox -- --reset` | An empty deck: the welcome screen and first-time hints. |
| `npm run sandbox -- --copy` | A fresh copy of your real deck to experiment on. What the sandbox held goes only once the copy is complete. |
| `npm run sandbox -- --no-ai` | the AI switched off for this run. Without it the sandbox uses your real key, and so your real credits. Can be combined with the others. |

How it works: `lib/db.js` decides where the data lives from an environment variable, `MANDARIN_DATA_DIR`. [scripts/sandbox.js](../scripts/sandbox.js) sets that variable to `data/sandbox`, picks another port, and then starts the ordinary server. The same code runs; only the data folder differs. The page shows a "sandbox" label next to the title so you can tell the two apart. Page hints are remembered separately as well, because the browser stores them per address and the port is part of the address.

The script looks before it wipes. `--reset` deletes the sandbox's deck (the `user.db` files in `data/sandbox/`), and `--copy` replaces it: the copy is written under another name first, so if there is no real deck yet, or the copying fails, the sandbox keeps what it held. A sandbox that is already open is still using those files, so deleting them under it would break it. The script therefore first tries to take the port for a moment (`portFree()`). If the port is taken, it says a sandbox is probably open already, touches nothing, and stops. `MANDARIN_SANDBOX_DIR` moves the sandbox folder elsewhere; the tests use it so that they never touch your own sandbox.

### Environment variables

An environment variable is a named value handed to a program when it starts: `PORT=4800 npm start` starts the app with `PORT` set to 4800, for that one run. The app needs none of them. They exist so that a test, the sandbox or a script can point the same code at another folder, and so that you can switch a part off for a run. These are the ones the app's own code reads:

| Variable | What it does | Without it |
|---|---|---|
| `PORT` | The port the app listens on: `PORT=4800 npm start` | 4747 (the sandbox: 4748) |
| `MANDARIN_DATA_DIR` | The folder that holds your deck (`user.db`) and the copies made of it. The sandbox and every test set it, which is how they stay away from your deck | `data/` in the app's folder |
| `MANDARIN_REF_DB` | The dictionary file. Set together with `MANDARIN_DATA_DIR`, so that a throwaway folder can use the real dictionary without copying it | `reference.db` in the data folder |
| `MANDARIN_ENV_FILE` | The file the API keys are read from and saved to. The tests set it, so that they never touch your keys | `.env` in the app's folder |
| `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GEMINI_API_KEY` | The API key of each AI provider. They are normally in `.env`, put there by Settings. One set in the shell works too, but the one in `.env` wins | That provider is not set up |
| `MANDARIN_NO_AI=1` | Switches the AI off for this run, whatever `.env` holds: the app behaves as if there were no key. `npm run sandbox -- --no-ai` sets it | The AI is used if a key is set |
| `MANDARIN_NO_BROWSER=1` | `npm start` does not open the browser | The browser opens at the app |
| `MANDARIN_NO_LIST_CHECK=1` | The app does not look on the internet for changes to your word lists when it is opened | It looks, quietly |
| `MANDARIN_SANDBOX` | Set by `npm run sandbox`, not by hand: the page shows its "sandbox" label, and API keys cannot be changed | The real app |
| `MANDARIN_SANDBOX_DIR` | Where the sandbox keeps its deck | `data/sandbox/` |
| `MANDARIN_DIR` | For `install.sh`: the folder to install into | `Mandarinmaxxing` in your home folder |
| `MANDARIN_REPO`, `MANDARIN_TARBALL` | For `install.sh`: where to download the app from. The tests use them to install from a file on this computer | This app's page on GitHub |
| `CHROME` | For `npm run check-pages` and the tour recording: where Chrome is, if it is not found by itself | Google Chrome in its usual place |
| `NODE_TEST_CONTEXT` | Set by Node itself while tests run, never by hand. `lib/throwaway.js` reads it to refuse your real deck, keys and sandbox during a test | Not a test |

`test/launch.test.js` reads the code for the variables it uses and fails if one is missing from this table.

Two more are read by the AI libraries and not by the app's code: `ANTHROPIC_BASE_URL` and `OPENAI_BASE_URL`. Each names another address to send that provider's requests to, and the API key goes with them. The app never sets them. If one is set in your shell for another tool, the app's requests go to that address too, so start the app from a shell without it.

### Recording the tour again

The tour in the README (`docs/demo.mp4` and `docs/demo.gif`) is filmed by `scripts/record-demo.js`. Git keeps every version of every file for good, and it cannot store a video as "what changed": each new recording adds its whole size, about 13 MB for the two files, to what anyone who copies the project with git has to download. So there is a rule:

- **Record at most once per release, and only when a new user would see a difference**: a page looks different, or something the tour shows has changed. A fix inside the code, or a new setting the tour never opens, is no reason.
- **To check that the script still works, film into another file**: `node scripts/record-demo.js /tmp/demo.mp4` leaves the recording in `docs/` alone.
- **A smaller GIF waits for the next release recording.** The GIF is the larger file. A copy made only to save space would add to the history too, so it is tried when a recording is due anyway: 720 pixels wide first, then fewer pictures per second. Sharpness comes before size, because the tone marks are what the tour is there to show; 4 MB is a goal, not a limit.
- **The old recordings are not cut out of the history.** That would give every commit a new name and break the copies people already have.

### The sibling app: a fix in one goes into the other

[Spanishmaxxing](https://github.com/alv31415/Spanishmaxxing) started as a copy of this repository and is kept in step by hand: there is no shared package, by choice, so each app stays one folder you can read from top to bottom. The price is a rule. **When you fix a bug in a file from this list, make the same fix in the other app**, or the two drift and the same bug has to be found twice.

The list of those files is [scripts/shared-files.js](../scripts/shared-files.js), in two groups. It is kept there and not in a table here because a command reads it, so it cannot fall behind unnoticed.

| Group | What it means | After a fix |
|---|---|---|
| `NEARLY_IDENTICAL` | The same text in both apps, apart from names and the language: `lib/fsrs.js`, `lib/link.js`, `public/theme.js`, most of `public/ui/` and `public/shared/` | Make the same edit in the other app |
| `SAME_DESIGN` | The same idea, written for each language: `lib/scheduler.js`, `lib/wordlists.js`, `lib/backup.js`, `public/views/settings.js`, `scripts/record-demo.js` and the like | Rewrite the fix there; the other app's tests say whether it took |
| In neither group | This app only. Everything about characters: `lib/tones.js`, `lib/small-words.js`, `public/shared/pinyin.js` | Nothing |

`npm run compare` ([scripts/compare-sibling.js](../scripts/compare-sibling.js)) does the looking. It expects the other app in the folder beside this one (or give its path: `npm run compare -- /path/to/Spanishmaxxing`), only reads it, and prints:

- **For the nearly identical files, the lines that differ.** Before comparing, `neutral()` replaces what is bound to differ (the app's name, the language's name, the port) with the same word in both, so what is left is a real difference. Some are meant (the tone colours here are the stress colours there); a new one is a fix that has not crossed over yet.
- **For the same-design files, which ones changed since the last comparison, and in which app**, with the commit messages. The text of these files differs everywhere, so comparing lines would say nothing; what matters is that one was touched and the other was not.
- **Files that are listed but missing in one app, and files both apps have that neither group names.** The second means the list needs a new line.

**Differences that are meant.** Most of the lines it prints are the language showing through, and they stay: the examples in comments, the colours (tones here, stress there), what a typed answer is compared by, the wording of a few messages. The longest is `scripts/check-pages.js`. Each app fills the throwaway deck with its own cards and looks for its own language's mark, and this one also types into Add to see the English follow the pinyin, which Spanish has no use for. The rest of that file is the same in both, and a new check goes into both.

When you have read the changes and carried over what needed it, `npm run compare -- --done` writes the current commit of each app into `scripts/last-comparison.json`, and the next comparison starts from there. The command shows where to look; it does not judge whether two files still agree, so it does not replace reading them. `test/compare.test.js` checks that every listed file exists and that none is in both groups.

## 12. Debugging

- **Server errors** print in the terminal where `npm start` is running.
- **Browser errors** show in Safari under Develop → Show JavaScript Console (enable the Develop menu in Safari's Advanced settings).
- **See what the server returns** by opening an API address directly, for example <http://localhost:4747/api/stats>.
- **Inspect the data** with `sqlite3 data/user.db`.
- **Check you broke nothing** with `npm test`. The tests run against a temporary copy and never touch your cards, and the AI is switched off for them, so they cost nothing.
- **Check the pages** with `npm run check-pages` after changing how one looks or works. The tests above never draw a page; this opens each one in a real Chrome, in light and dark, on a wide and a narrow window, and names those with an error, a failed request, text that was never filled in ("undefined"), something wider than the window, a button or link that a click cannot reach, a box without a name, a shortcut hint paler than the words beside it, a tab without the page's name or Chinese text without its mark. It finds the pages through the menus, so a new page is included by itself. One that no menu leads to has to be added at the end of `scripts/check-pages.js`. It also types into Add twice: a word you don't have (没关系), to see it drawn in the breakdown and open the side panel when clicked, and 便宜 with the pinyin "piányi", waiting for the English to become "cheap". Neither can be seen by a test without a browser. Nothing is saved.
- **A message popped up at the bottom of the page**: that is a request the server refused or could not complete. The same message, with more detail, is in the browser console; if the terminal also printed an error, it is a bug on the server side.
- **Find which file draws something** by its text: search the `public/` folder for the words you see on screen.
- **After editing server code**, stop and restart `npm start`. Changes to files in `public/` only need a page reload.
