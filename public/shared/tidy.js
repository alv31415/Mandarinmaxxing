// Cleaning text before it is stored. Text copied from a web page, a PDF or a spreadsheet often
// carries characters that take no room on screen: you cannot see them, but the computer does, so
// "你好" with one inside is a different text from the "你好" you would type.
// Everything that stores text you typed, pasted, imported or downloaded passes it through here.

// What is removed:
//   U+0000–001F, 007F   control characters (tab, new line and carriage return are kept: they are spaces)
//   U+00AD              soft hyphen: "break the word here if the line is full"
//   U+200B, 200C, 2060  zero-width space, zero-width non-joiner, word joiner
//   U+200E, 200F, 202A–202E, 2066–2069   marks that set the writing direction
//   U+2061–2064         invisible mathematical signs
//   U+FEFF              the "byte order mark" some files begin with
// U+200D, the zero-width joiner, is kept by visible(): it is what holds an emoji such as 👩‍🚀 together.
const INVISIBLE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u00AD\u200B\u200C\u200E\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF]/g;

/** The text without the characters nobody can see. Spaces and line breaks are left as they are. */
export const visible = (s) => String(s ?? '').replace(INVISIBLE, '');

/**
 * One line of text as stored: nothing invisible, no space at either end, one space between words.
 * Every kind of space counts, also the wide one Chinese text uses (U+3000) and the "no-break" space of web pages.
 */
export const tidyLine = (s) => visible(s).replace(/\s+/g, ' ').trim();

/** The same for Chinese and pinyin, where no emoji belongs: the zero-width joiner goes too. */
export const tidyWord = (s) => tidyLine(String(s ?? '').replace(/\u200D/g, ''));
