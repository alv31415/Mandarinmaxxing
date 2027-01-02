// The decisions of the Review page, kept apart from the code that draws it. These are "pure"
// functions: they only look at their inputs and return an answer, without touching the page.
// That is what lets test/page.test.js run them in Node, where there is no browser.

/**
 * What a key press means on the Review page.
 * @param press  { key, repeat, typing }  repeat: the key is being held down (the browser re-sends it);
 *                                        typing: the press happened inside a text box
 * @param state  { flipped, suggested, listen }   suggested: the grade the typing check proposes, or 0;
 *                                        listen: this is a listening card
 * @returns null (ignore) or { do: 'flip' | 'grade' | 'undo' | 'mode' | 'tree' | 'speak', rating? }
 */
export function reviewKeyAction({ key, repeat = false, typing = false }, { flipped, suggested = 0, listen = false }) {
  // A held key must never act twice: holding space would flip the card and then grade it unseen.
  if (repeat || typing) return null;
  const confirm = key === ' ' || key === 'Enter';
  if (confirm && !flipped) return { do: 'flip' };
  if (flipped && ['1', '2', '3', '4'].includes(key)) return { do: 'grade', rating: Number(key) };
  if (confirm && flipped) return { do: 'grade', rating: suggested || 3 };
  if (key === 'u') return { do: 'undo' };
  if (key === 't') return listen ? null : { do: 'mode' }; // a listening card is always typed
  if (key === 'b' && flipped) return { do: 'tree' };
  if (key === 'p' && (flipped || listen)) return { do: 'speak' }; // p for play; before flipping it would give the answer away, unless the sound is the question
  return null;
}

/**
 * What the Check page does when the server refuses a verdict on a word: 'next', 'leave' or 'say'.
 *   next   there is nothing left to decide about this word, so go on to the next one: it became a card meanwhile
 *          (409), or an update of the list took it off (404 for the word)
 *   leave  the list itself is gone (404 for the list): say so and go back to Discover
 *   say    anything else: say what went wrong and stay on the word
 * `listGone` is the server's sentence for a list that no longer exists, gone('word list') in messages.js.
 */
export function judgeFailure(e, listGone) {
  if (e.status === 404 && e.message === listGone) return 'leave';
  return e.status === 409 || e.status === 404 ? 'next' : 'say';
}

/** The grade to highlight after a typed answer was checked: right -> Good, tones wrong, or other characters with the same sound -> Hard, wrong -> Again. */
export function suggestedGrade(verdict) {
  return { ok: 3, near: 2, sound: 2, no: 1 }[verdict] || 0;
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
    return `You’ve reached today’s limit, with ${cards(counts.newTotal)} still waiting. You can change the limit in Settings.`;
  }
  // held: the other side of a card studied today, or a word much like one first met today
  if (counts.newHeld) {
    return counts.newHeld === 1 ? '1 new card is coming tomorrow, since it’s too similar to one you’ve seen today.'
      : `${cards(counts.newHeld)} are coming tomorrow, since they’re too similar to ones you’ve seen today.`;
  }
  return '';
}

/**
 * What the Review page does when the deck was changed from the side panel (a card added, edited
 * or deleted) while it is open. The page first asks the server for fresh data, which takes a
 * moment, so by the time it decides, things may have moved on.
 * @param shown      the card that was on screen when the change happened (null: nothing was due)
 * @param current    the card on screen now
 * @param busy       an answer is being saved right now
 * @param noteFound  the server still has the shown card
 * @returns 'reload'  fetch the next card: nothing was due before (the new card may be showable),
 *                    or the card on screen is the one that was deleted
 *          'ignore'  you answered or changed card while the fresh data was loading; that already
 *                    loaded newer data, and this older answer must not overwrite it
 *          'update'  keep the card on screen as it is (flipped, breakdown open) and refresh its
 *                    text and the numbers around it
 */
export function deckChangeAction({ shown, current, busy = false, noteFound = true }) {
  if (!shown) return 'reload';
  if (current !== shown || busy) return 'ignore';
  return noteFound ? 'update' : 'reload';
}

/**
 * Coming back to the Review page: is the card the server offers the one you were in the middle of,
 * unchanged? Only then is the page put back as you left it (flipped, what you typed, the breakdown).
 * @param kept  what the page remembered when you left: { cardId, reps, face } or null
 * @param card  the card offered now, or null
 * `reps` differs once the card has been answered (in another tab, say); `face` is the card's text,
 * which differs if it was edited meanwhile. Either way what was remembered no longer fits.
 */
export function sameCardAsLeft(kept, card) {
  return Boolean(kept && card && kept.cardId === card.id && kept.reps === card.reps && kept.face === faceOf(card));
}

/** The text of a card as one string, to notice an edit. */
export const faceOf = (card) => JSON.stringify([card.direction, card.hanzi, card.pinyin, card.english]);

/**
 * After the server answered about the queue: must the remembered tag be written down again?
 * @param asked     the tag this page asked for: { id, name } (id 0: all cards)
 * @param answered  the tag the server says is in force: { id, name } (id 0: none, the asked one is gone)
 * @returns true only when the answer differs from the question: the tag is gone (deleted, or its
 *          number now belongs to a tag with another name), or its name was not known or has changed.
 * Writing it down after every answer would let two open tabs overwrite each other: an answer in
 * the tab on "colours" would replace the choice made a moment ago in the tab on "food". The choice
 * itself is written when it is made (chooseScope in views/review.js, reviewTag in ui/common.js).
 */
export function scopeChanged(asked, answered) {
  return Boolean(asked.id) && (answered.id !== asked.id || answered.name !== asked.name);
}
