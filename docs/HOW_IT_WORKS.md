# How Mandarinmaxxing works

This guide is for reading alongside the code. It assumes you can program but are new to JavaScript, web servers and databases. Each section says what a piece does, where it lives, and why it was built that way.

## 1. The big picture

The app is three things:

```
 Browser (public/)            Server (server.js + lib/)            Files (data/)
┌────────────────────┐  HTTP  ┌──────────────────────────┐  SQL  ┌───────────────┐
│ index.html         │ ─────▶ │ routes: /api/...         │ ────▶ │ user.db       │
│ style.css          │  JSON  │ lib/scheduler, breakdown,│       │ reference.db  │
│ app.js, views/, ui/│ ◀───── │ stats, suggest, claude   │ ◀──── │               │
└────────────────────┘        └──────────────────────────┘       └───────────────┘
                                          │ HTTPS (optional)
                                          ▼
                                     Claude API
```

- The **browser** only draws things and reacts to clicks and keys. It holds no data of its own.
- The **server** is a Node.js program on your Mac. It answers requests such as "give me the next card" with JSON (a text format for structured data).
- The **database** is two files on disk. All knowledge and all memory of what you have studied is there.

When you press `3` (Good) on a card, this happens:

1. `public/views/review.js` sends `POST /api/review/answer` with `{ cardId, rating: 3 }`.
2. `server.js` finds the matching route and calls `answer()` in `lib/scheduler.js`.
3. `answer()` reads the card row from SQLite, asks `lib/fsrs.js` for the new schedule, writes the updated card and a row in the review log.
4. The browser asks `GET /api/review/next` and draws the next card.

**Why this shape.** A browser UI needs no installation and is easy to restyle. A local server is needed because a web page cannot read files on your disk or keep an API key secret. Everything runs on `127.0.0.1`, which means only this Mac can reach it.

**Why so few dependencies.** Node 26 ships with an HTTP server, SQLite and a test runner. The only installed package is the Anthropic SDK, and the app runs without it.

## 2. Files, in reading order

**The server** (runs in Node.js)

| File | Read it to understand |
|---|---|
| `lib/db.js` | The database tables, settings, and upgrades to an existing database |
| `lib/errors.js` | How a refusal such as "that card already exists" is reported |
| `lib/fsrs.js` | The memory model behind spaced repetition |
| `lib/scheduler.js` | Which card comes next; recording answers; undo |
| `lib/dictionary.js` | Looking text up in the reference data: readings, meanings, splitting phrases into words |
| `lib/breakdown.js` | What characters are made of, which cards share them, the breakdown tree, "why is it built like this?" |
| `lib/lookup.js` | What the page asks about text that is not a card yet: its breakdown, a drafted card, "why is it built like this?" (dictionary plus Claude) |
| `lib/notes.js` | Creating and editing cards |
| `lib/tags.js` | Tags |
| `lib/starter.js` | The example cards offered to a new user |
| `lib/stats.js` | Statistics |
| `lib/suggest.js` | Suggestions, offline and via Claude |
| `lib/claude.js` | All communication with the Claude API |
| `server.js` | The list of API routes; serving the pages |

**The page** (runs in the browser; section 10 explains how these fit together)

| File | Read it to understand |
|---|---|
| `public/index.html` | The fixed frame: header, navigation, and the empty `<main>` the pages are drawn into |
| `public/app.js` | The router: which page to show for which address |
| `public/views/*.js` | One file per page: `review`, `cards`, `note`, `add`, `discover`, `stats`, `settings`, `help` |
| `public/ui/dom.js` | `h()`, the function every element on screen is built with |
| `public/ui/api.js` | `api()`, the function every request to the server goes through |
| `public/ui/common.js` | Shared small pieces: messages, Chinese text with pinyin, labels |
| `public/ui/tree.js` | The breakdown tree |
| `public/ui/panel.js` | The side panel that opens from the tree: details, adding a card, opening a card |
| `public/ui/card-form.js` | The form for adding a card, shown by the Add page and by the side panel |
| `public/ui/card-editor.js` | The memory table and edit form of an existing card, shown by the card's page and by the side panel |
| `public/ui/tags.js`, `hints.js` | The tag picker; the first-visit hints |
| `public/style.css` | All styling |

**Used by both**

| File | Read it to understand |
|---|---|
| `public/shared/pinyin.js` | Pinyin handling and checking a typed answer |
| `public/shared/review-logic.js` | What a key press means on the Review page, and other decisions with no drawing in them |
| `public/shared/latest-only.js` | The "latest wins" guard for anything that waits on the server |
| `public/shared/keys.js` | Which Enter presses mean "save" (not the one that confirms characters on a Chinese keyboard) |
| `public/shared/tree-depth.js` | How much of a breakdown is open: the depth of the whole tree, and nodes opened or closed by hand |

