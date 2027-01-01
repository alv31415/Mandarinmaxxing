// Messages used in more than one place, each written once: the same thing is then always said in the
// same words, and to reword it you change one line. A message used in a single place stays there.
// The server sends some of these and the page shows others itself, so both import them from here.
import { HAN } from './pinyin.js';

/** Something asked for has been deleted, usually in another tab: gone('card'), gone('text'), gone('tag'). */
export const gone = (thing) => `This ${thing} no longer exists.`;

export const HAVE_CARD = 'You already have this card.';
export const IN_YOUR_CARDS = 'in your cards';                       // the label beside a word
export const AUTO_TRANSLATED = 'automatic translation (check it)';  // the label on a guess from the dictionary
export const ENTER_CHINESE = 'Enter some Chinese first.';
export const ANSWERED = 'You’ve already answered this.';            // a double key press, or another tab
export const NO_VOICE = 'No Chinese voice found on this computer.';
export const SOMETHING_WRONG = 'Something went wrong. Reload the page and try again.';

export const AI_OFF = 'AI is off because the app was started with --no-ai.';
/** The AI answered nothing we can use, for whatever reason: all you can do is try again. (lib/ai.js logs the reason.) */
export const aiFailed = (name) => `${name} couldn’t answer. Please try again.`;

/**
 * In the preview of a file or a list, which column was read as what: "Columns read: Word as Chinese, Meaning as meaning."
 *   read  what to list, already in words: ['Word as Chinese', 'Meaning as meaning']
 */
export const columnsRead = (headerless, read) => `${headerless ? 'No column names found, so the columns were read in this order: ' : 'Columns read: '}${read.join(', ')}.`;

const FIRST_LINE_USED = 'The first line was read as column names. If it’s a card, add a line above it that names the columns, for example: Word,Pinyin,Meaning';
/**
 * In the same previews: the first line has a Chinese name for the word but none for the meaning, so it might
 * have been a card. Returns the sentence that says so, or '' when there is no such doubt.
 *   seen  what the server made of the file: { headerless, columns }
 */
export const firstLineDoubt = (seen) => (!seen.headerless && !seen.columns.meaning && HAN.test(seen.columns.word ?? '') ? FIRST_LINE_USED : '');

export const offline = (site) => `Couldn’t reach ${site}. Check your internet connection and try again.`;
export const LIST_UNREADABLE = 'This word list couldn’t be read. Its format may have changed, so check for an app update.';
/** A linked list whose site you haven't said yes to: nothing is asked of that site. The page puts an “Allow” button beside it. */
export const notAllowed = (site) => `This list isn’t checked for updates, because you haven’t allowed ${site}.`;
