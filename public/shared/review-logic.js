// The decisions of the Review page, kept apart from the code that draws it. These are "pure"
// functions: they only look at their inputs and return an answer, without touching the page.
// That is what lets test/core.test.js run them in Node, where there is no browser.

/**
 * What a key press means on the Review page.
 * @param press  { key, repeat, typing }  repeat: the key is being held down (the browser re-sends it);
 *                                        typing: the press happened inside a text box
 * @param state  { flipped, suggested }   suggested: the grade the typing check proposes, or 0
 * @returns null (ignore) or { do: 'flip' | 'grade' | 'undo' | 'mode' | 'tree', rating? }
 */
export function reviewKeyAction({ key, repeat = false, typing = false }, { flipped, suggested = 0 }) {
  // A held key must never act twice: holding space would flip the card and then grade it unseen.
  if (repeat || typing) return null;
  const confirm = key === ' ' || key === 'Enter';
  if (confirm && !flipped) return { do: 'flip' };
  if (flipped && ['1', '2', '3', '4'].includes(key)) return { do: 'grade', rating: Number(key) };
  if (confirm && flipped) return { do: 'grade', rating: suggested || 3 };
  if (key === 'u') return { do: 'undo' };
  if (key === 't') return { do: 'mode' };
  if (key === 'b' && flipped) return { do: 'tree' };
  return null;
}

/** The grade to highlight after a typed answer was checked: right -> Good, tones wrong -> Hard, wrong -> Again. */
export function suggestedGrade(verdict) {
  return { ok: 3, near: 2, no: 1 }[verdict] || 0;
}

/**
 * The sentence on the "done" screen explaining why new cards are not being shown:
 * the daily limit is used up, or their other direction was studied today. '' when neither applies.
 * @param counts  the object returned by counts() in lib/scheduler.js
 */
export function waitingNote(counts) {
  if (!counts.newTotal) return '';
  const cards = (n) => `${n} new card${n === 1 ? '' : 's'}`;
  if (counts.limitReached) {
    return `${cards(counts.newTotal)} waiting; today's limit of new cards is reached (change it in Settings).`;
  }
  if (counts.newHeld) {
    return `${cards(counts.newHeld)} held until tomorrow: you studied the other direction of the same phrase today, `
      + 'and seeing both on one day would give the answer away.';
  }
  return '';
}

/**
 * "Latest wins" guard for work that takes time. Call begin() when a job starts; it returns a function
 * that says whether that job is still the newest one. A slow older job checks it before showing
 * its result, so it cannot overwrite a newer one.
 *   const begin = latestOnly();
 *   const stillLatest = begin();  await slowThing();  if (!stillLatest()) return;
 */
export function latestOnly() {
  let newest = 0;
  return () => {
    const mine = ++newest;
    return () => mine === newest;
  };
}