These live under `public/` because a browser can only load files from that folder; the server imports them from there. Having one copy means the tests exercise the same code the page runs.

**Scripts and tests**

| File | Read it to understand |
|---|---|
| `scripts/setup.js` | Building the reference database from downloads |
| `scripts/import-deck.js` | Importing a flashcard export |
| `scripts/polish.js` | One-off pinyin correction with Claude |
| `scripts/sandbox.js` | Running a safe test copy of the app |
| `test/*.test.js` | Examples of how each piece is expected to behave, one file per area (`scheduler`, `notes`, `server`, …) |
| `test/helpers.js` | The set-up every test file shares: a throwaway data folder |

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

**Why split them.** Rebuilding or upgrading the dictionary can never damage your cards, and backing up means copying one small file. `db.js` opens `user.db` and *attaches* the other file under the name `ref`, so one query can use both (`ref.dict`, `ref.chars`, `ref.hsk`).

### Tables in user.db

| Table | One row is | Key columns |
|---|---|---|
| `notes` | A phrase you are learning | `hanzi`, `pinyin`, `english`, `notes`, `needs_check` |
| `cards` | One review direction of a note | `note_id`, `direction`, `state`, `due`, `stability`, `difficulty` |
| `reviews` | One time you answered a card | `card_id`, `ts`, `rating`, `mode`, `duration_ms`, `prev` |
| `tags` | A label you invented, such as "colours" | `name` |
| `note_tags` | One tag on one note | `note_id`, `tag_id` |
| `suggestions` | A Claude suggestion, or a dismissed word | `hanzi`, `reason`, `status` |
| `ai_cache` | A stored Claude answer | `key`, `response` |
| `settings` | One setting | `key`, `value` |

**Why notes and cards are separate.** A phrase has one set of facts (characters, pinyin, meaning) but two things to remember: reading it (中 → EN) and producing it (EN → 中). You forget these at different rates, so each gets its own schedule. Editing the note fixes both cards at once. This is the same model Anki uses.

**Why tags need two tables.** A note can have several tags, and a tag can be on many notes. A single `tag` column on `notes` could hold only one, and a comma-separated list in that column would be awkward to search and rename. The standard answer is a third table with one row per pairing: `note_tags` says "note 12 has tag 3". Finding a tag's cards, or a card's tags, is then one lookup in that table. Renaming a tag changes one row in `tags` and every card follows. The code is in `lib/tags.js`.

**Tags and review.** Choosing a tag on the Review page only filters which cards the queue offers (`scopeFilter` in `lib/scheduler.js`). Progress lives on the card, never on the tag, so a card with two tags has one schedule and is done for both once reviewed. The daily limit of new cards is likewise counted across the whole deck.

**Tags elsewhere.** Stats has a "By tag" table (`stats()` in `lib/stats.js` joins `note_tags` to `cards` and `reviews`). On Discover, Claude can be asked for ideas to grow one tag: the tag's name and cards are sent along with the deck, each idea is stored with that tag name in `suggestions.tag`, and adding the idea gives the new card the tag. The offline suggestions do not use tags, because the dictionary knows which characters a word shares with yours but not what topic it belongs to.

**Upgrading an existing database.** `USER_SCHEMA` in `lib/db.js` describes the newest shape of every table, and `CREATE TABLE IF NOT EXISTS` builds it for a brand-new file. It does nothing to a table that already exists, so a change to an existing table is also written as a numbered step in the `MIGRATIONS` list. Every SQLite file has one spare integer called `user_version`; the app stores in it how many steps that file has had. A brand-new file is marked as fully up to date straight away; an existing file runs only the steps it is missing, when the app starts. To change the schema: edit `USER_SCHEMA`, then append one function to `MIGRATIONS`. Never edit or reorder old steps, because existing files have already run them.

**What counts as the same card.** Two cards are the same when their Chinese characters match, ignoring punctuation and spaces, so 你好 and 你好！ cannot both exist. Each note stores those characters in a second column, `card_key`, which has a `UNIQUE` index. An index is a sorted lookup table the database keeps beside the real one: it makes "is there a note with this key?" instant however big the deck is, and `UNIQUE` makes the database itself refuse a second note with the same key. So the rule holds even if some future code forgets to check. `createNote` and `updateNote` in `lib/notes.js` look the key up first so they can give a friendly message, and the Add page, suggestions and statistics compare the same way (`cardKey()`).

