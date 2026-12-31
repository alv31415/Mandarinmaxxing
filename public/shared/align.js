// Lining two lists up, to say what is missing from one and what is extra in it. Used to show where
// a typed answer went wrong (compareTyped in pinyin.js). Nothing here touches the page.

/**
 * The cheapest way to turn list `a` into list `b`, as steps [i, j]:
 *   [2, 3]     item 2 of `a` stands where item 3 of `b` belongs (the same item, or one in place of another)
 *   [2, null]  item 2 of `a` is one too many
 *   [null, 3]  item 3 of `b` is missing from `a`
 * `swap(x, y)` is the price of x standing where y belongs (0 when they are the same);
 * `skip` is the price of one item too many, or of one missing.
 *
 * How it works: price[i][j] is the lowest price for what is left from item i of `a` and item j of
 * `b` onwards. At the very end nothing is left, and the price is 0. Every other box needs only its
 * three neighbours (pair the two items, drop one from `a`, or miss one of `b`), so the table is
 * filled backwards from the end. The steps are then read off from the start, each time taking a
 * move that keeps to the lowest price. When pairing and dropping cost the same, pairing wins, so
 * two items in each other's place read as "two wrong" and not as "one extra, one missing".
 * The work is (length of a) × (length of b) boxes.
 */
export function align(a, b, swap, skip) {
  const price = Array.from({ length: a.length + 1 }, () => new Array(b.length + 1).fill(0));
  for (let i = a.length; i >= 0; i--) {
    for (let j = b.length; j >= 0; j--) {
      if (i === a.length) price[i][j] = (b.length - j) * skip;        // only `b` is left: all of it is missing
      else if (j === b.length) price[i][j] = (a.length - i) * skip;   // only `a` is left: all of it is extra
      else price[i][j] = Math.min(swap(a[i], b[j]) + price[i + 1][j + 1], skip + price[i + 1][j], skip + price[i][j + 1]);
    }
  }
  const steps = [];
  let i = 0, j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && price[i][j] === swap(a[i], b[j]) + price[i + 1][j + 1]) steps.push([i++, j++]);
    else if (i < a.length && price[i][j] === skip + price[i + 1][j]) steps.push([i++, null]);
    else steps.push([null, j++]);
  }
  return steps;
}
