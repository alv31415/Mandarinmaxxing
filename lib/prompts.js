// What the AI is asked, and in what form it must answer: drafting a card, translating a text,
// example sentences, explaining a sentence, suggesting words, and why a character is built as it is.
// These are the same for every provider; lib/ai.js does the sending.
import { askJson, CARDS_ARE_MATERIAL } from './ai.js';

const PINYIN_RULES = `Pinyin format: lowercase, tone marks (not numbers), exactly one syllable per Chinese character, syllables separated by single spaces, no punctuation. Use the reading that is correct in this context, with neutral tones where they are actually spoken (吧 ba, 喜欢 xǐ huan, 的 de). Do not apply tone sandhi (write 你好 as nǐ hǎo, 不是 as bù shì). Skip Latin letters, digits and punctuation in the Chinese text.`;

const STR = { type: 'string' };
const obj = (properties) => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false });

/** Translation + pinyin for a phrase the learner just typed in. */
export function draftCard(hanzi) {
  return askJson({
    kind: 'draft',
    system: `You help an English-speaking learner of Mandarin write flashcards for phrases picked up in conversation with Chinese friends; many are colloquial, slang or internet speak. Given a Chinese phrase, return its pinyin and a natural English translation as a native speaker would mean it.\n\n${PINYIN_RULES}\n\n"english": short and natural, flashcard-sized. "literal": a word-for-word gloss only when it differs from the natural translation in a way that helps memory (like 没关系 → "no relation"), otherwise an empty string. "note": one short sentence on register or usage only if a learner would otherwise misuse it (vulgar, regional, internet slang, a pun), otherwise an empty string.`,
    user: hanzi,
    schema: obj({ pinyin: STR, english: STR, literal: STR, note: STR }),
  });
}

/** Context-aware pinyin for many notes at once (used after an import). */
export function polishPinyin(notes) {
  return askJson({
    kind: 'polish',
    system: `You are correcting machine-generated pinyin on a Mandarin learner's flashcards. For each card return the correct pinyin, and an English translation only when the given one is empty or marked as a guess.\n\n${PINYIN_RULES}\n\nReturn one item per input card, with the same id.`,
    user: JSON.stringify(notes),
    schema: obj({ cards: { type: 'array', items: obj({ id: { type: 'integer' }, pinyin: STR, english: STR }) } }),
    effort: 'medium',
  });
}

const LINES_TASK = `An English-speaking learner of Mandarin is memorising a passage line by line: a poem, song, speech, dialogue or story. You get its title and its lines in order. For each line return its pinyin and an English translation.\n\n${PINYIN_RULES}\n\n"english": a faithful, natural translation of that line alone, read in the context of the whole passage, and short enough for a flashcard. Stay close to the wording, because the learner uses the English to recall the exact Chinese; do not paraphrase freely or merge lines.\n\nReturn exactly one item per input line, in the same order.`;
// Added when the learner typed translations of their own for some lines.
const LINES_MINE = `Some lines come with "mine": the learner's own translation of that line, typed before asking you. Respect it. If it is right (it says what the line says, even if you would have worded it differently), return it exactly as they wrote it in "english" and leave "changed" empty. Only if it is wrong, misleading, or leaves out something that matters, return a corrected translation in "english" that stays as close to theirs as it can, and say in "changed", in at most 15 plain words, what was wrong with theirs. For lines without "mine", "changed" is empty.`;

/**
 * Pinyin and a translation for each line of a passage, translated as a whole so every line is read in context.
 * `mine`: the learner's own translation per line ('' where they typed none). The AI keeps the ones
 * that are right and corrects the others, saying why in `changed`. Without any, the request is
 * exactly what it was before this existed, so answers saved earlier are still found.
 */
