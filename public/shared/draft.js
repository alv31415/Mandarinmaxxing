// What a drafted card changes in the form. A pure function, so the tests can check it without a browser.

/**
 * What the boxes should hold once a draft has come back.
 *   boxes  what they hold now: { pinyin, english, notes }
 *   draft  the server's answer (draft() in lib/lookup.js). When the AI failed, it holds the dictionary's guess instead.
 * The AI's pinyin and translation go in, since you asked for them. The dictionary's you did not ask for, so
 * each only fills a box that is empty and never replaces what you typed.
 */
export function draftedBoxes({ pinyin, english, notes }, draft) {
  const byAi = draft.source === 'ai';
  return {
    pinyin: byAi || !pinyin.trim() ? draft.pinyin : pinyin,
    english: byAi || !english.trim() ? draft.english + (draft.literal ? ` (lit. ${draft.literal})` : '') : english,
    notes: notes || draft.note || '',
  };
}
