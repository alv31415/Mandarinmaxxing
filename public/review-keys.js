// Decides what a key press means on the Review page. It is a "pure" function: it only looks at
// its inputs and returns a description of what to do, without touching the page. That makes it
// testable from Node (see test/core.test.js), which the rest of the browser code is not.

/**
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
