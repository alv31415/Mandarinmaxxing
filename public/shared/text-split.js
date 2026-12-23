// Cutting a block of Chinese text into lines to memorise. Pure functions, so the page can show
// the split as you type and the tests can check it without a browser.
import { HAN } from './pinyin.js';

// A sentence ends at one of these, plus any closing quote or bracket that follows it.
const SENTENCE_END = /([。！？!?；;…]+[”’」』）)]*)/gu;

/**
 * Puts each sentence on a line of its own: "你好。你吃了吗？" -> "你好。\n你吃了吗？".
 * Line breaks already in the text are kept, so a poem pasted one verse per line stays that way.
 */
export function oneSentencePerLine(text) {
  return String(text ?? '')
    .replace(SENTENCE_END, '$1\n')
    .split('\n').map((line) => line.trim()).filter(Boolean).join('\n');
}

/** The lines of a text that can become cards: trimmed, and only those containing Chinese. */
export function linesOf(text) {
  return String(text ?? '').split('\n').map((line) => line.trim().replace(/\s+/g, ' ')).filter((line) => HAN.test(line));
}