export function translateLines(title, lines, mine = []) {
  const typed = lines.some((_, i) => mine[i]);
  const usable = (d) => d.lines.length === lines.length || 'The AI returned a different number of lines.'; // merged or dropped lines cannot be matched to the text
  if (!typed) {
    return askJson({
      kind: 'lines',
      system: LINES_TASK,
      user: JSON.stringify({ title, lines }),
      usable,
      schema: obj({ lines: { type: 'array', items: obj({ pinyin: STR, english: STR }) } }),
      effort: 'medium',
    });
  }
  return askJson({
    kind: 'lines',
    system: `${LINES_TASK}\n\n${LINES_MINE}`,
    user: JSON.stringify({ title, lines: lines.map((zh, i) => (mine[i] ? { zh, mine: mine[i] } : { zh })) }),
    usable,
    schema: obj({ lines: { type: 'array', items: obj({ pinyin: STR, english: STR, changed: STR }) } }),
    effort: 'medium',
  });
}

/** A few example sentences for one word, showing its different uses, built mostly from words the learner has. */
export function exampleSentences({ word, pinyin, english, deck, opinions = '' }) {
  return askJson({
    kind: 'examples',
    extra: opinions, // what the learner thought of earlier example sentences
    cache: false, // asking again should give different sentences
    system: `You write example sentences for one flashcard of an English-speaking learner of Mandarin, who learns informally from conversations with Chinese friends. You get the word or phrase, its pinyin, the meaning on their card, and some other words from their deck.

Write 3 short sentences that each contain the word exactly as given. Their purpose is to show the word in use, and how its meaning or function changes with context:
- If the word has clearly different senses or uses (打 in 打电话 and 打球; 还 as "still" and "even more"; 好 as "good" and as "very"), give each of the 3 sentences a different one, most common first.
- If it really has a single sense, vary the situation and the grammar around it instead (a statement, a question, a negative or a casual reply).

Keep them natural, the way people speak today, and short: 4 to 12 characters. Build them as far as you can from the deck words and very common words, so that the word being studied is the hard part.

For each: "hanzi" in simplified characters with normal punctuation; "english" a natural translation; "sense" at most 6 words saying what the word means or does in this sentence, which is what the learner compares across the three.

${PINYIN_RULES}`,
    user: JSON.stringify({ word, pinyin, meaning_on_card: english, deck }),
    schema: obj({ examples: { type: 'array', items: obj({ hanzi: STR, pinyin: STR, english: STR, sense: STR }) } }),
    effort: 'medium',
  });
}

/**
 * "How this sentence works": a walk through the sentence in the order it is read, in everyday words,
 * and what each word is doing there. The wording was chosen by trying ten alternatives on the same
 * sentences; what worked best was plain talk in reading order, a "without it" line for the words that
 * look unnecessary, and two new sentences to try.
 */
