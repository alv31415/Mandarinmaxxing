// The Help page (the "?" link): shortcuts, what each page is for, how tags work, and where to send feedback.
import { h, fill } from '../ui/dom.js';
import { session, toast, kbd, outsideLink } from '../ui/common.js';
import { resetHints } from '../ui/hints.js';
import { issueUrl, FEEDBACK_FORM } from '../shared/feedback.js';
import { CHECK_EXPLAINED } from '../ui/wordlists.js';

const row = (what, text) => h('tr', {}, h('td', {}, what), h('td', { class: 'muted' }, text));

export function helpView(ctx) {
  const showHintsAgain = () => {
    resetHints();
    toast('Hints will show again on each page');
  };
  // Links that open in a new tab, so the app stays where it is.
  const outside = (href, label) => outsideLink(href, label, { class: 'btn' });
  const about = { ...session.about, browser: navigator.userAgent };
  fill(ctx.page, h('div', { class: 'help' },
    h('h1', {}, 'Help'),
    h('p', {}, 'Each card is shown again just before you are likely to forget it. '
      + 'Review what is due each day; the app works out the timing from your grades.'),

    h('h2', {}, 'Keyboard shortcuts on the Review page'),
    h('table', {},
      row(kbd('space'), 'Flip the card. Pressed again, it grades the card Good; after a typed answer, the grade the check suggests (the highlighted one).'),
      row([kbd('1'), kbd('2'), kbd('3'), kbd('4')], 'Grade: Again (forgot), Hard, Good, Easy.'),
      row(kbd('u'), 'Undo the last grade.'),
      row(kbd('b'), 'Show or hide the breakdown of the characters (once the answer is showing).'),
      row(kbd('p'), 'Play the Chinese again, once the answer is showing; on a listening card, at any time (shift-click the 🔊 button to hear it slowly).'),
      row(kbd('↑'), 'On a listening card, while you type: hear it again (with shift: slowly).'),
      row(kbd('t'), 'Switch between flipping cards and typing the answer (a listening card is always typed).')),
    h('p', {}, 'In typing mode you answer in characters or in pinyin (nǐ hǎo, ni3 hao3 or nihao). What you typed then appears under the answer, marked piece by piece: '
      + 'green is right; amber with a dotted line is the right sound with a wrong or missing tone; red and crossed out does not belong there; a red “_” stands where you left a character or syllable out.'),

    h('h2', {}, 'Pages'),
    h('table', {},
      row('Review', 'Study the cards that are due today.'),
      row('Cards', 'Search, open and edit your deck.'),
      row('Add', 'Make a new card from any Chinese word or phrase, or many at once from a CSV file.'),
      row('Texts', 'Learn a passage by heart, line by line.'),
      row('Tones', 'Train your ear: hear a word and say which tones it has.'),
      row('Discover', 'Ready-made word lists to fetch, and suggestions for what to learn next.'),
      row('Stats', 'Your activity, and the radicals and components in your deck.'),
      row('Settings', 'New cards per day, card directions, tone colours, and “Download a backup”.')),

    h('h2', {}, 'Listening cards'),
    h('p', {}, 'Switched off to start with. Tick “Also study listening cards” in Settings and every word gets one more card: you hear the Chinese and type what you heard, in pinyin with tones or in characters, whether typing mode is on or not. '
      + 'If the characters you typed sound the same but are other characters (她 for 他), the check says so and suggests Hard, not Again. If you hear nothing, press the 🔊 button: a browser plays no sound on a page you have not clicked or typed on yet.'),

    h('h2', {}, 'Tags'),
    h('p', {}, 'Tags are labels you make up to group cards, such as “colours” or “top 100”. '
      + 'A card can have several. Add them when creating a card or on its page.'),
    h('p', {}, 'On the Cards page, click a tag to see only its cards. On the Review page, the menu next to the counts '
      + 'switches between all cards and one tag. Each card has a single schedule: reviewing it under one tag counts '
      + 'everywhere, and the daily limits of new cards do not depend on the tag.'),

    h('h2', {}, 'Word lists'),
    h('p', {}, 'Discover offers ready-made lists such as HSK 1. The app does not come with their words: “Fetch” downloads the one list you chose. '
      + 'Its words then become cards a few each day, most common first, and every card of the list carries the list’s tag, so the Review page can show that list alone. '
      + 'A word you already have as a card is not duplicated; it just gets the tag. The lists and their meanings are by Pandarin (pandarin.me, CC BY 4.0). They are used as Pandarin publishes them: this app has not checked them word by word. If a meaning looks wrong, edit the card; a meaning you edited is left alone from then on.'),
    h('p', {}, 'Some words have a second meaning at a higher level: 只 is “measure word for animals” in HSK 1 and “only” in HSK 3. A card shows the meanings of the lists you have fetched. '
      + 'Fetching the higher list later adds its meaning to the card you already have, and the list’s box on Discover tells you which cards changed. A meaning you edited yourself is left alone.'),
    h('p', {}, 'A list of your own: under the ready-made lists, “A list from a link” takes the address of a CSV file on the internet (a spreadsheet you published, a teacher’s list). '
      + '“Look” shows what it holds before anything is kept. The first time you use a site the app asks whether you want lists from there, before it contacts the site: '
      + 'the site then sees your internet address, as any site you visit does, and nothing about you or your cards is sent. '
      + 'If that site passes the app on to another one, you are asked about that one too. The sites you said yes to are listed under the address box, each with “Forget”. '
      + 'Only https addresses on the public internet are accepted, the file is read as text and never run, and a linked list never rewords a card you already have. '
      + 'Its words become cards in the file’s own order. A word the file gives no meaning gets the dictionary’s, flagged “check”.'),
    h('p', {}, 'Your own cards, word lists and texts each have their own daily limit of new cards (Settings), so none of them slows the others down; one switch there puts everything under a single limit instead. '
      + 'The limit is a pace, not a cap: “More now” turns the next ten words into cards on the spot, as often as you like, and you can start another list at any time.'),
    h('p', {}, h('b', {}, 'Check what I already know first'), ' is an optional switch on each list. ', CHECK_EXPLAINED),

    h('h2', {}, 'Texts'),
    h('p', {}, 'Paste a poem, song or dialogue on the Texts page, one line per card (“One sentence per line” cuts prose for you), and press Preview. '
      + 'Each line comes with pinyin and a translation to check. Without an AI the translation is the dictionary’s, word by word: type your own over it where it reads badly. '
      + 'A line you save with that guess untouched is marked “check”, so you can tell it from one you wrote. With an AI set up, a button translates the whole passage, keeps the translations you typed that are right, and says so on every line it changed.'),
    h('p', {}, 'Each line is an ordinary card, asked like any other. It also gets one more card, “what comes next”: you see the lines before it and say the line. '
      + 'Knowing every line is not yet knowing the text; that card is what joins them. After a refrain, where the same lines come before different verses, the card also shows the last line of the verse before, so you know which place is meant.'),
    h('p', {}, 'The title becomes a tag, so “Review this text” studies that passage alone. Lines are introduced in order, a few a day, with a daily limit of their own (Settings). '
      + 'The page of a text also lists its words you have no card for. Deleting a text asks whether its cards should go too.'),

    h('h2', {}, 'Tips'),
    h('p', {}, 'Click any character in a breakdown tree to see its meaning, its parts and why it is built that way.'),
    h('p', {}, 'Under the breakdown of a sentence, “How this sentence works” gives short notes on the common words in it. With an AI set up, a button there asks for a fuller explanation in plain words: what each part is doing, what would be lost without the small words, and two sentences built the same way to try (“Say it yourself”). It is asked only when you press the button, and then kept. Each of those two sentences can be added as a card, or click one of its words to add just that word.'),
    h('p', {}, 'You can leave a card in the middle of a review to look something up on another page. When you come back, the card is as you left it: flipped or not, what you typed, the breakdown open.'),
    h('p', {}, 'Under what an AI wrote for you (a suggestion, example sentences, an explanation) there are two thumbs. Say whether it helped, and why if you like: the AI is told the next time it writes that kind of thing. After a thumb down on an explanation, “Write it again” asks for a better one. Settings lists what you have said.'),
    h('p', {}, 'A long phrase makes a big tree. The buttons above it choose how deep it goes (words, characters or components), and the small + and − under a word or character open or close just that one. Settings has the depth a breakdown starts at.'),
    h('div', { class: 'row' }, h('button', { class: 'btn', onclick: showHintsAgain }, 'Show the page hints again')),

    h('h2', {}, 'Feedback'),
    h('p', {}, 'Found something that does not work, or have an idea? Both are welcome. The first two buttons open a page on GitHub with the questions '
      + 'already written; you need a free GitHub account to send it. The third is a short form that needs no account.'),
    h('div', { class: 'row' },
      outside(issueUrl('bug', about), 'Report a problem'),
      outside(issueUrl('idea'), 'Suggest an idea'),
      FEEDBACK_FORM ? outside(FEEDBACK_FORM, 'Use the form instead') : null),
    h('p', { class: 'muted small' }, 'The app sends nothing by itself. A problem report starts with the versions of the app and of your browser, '
      + 'which you can read and delete before sending. Your cards are never included.')));
}
