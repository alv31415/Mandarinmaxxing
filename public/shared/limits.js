// Limits that the page and the server must agree on. They live here, inside public/, because both
// sides need the same numbers: the page to decide what to offer, the server to decide what to accept.
import { hanChars } from './pinyin.js';

// ----- adding many cards from a file (the page checks a file before reading it; lib/cardfile.js) -----

/** Above this many new cards the page asks once more before adding them. */
export const ASK_ABOVE = 20000;

/**
 * A larger file is refused, in bytes. This is a fuse and nothing more: it keeps a file that is not a
 * word list at all (a video dragged in by mistake) from being read into memory. 20 MB is about
 * 600,000 words. If you really have a larger list, raise this number.
 */
export const MAX_FILE = 20 * 1024 * 1024;

/** The same kind of fuse for an uploaded backup. A deck of 8,000 words with years of reviews is a few tens of megabytes. */
export const MAX_BACKUP = 300 * 1024 * 1024;

// ----- example sentences ("In context": public/ui/examples.js and lib/examples.js) -----

/**
 * How many examples go with a card in a review; a card's own page shows them all. Here because the
 * server cuts the list for a new review card and the page cuts it again when the card on screen is
 * brought up to date (examples written while you were looking at it).
 */
export const REVIEW_SHOWS = 4;

/**
 * A card with more Chinese characters than this is a sentence already, not a word to be shown in
 * sentences. Words and set phrases reach four characters (不好意思) and now and then six; a card
 * longer than that is something you say whole.
 */
export const WORD_MAX = 6;

/**
 * Is this card a sentence? The AI is not asked for examples of a sentence: a sentence that contains
 * your whole sentence teaches little, and costs a request. Punctuation and spaces do not count.
 */
export const isSentence = (hanzi) => hanChars(String(hanzi ?? '')).length > WORD_MAX;
