// Remembers the translations of a text while you go on editing it (the Texts page).
//
// A preview belongs to the text it was made from, so it goes when the text changes. The translations in
// it must not go with it: one more comma in the last line would cost you every line you had translated.
// So they are remembered by line, and the next preview gives each line its own back.
//
// A line is known by its key, the one that decides whether two cards are the same card (cardKey), so
// changing its punctuation or capitals keeps its translation. Other words make it another line.

export function keptTranslations() {
  const kept = new Map(); // key of a line -> its translations, one for each time the line occurs in the text
  return {
    /**
     * Takes note of the lines on screen: [{ key, text, mine }].
     *   text  the translation in the box, '' if there is none worth keeping
     *   mine  true if you wrote it, false if the AI did
     * Anything else a line carries is kept with its translation and given back with it.
     */
    remember(lines) {
      for (const key of new Set(lines.map((l) => l.key))) {
        kept.set(key, lines.filter((l) => l.key === key).map(({ key: _, ...line }) => (line.text ? line : null)));
      }
    },
    /**
     * What is remembered for the lines of a text, given their keys in order: { text, mine, … } or null for each.
     * A line that occurs more often than it did before (a refrain) gets the translation it had last.
     */
    forLines(keys) {
      const seen = new Map();
      return keys.map((key) => {
        const all = kept.get(key) ?? [], n = seen.get(key) ?? 0;
        seen.set(key, n + 1);
        return (n < all.length ? all[n] : all.at(-1)) ?? null;
      });
    },
  };
}
