// The text of a file, whatever way its characters were stored. The page uses it for a file you
// choose, and the server for a word list it downloads from a link.
// It takes bytes and gives text and touches nothing else.

/**
 * Text is stored as numbers, and there are several schemes ("encodings") for which numbers mean
 * which character. Read with the wrong one, 苹果 turns into gibberish.
 *   UTF-8     nearly everything today. Bytes in another scheme are almost never valid UTF-8, so
 *             reading strictly (fatal: true) and failing is a good test.
 *   UTF-16    a spreadsheet's "Unicode text". It announces itself with two marker bytes at the start.
 *   GB18030   a plain "CSV" saved by a Chinese-language Windows. It accepts nearly any bytes, so
 *             it comes last: what is not UTF-8 is read this way.
 */
export function textOf(bytes) {
  const read = (scheme, options) => new TextDecoder(scheme, options).decode(bytes);
  if (bytes[0] === 0xFF && bytes[1] === 0xFE) return read('utf-16le');
  if (bytes[0] === 0xFE && bytes[1] === 0xFF) return read('utf-16be');
  try { return read('utf-8', { fatal: true }); } catch { return read('gb18030'); }
}