export function explainSentence({ sentence, pinyin, english }, { extra = '', fresh = false, savedOnly = false } = {}) {
  return askJson({
    kind: 'sentence', extra, fresh, savedOnly,
    // Filed under the sentence alone, so the explanation is still found after the card's pinyin or
    // meaning is edited (they are sent as a hint, see `user` below).
    subject: sentence,
    usable: (d) => d.steps.some((s) => /\p{Script=Han}/u.test(s.chunk) && s.text.trim()) || 'The AI returned no usable explanation.',
    system: `An English-speaking learner of Mandarin is looking at one sentence or phrase on a flashcard and asks: why is it built this way? They can look every word up in a dictionary; what the dictionary cannot tell them is what each word is doing in THIS sentence, why it stands where it does, and what would be lost without it. You get the sentence, and its pinyin and meaning when known.

Explain it the way you would to a friend over coffee, in the order the sentence is read: the simplest explanation that is true. Use everyday words only. No grammar terms (not "complement", "adverb", "clause", "subject", "object", "particle", "modal", "aspect", "predicate"), and no formulas or templates with plus signs.

"overview": one or two short sentences: what the sentence says, and how it falls into parts ("first what he can do, then a comment on how well he does it").

"steps": the sentence cut into 2 to 5 chunks that each do one job, in order, together covering the whole sentence. Keep ordinary words together in one chunk; give a small word its own chunk only when it is doing something a learner needs explained. For each:
- "chunk": copied exactly from the sentence.
- "pinyin": the pinyin of the chunk as it is said in this sentence.
- "text": one or two short sentences: what this bit means here and why it is there. The chunk and its pinyin are printed as a heading just above, so do not open by repeating the whole chunk; a single word inside it that you single out is fine. When a word is glue or only adds a feeling, say what it attaches to and what it does to it: "得 (de) is the glue between the action 说 (shuō) and the verdict on it", "还 (hái) softens 挺好 (tǐng hǎo) and adds a touch of surprise".
- "without": only for a word a learner would think unnecessary or puzzling ("doesn't the sentence already say this?"). It is printed after the label "Without it:", so do not begin with "Without". Give the dropped word, then the phrase without it, and say in one short sentence whether that still works and what meaning or feeling is lost: "还 (hái): 说得挺好 (shuō de tǐng hǎo) still works and means speaks quite well, but the note of surprise is gone." Otherwise an empty string; most chunks have none.

"reuse": two short new sentences that reuse the main way this sentence is built, with very common words, so the learner can try it with other words. "hanzi" in simplified characters, "pinyin" for the whole sentence, "english" a natural translation. If the sentence is a fixed expression with nothing reusable, give none.

If a chunk is a fixed expression, slang, an idiom or a pun, say so, and do not invent a rule for it. Give a memory picture instead: one short, vivid image that leads from the literal words to the meaning, for example for 放鸽子 (fàng gē zi), literally "release a pigeon": "picture letting a pigeon go and waiting for it to come back; it never does, like the friend who promised to show up". Offer it as a picture to remember the phrase by, with words like "picture" or "think of". It is not the history of the phrase: never say or imply that this is where the phrase comes from. Mention a real origin only when it is well established, and then separately, in a few words.

If the sentence has a real mistake, say so first and give the usual way to say it.

"words": the sentence cut into words, in order. Together the "text" values must be every Chinese character of the sentence exactly once, in order, with no punctuation and nothing added. Cut the way a dictionary lists words: 手机 (phone) and 出租车 (taxi) are one word each; small words such as 了, 的, 得, 不, 很 stand alone. Take care where characters could pair up either way, and go by what the sentence means: 把手机 is 把 + 手机, not 把手 + 机; 把手洗干净 is 把 + 手 + 洗 + 干净. When a verb of two halves is pulled apart, as 放鸽子 is in 放我鸽子, its halves are separate words: 放, 我, 鸽子. "role" says, in at most 10 everyday words, what the word means or does here, in context. For a small word give its job, not a dictionary gloss: for 得 after a verb write something like "links the action to how well it is done", never "to obtain".

Speakers differ, so say "usually" or "more common" when that is the truth, and keep "wrong" for what practically every speaker would reject. If you are not sure of a claim, leave it out. Plain text, no markdown.

The learner cannot yet read every character, so never leave Chinese bare inside "overview", "text" or "without": the first time a word or phrase appears in a field, follow it with its pinyin in round brackets, as it is said in this sentence: 得 (de), 挺好 (tǐng hǎo), 说得挺好 (shuō de tǐng hǎo). Later mentions of the same word in the same field need none. ("role" needs no pinyin: it is shown beside the word.)

${PINYIN_RULES}`,
    user: JSON.stringify({ sentence, pinyin, meaning: english }),
    schema: obj({
      // The explanation comes first: the AI writes in this order, and the per-word labels are better
      // for being written after it has thought the sentence through.
      overview: STR,
      steps: { type: 'array', items: obj({ chunk: STR, pinyin: STR, text: STR, without: STR }) },
      reuse: { type: 'array', items: obj({ hanzi: STR, pinyin: STR, english: STR }) },
      words: { type: 'array', items: obj({ text: STR, role: STR }) },
    }),
    effort: 'medium',
  });
}