**Why a review log.** `reviews` is never needed to schedule the next review; `cards` already has the current state. It exists so statistics can be computed, so undo is possible (`prev` stores the card as it was before the answer), and so the scheduler's parameters could one day be tuned to your own memory.

**What is not stored.** There is no table of characters you know and no table of radical counts. Those are computed from `notes` each time (see section 6). With a few hundred cards this takes milliseconds, and stored copies could drift out of sync with the notes.

### Reading the SQL

Queries look like this one from `scheduler.js`:

```sql
SELECT c.*, n.hanzi, n.pinyin, n.english
FROM cards c JOIN notes n ON n.id = c.note_id
WHERE c.state = 2 AND c.due <= ?
ORDER BY c.due LIMIT 1
```

Read it as: take cards (`c`) together with the note each belongs to (`n`); keep those in review state that are due; return the earliest one. The `?` is filled in safely by the code (`.get(now)`), which avoids building SQL out of strings.

`tx(db, fn)` in `db.js` runs several writes as one *transaction*: either all of them happen or none do. `answer()` uses it so a card can never be updated without its log row.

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
2. Review cards that are due, most overdue first.
3. A new card, if today's limit is not used up.
4. A learning card due within 20 minutes, so a session can finish.

Two details worth knowing:

- The study day starts at 04:00, so a late-night session counts for the day you started it.
- A new card is held back if the other direction of the same note was studied today. Otherwise seeing 中 → EN would give away EN → 中 a minute later.

## 5. Text: pinyin, words and the breakdown tree (`lib/dictionary.js`, `lib/breakdown.js`)

### Pinyin format

Pinyin is stored as one syllable per Chinese character, separated by spaces: `wǒ tóng yì`. This simple rule is what lets the interface line each syllable up above its character and colour both by tone. Latin letters and punctuation in a phrase are skipped.

### Splitting a phrase into words

Chinese has no spaces, so `segment()` finds words by **longest match**: at each position it tries the longest dictionary word starting there, then shorter ones, down to a single character.

This is simple and usually right, but it can take a character that belongs to the next word. `说中文` would split as `说中 | 文`. One extra rule handles the common case: a rare two-character match is rejected when its second character starts a common word (`中文`).

### Choosing a reading

Many characters have several readings (得 is `de`, `dé` or `děi`). Offline, the app uses the dictionary's reading for the word, a short table of preferred readings for characters standing alone, mostly grammar particles (`PREFERRED_READING`), and otherwise the most common reading of the character. This is a guess. Claude does better because it reads the whole phrase, which is why the Add page offers "Draft with Claude" and why `scripts/polish.js` was run once over your imported deck.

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
- `explainWhy()` in `lib/claude.js` sends the same facts (`whyFacts()`) to Claude and gets a fuller sentence, which replaces the short one a moment later. The answer is cached, so each character is asked about once.

Claude is given the recorded etymology and told to keep history and memory tricks apart: when a part is only there for its sound, or the real origin is obscure, it has to say so. Without that instruction a model will happily invent a plausible story for every character.

**Why components stop where they do.** Decomposing all the way down ends in single strokes (二 into 一 and 一), which teaches nothing. A component is opened further only if one of its own parts is itself a compound.

**Why the tree is computed and not stored.** `deckIndex()` scans all notes once and builds lookup tables (character → notes, component → characters). Adding or deleting a card needs no bookkeeping: the next request simply sees the new deck.

## 6. Statistics (`lib/stats.js`)

Every number on the Stats page is derived on request:

- **Characters, radicals, components** come from walking the notes and their decompositions.
- **Activity, recall rate, time per card** come from the `reviews` log.
- **Forecast** counts cards by their `due` date.

The difference between the "Radicals" and "All components" tabs: a character has exactly one official radical (the one dictionaries file it under), but may contain several components at several depths.

## 7. Suggestions (`lib/suggest.js`)

Both kinds of suggestion follow one principle: a good next word is useful and close to what you already know, ideally with exactly one new character.

**Offline.** For every word in the HSK list, count how many of its characters are in your deck. Keep words with at most one unknown character, rank by how common the word is, and limit how many hang off the same known character so the list stays varied. Words already inside one of your phrases are skipped.

**Claude.** The server sends your deck (characters and meanings only) and asks for opposites, missing members of sets, same-topic words, and register variants, each tied to a specific card with a one-line reason. The reply is then checked by code: duplicates are dropped, pinyin with the wrong syllable count is replaced from the dictionary, and new characters are counted the same way as offline.