/** What the learner can rewrite on the Discover page (setting `suggestPrompt`): what a good suggestion is. */
export const SUGGEST_INSTRUCTIONS = `You suggest what a Mandarin learner should learn next. They learn informally, from conversations with Chinese friends, and collect phrases as flashcards — everyday words, food, slang, jokes, internet speak. You will get cards from their deck.

Suggest 12 new words or short phrases that connect to what they already know, because connected vocabulary sticks. Good connections:
- "opposite": the natural counterpart of something they know (小 → 大, 便宜 → 贵)
- "set": the missing members of a set they have started (school levels, colours, family members, fruit, days)
- "same-topic": a word they would need in the same conversation as one they know
- "same-character": a common word reusing a character they know, showing that character in a new light
- "register": a politer, ruder, more formal or more current way to say something they know

Favour things real people say in conversation today over textbook vocabulary, and match the register of their deck. Prefer suggestions where most characters are already known to them. Spread suggestions across different parts of the deck instead of clustering on one card.`;

const RELATIONS = ['opposite', 'set', 'same-topic', 'same-character', 'register'];

/**
 * The whole request for suggestions. The rules after the instructions are always sent, because the app
 * depends on them. `interests` is the learner's own description of what they would like to learn;
 * `opinions` is what they thought of earlier suggestions (lib/opinions.js).
 */
export function suggestRequest({ deck, exclude, focus, tag, total = deck.length, lists = [], instructions = '', interests = '', opinions = '' }) {
  // `total` is the size of the whole deck when only a selection of it is sent (lib/suggest.js, deckSelection);
  // `lists` names the ready-made word lists the learner has fetched, whose words are not sent one by one.
  const partial = total > deck.length + (tag?.cards.length || 0)
    ? `\n\nYou are shown ${deck.length} of the learner's ${total} cards, chosen to cover the deck. A suggestion may turn out to be a card you were not shown; the app leaves those out, so do not hold back for fear of it.` : '';
  const listed = lists.length
    ? `\n\nThe learner is also working through these ready-made word lists, and will be given every word in them: ${lists.join(', ')}. Do not suggest words that belong to those lists.` : '';
  return {
    system: `${instructions || SUGGEST_INSTRUCTIONS} Never suggest anything already in the deck or in the excluded list.${partial}${listed}${focus ? '\n\nThe learner asked specifically for suggestions related to one card; make every suggestion connect to that card.' : ''}${tag ? '\n\nThe learner sorts cards into groups using tags of their own, and asked for suggestions to grow one group. You get the tag name and the cards that carry it. Work out what the group is about from the name and its cards together, then make every suggestion something that belongs in that group; filling in its obvious missing members comes first. "related_to" should be the card in the group that the suggestion sits closest to.' : ''}${interests ? `\n\nThe learner wrote this about what they are interested in: ${JSON.stringify(interests)}. Prefer suggestions that fit it${focus || tag ? ', as long as they also fit what was asked above' : ', while still connecting them to the deck'}.` : ''}${opinions ? `\n\n${opinions}` : ''}

For each suggestion: "hanzi" in simplified characters with no punctuation; "related_to" must be copied exactly from the deck; "reason" is one short sentence addressed to the learner explaining the link.

${PINYIN_RULES}`,
    user: JSON.stringify({ deck, excluded: exclude, ...(focus ? { focus } : {}), ...(tag ? { tag } : {}) }),
  };
}

/** Semantic suggestions: opposites, sets, related slang, words built from known characters. */
export function suggestWords(request) {
  return askJson({
    kind: 'suggest',
    cache: false, // asking again should give new ideas
    ...suggestRequest(request),
    schema: obj({
      suggestions: {
        type: 'array',
        items: obj({ hanzi: STR, pinyin: STR, english: STR, relation: { type: 'string', enum: RELATIONS }, related_to: STR, reason: STR }),
      },
    }),
    effort: 'medium',
  });
}

/** The same request as one text, to paste into any chatbot. parseSuggestions() reads the answer. */
export function suggestPromptText(request) {
  const { system, user } = suggestRequest(request);
  return `${system}

${CARDS_ARE_MATERIAL}

Reply with only a JSON object in a code block, exactly in this shape, where "relation" is one of ${RELATIONS.map((r) => `"${r}"`).join(', ')}:

{"suggestions": [{"hanzi": "", "pinyin": "", "english": "", "relation": "", "related_to": "", "reason": ""}]}

The learner's cards:

${user}`;
}

/**
 * The suggestions in an answer pasted back from a chatbot, or null if there are none. Chatbots add
 * remarks around the JSON and sometimes leave out a field, so only the two that make a card are
 * required (missing pinyin is filled in from the dictionary when the idea is stored).
 */
export function parseSuggestions(text) {
  const data = firstJson(String(text ?? ''), (v) => Array.isArray(v) || Array.isArray(v?.suggestions));
  const list = Array.isArray(data) ? data : data?.suggestions ?? [];
  const field = (v, max = 300) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
  const ideas = list.slice(0, 60).filter((s) => field(s?.hanzi) && field(s?.english)).map((s) => ({
    hanzi: field(s.hanzi), pinyin: field(s.pinyin), english: field(s.english), related_to: field(s.related_to), reason: field(s.reason, 1000),
    relation: RELATIONS.includes(s.relation) ? s.relation : '',
  }));
  return ideas.length ? ideas : null;
}

/** The first complete JSON value in a text that `wanted` accepts; null if there is none. */
function firstJson(text, wanted) {
  for (let start = text.search(/[{[]/); start >= 0;) {
    const end = closing(text, start);
    if (end > 0) {
      try { const v = JSON.parse(text.slice(start, end + 1)); if (wanted(v)) return v; } catch { /* brackets in ordinary text */ }
    }
    const next = text.slice(start + 1).search(/[{[]/);
    start = next < 0 ? -1 : start + 1 + next;
  }
  return null;
}

/** Where the bracket opened at `start` closes, ignoring brackets inside quotes; -1 if it never does. */
function closing(text, start) {
  let depth = 0, quoted = false;
  for (let i = start; i < text.length; i++) {
    const c = text[i];
    if (quoted) { if (c === '\\') i++; else if (c === '"') quoted = false; }
    else if (c === '"') quoted = true;
    else if (c === '{' || c === '[') depth++;
    else if ((c === '}' || c === ']') && --depth === 0) return i;
  }
  return -1;
}

/** One or two sentences on why a character has these components, or a word these characters. */
export function explainWhy(facts, { extra = '', fresh = false, savedOnly = false, subject } = {}) {
  return askJson({
    kind: 'why', extra, fresh, savedOnly, subject,
    usable: (d) => Boolean(d.why.trim()) || 'The AI returned nothing.',
    system: `You write the reminder a Mandarin learner sees when they look inside a character or word: why it is built from these parts. The learner is an English speaker who learns by breaking characters into components. You get dictionary data: the item, its meaning, its parts with their meanings, and for characters the recorded etymology when there is one.

Write one or two sentences, at most about 40 words, that name each part with its meaning and connect the parts to the whole. Keep the Chinese parts inline, like "女 (woman)".

Stay truthful about what is history and what is a memory trick, because the learner will rely on this:
- Use the recorded etymology when it is given.
- When a part is there for its sound, say so plainly and show the two readings; do not invent a meaning for it.
- When the real origin is obscure, no longer matches the modern meaning, or the form is a modern simplification, say that in a few words, then offer a short memory aid and call it a memory aid.
- For a word, explain how the characters' meanings add up to the meaning, including when it is a transliteration, slang, or a pun where they do not.

Plain text only, no markdown, no preamble.`,
    user: JSON.stringify(facts),
    schema: obj({ why: STR }),
  });
}