**Why both.** The dictionary knows which characters words share but not that 早安 is the counterpart of 晚安. Claude knows that, but needs a network and credits. The offline list is always there.

## 8. Claude (`lib/claude.js`)

All API use is in this one file, behind four functions: `draftCard`, `polishPinyin`, `suggestWords`, `explainWhy`.

Design rules it follows:

- **Optional.** Every function returns `{ ok: true, data }` or `{ ok: false, reason }` and never throws for expected problems (no key, no credits, offline). Callers fall back to the dictionary.
- **Structured output.** Each request includes a JSON schema, so the reply is guaranteed to be parseable data with the expected fields, not free text.
- **Cached.** Answers are stored in `ai_cache`, keyed by a hash of the question. Asking for the same phrase twice costs nothing. Suggestions are not cached, because asking again should produce new ideas.
- **The key stays on the server.** The browser never sees it. It is read from `.env`, which git ignores.

The model is a setting (`model` in `lib/db.js`, default `claude-opus-5-5`).

## 9. The server (`server.js`)

The `routes` array is the table of contents of the backend: each entry is a method, a path and a function. Reading that array top to bottom tells you everything the app can do.

Below it, `handle()` is the plumbing every request goes through: work out the path, check the request comes from the app's own page, find the matching route, read the body as JSON, call the route's function, and send back what it returns as JSON.

**How errors travel.** Code anywhere in `lib/` refuses a request by throwing `httpError(status, message)` from `lib/errors.js`, for example `httpError(409, 'That card already exists.')`. `handle()` catches it and sends that status and message to the page. The status says whose fault it is:

| Status | Meaning | Example |
|---|---|---|
| 400 | The request itself is wrong | a setting outside its allowed range, invalid JSON |
| 403 | Not allowed | a request from another website |
| 404 | No such thing | a card that was deleted |
| 409 | It clashes with what is stored | a duplicate card; a card that was already answered |
| 500 | A bug in the app | anything thrown without a status |

Only a 500 is printed in the terminal, so the terminal shows real bugs and nothing else.

**Starting.** `start(port)` creates the server. Running `node server.js` calls it for you; the tests and the sandbox script import the file and call `start()` themselves, the tests with port 0, which means "any free port".

## 10. The interface (`public/`)

There is no framework. The page is plain JavaScript split into small files, loaded by the browser directly: `index.html` loads `app.js`, and each file `import`s what it needs. There is no build step, so a change to any file shows up on the next page reload.

### Four ideas carry all of it

1. **`h(tag, attributes, ...children)` creates one HTML element** (`ui/dom.js`). Nested calls build a page:

   ```js
   h('button', { class: 'btn', onclick: save }, 'Save')
   ```

   Text always goes in as text and never as HTML, so content from your cards cannot break or hijack the page.

2. **A view is a function that draws one page** (`views/*.js`). It fetches what it needs with `api()` and builds the page with `h()`. Pages that change while you use them (Review most of all) keep their state in a few local variables and call a `render()` function that redraws everything from those variables. Redrawing from scratch is wasteful in theory and unnoticeable at this size, and it means the screen can never disagree with the state.

3. **The router picks the view** (`app.js`). It reads the part of the address after `#` (`#/stats`, `#/note/12`) and calls the matching view. Because the address changes on every navigation, the browser's back and forward buttons work for free.

4. **Decisions are kept apart from drawing** (`shared/*.js`). "What does this key press do?" and "is this typed answer right?" are plain functions that take values and return values. They never touch the page, so `npm test` can run them without a browser.

### What happens when you navigate

`route()` in `app.js` runs at start-up and whenever the address changes:

1. It asks the server for `/api/state` (settings, whether Claude is set up, how many cards you have) and stores the answer in `session` (`ui/common.js`), where any view can read it.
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
| `ctx.onKey(fn)` | Sets this page's keyboard shortcuts |
| `ctx.onDeckChanged(fn)` | Runs `fn` when a card is added, edited or deleted in the side panel, so the page can update itself |
| `ctx.hint(name)` | Shows or hides the first-visit hint strip |
| `ctx.reload()` | Draws the page again from fresh data |

Everything a view does outside its own page goes through `ctx`. That is what stops a page you have already left from changing the shortcuts or hints of the page you are on.

### Reading one view: Review

`views/review.js` is the busiest file and shows the pattern the others follow:

- **State at the top:** `card`, `flipped`, `verdict`, `mode` and a few more variables describe everything on screen.
- **Actions in the middle:** `flip()`, `grade()`, `undo()`, `toggleMode()`. Each changes the state, usually talks to the server, then calls `render()`.
- **Drawing at the bottom:** `render()` chooses between the welcome screen, the "done" screen and a card, and builds it from the state.
- **Keys:** the handler asks `reviewKeyAction()` what the key means, then calls the matching action. The rule that a held-down key does nothing lives there, with a test.

### When something fails

`api()` throws if the server refuses. A view catches the errors it can explain in context (the Add page shows "That card already exists"). Anything not caught reaches a single listener in `app.js` that shows the message on screen, so a failed click is never silent.

### Styling

All styling is in `public/style.css`: the page code only names classes. The one exception is the bars on the Stats page, whose length is set from the data. Colours are variables at the top of the file, with a second set for dark mode, so restyling means editing a dozen lines.

## 11. How to change things

| I want to… | Start here |
|---|---|
| Change colours, sizes, spacing | `public/style.css`, variables at the top |
| Change what a card shows | `renderCard()` in `public/views/review.js` |
| Change a keyboard shortcut | `reviewKeyAction()` in `public/shared/review-logic.js`, and the Help page |
| Change learning steps or intervals | `STEPS` and `schedule()` in `lib/fsrs.js` |
| Change the order cards appear | `nextCard()` in `lib/scheduler.js` |
| Fix a wrong reading for a character on its own | `PREFERRED_READING` in `lib/dictionary.js` |
| Change what Claude is asked | The `system` texts in `lib/claude.js` |
| Change how offline suggestions are ranked | `offlineSuggestions()` in `lib/suggest.js` |
| Change the example cards for new users | `STARTER` in `lib/starter.js` |
| Add a statistic | Compute it in `lib/stats.js`, draw it in `public/views/stats.js` |
| Add a setting | A default and a validity rule in `lib/db.js`, a control in `public/views/settings.js` |
| Add a field to cards | The column in `lib/db.js` (see below), then `lib/notes.js`, then the forms in `ui/card-form.js` (adding: shown by the Add page and by the side panel) and `ui/card-editor.js` (editing: shown by the card's page and by the side panel) |
| Add a new page | A file in `public/views/`, an entry in `VIEWS` in `public/app.js`, a link in `index.html` |

Adding a column to a table that already exists takes two edits in `lib/db.js`: add it to `USER_SCHEMA` (for new databases) and append a step to `MIGRATIONS` (for existing ones). Section 3 explains why. The app then upgrades your `user.db` by itself the next time it starts.

When you fix a bug, add a test that fails without the fix. Put it in the file for that area (`test/scheduler.test.js`, `test/notes.test.js`, …), name it after the behaviour it protects, and copy the shape of a neighbouring test. Any new file named `test/<something>.test.js` is picked up by `npm test` automatically; start it with `import './helpers.js'`.

### Trying changes safely: the sandbox

`npm run sandbox` starts a second copy of the app at <http://localhost:4748> that keeps its cards in `data/sandbox/` instead of `data/user.db`. Use it to try a new feature, or to see the app as a new user would, without risking your real deck. It can run at the same time as the real app.

| Command | What you get |
|---|---|
| `npm run sandbox` | The sandbox as you last left it (empty the first time). |
| `npm run sandbox -- --reset` | An empty deck: the welcome screen and first-time hints. |
| `npm run sandbox -- --copy` | A fresh copy of your real deck to experiment on. |

How it works: `lib/db.js` decides where the data lives from an environment variable, `MANDARIN_DATA_DIR`. [scripts/sandbox.js](../scripts/sandbox.js) sets that variable to `data/sandbox`, picks another port, and then starts the ordinary server. The same code runs; only the data folder differs. The page shows a "sandbox" label next to the title so you can tell the two apart. Page hints are remembered separately as well, because the browser stores them per address and the port is part of the address.

## 12. Debugging

- **Server errors** print in the terminal where `npm start` is running.
- **Browser errors** show in Safari under Develop → Show JavaScript Console (enable the Develop menu in Safari's Advanced settings).
- **See what the server returns** by opening an API address directly, for example <http://localhost:4747/api/stats>.
- **Inspect the data** with `sqlite3 data/user.db`.
- **Check you broke nothing** with `npm test`. The tests run against a temporary copy and never touch your cards.
- **A message popped up at the bottom of the page**: that is a request the server refused or could not complete. The same message, with more detail, is in the browser console; if the terminal also printed an error, it is a bug on the server side.
- **Find which file draws something** by its text: search the `public/` folder for the words you see on screen.
- **After editing server code**, stop and restart `npm start`. Changes to files in `public/` only need a page reload.
