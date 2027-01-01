// Texts: a passage split into lines, each line a card, plus "what comes next" cards.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './helpers.js'; // first: it points the app at a throwaway data folder
import { oneSentencePerLine, linesOf } from '../public/shared/text-split.js';
import { createNote, getNote, deleteNote } from '../lib/notes.js';
import { previewText, createText, getText, listTexts, deleteText, cueFor } from '../lib/texts.js';
import { nextCard, answer } from '../lib/scheduler.js';
import { listTags } from '../lib/tags.js';
import { openDb, setSettings, getSettings } from '../lib/db.js';

test('a text is cut at sentence ends, keeping line breaks and closing quotes', () => {
  assert.equal(oneSentencePerLine('你好。你吃了吗？我吃了！'), '你好。\n你吃了吗？\n我吃了！');
  assert.equal(oneSentencePerLine('他说：“走吧！”然后走了。'), '他说：“走吧！”\n然后走了。');
  assert.equal(oneSentencePerLine('床前明月光\n疑是地上霜'), '床前明月光\n疑是地上霜'); // a poem stays as pasted
  assert.deepEqual(linesOf('  床前明月光 \n\n-- 李白 --\nhello\n疑是地上霜'), ['床前明月光', '-- 李白 --', '疑是地上霜']);
});

test('saving a text makes a card per line in order, tags them, and links them with "next" cards', async () => {
  setSettings({ listening: true }); // written for a word with three cards: listening cards are on here (they start off)
  const db = openDb();
  const own = createNote({ hanzi: '举头望明月', pinyin: 'jǔ tóu wàng míng yuè', english: 'my own wording' });
  const poem = '床前明月光，\n疑是地上霜。\n举头望明月，\n低头思故乡。';

  // the preview fills in pinyin, keeps the wording of a card you already have, and saves nothing
  const before = db.prepare('SELECT COUNT(*) n FROM notes').get().n;
  const offline = await previewText({ title: '静夜思', text: poem });
  assert.equal(offline.lines.length, 4);
  assert.equal(offline.lines[0].pinyin.split(' ').length, 5);
  assert.deepEqual([offline.lines[2].noteId, offline.lines[2].english, offline.lines[2].guessed], [own, 'my own wording', false]);
  assert.ok(offline.missing.some((w) => w.text === '明月'), 'a dictionary word in the text that is not a card');
  assert.equal(db.prepare('SELECT COUNT(*) n FROM notes').get().n, before);

  // with an AI: its lines are used, but pinyin that does not fit falls back to the dictionary's
  const claude = { ok: true, data: { lines: [{ pinyin: 'CHUÁNG qián míng yuè guāng', english: 'Moonlight before my bed' }, { pinyin: 'wrong', english: 'frost?' }, { pinyin: 'x', english: 'ignored' }, { pinyin: '', english: '' }] } };
  const viaClaude = await previewText({ title: '静夜思', text: poem, ai: true }, { ask: async () => claude });
  assert.deepEqual([viaClaude.lines[0].pinyin, viaClaude.lines[0].english], ['chuáng qián míng yuè guāng', 'Moonlight before my bed']);
  assert.equal(viaClaude.lines[1].pinyin, offline.lines[1].pinyin);
  assert.equal(viaClaude.lines[2].english, 'my own wording');
  assert.equal(viaClaude.lines[3].guessed, true);
  const refused = await previewText({ text: poem, ai: true }, { ask: async () => ({ ok: false, reason: 'No API credits left this month.' }) });
  assert.deepEqual([refused.aiError, refused.lines.length], ['No API credits left this month.', 4]);

  // translations you typed are kept by a second preview, and by a preview whose AI request fails
  const typed = ['  The moon  shines by my bed ', 'It is frost', 'ignored: this line is a card of yours', ''];
  const again = await previewText({ title: '静夜思', text: poem, typed });
  assert.deepEqual(again.lines.map((l) => l.english), ['The moon shines by my bed', 'It is frost', 'my own wording', offline.lines[3].english]);
  assert.deepEqual(again.lines.map((l) => [l.yours, l.guessed, l.verdict]), [['The moon shines by my bed', false, undefined], ['It is frost', false, undefined], [undefined, false, undefined], [undefined, true, undefined]]);
  const failed = await previewText({ text: poem, ai: true, typed }, { ask: async () => ({ ok: false, reason: 'offline' }) });
  assert.deepEqual([failed.aiError, failed.lines[0].english, failed.lines[1].english], ['offline', 'The moon shines by my bed', 'It is frost']);
  // the AI is shown them (not the one of a line that is already a card): it keeps the first and corrects the second, saying why
  let shown;
  const judged = await previewText({ title: '静夜思', text: poem, ai: true, typed }, { ask: async (title, lines, mine) => {
    shown = mine;
    return { ok: true, data: { lines: [
      { pinyin: '', english: 'The moon shines by my bed', changed: '' },
      { pinyin: '', english: 'I take it for frost on the ground', changed: ' 疑 means to suspect,  not to be ' },
      { pinyin: '', english: 'x', changed: '' }, { pinyin: '', english: 'I bow my head and think of home', changed: '' }] } };
  } });
  assert.deepEqual(shown, ['The moon shines by my bed', 'It is frost', '', '']);
  assert.deepEqual(judged.lines.map((l) => [l.english, l.verdict, l.why, l.yours]), [
    ['The moon shines by my bed', 'kept', undefined, 'The moon shines by my bed'],
    ['I take it for frost on the ground', 'changed', '疑 means to suspect, not to be', 'It is frost'],
    ['my own wording', undefined, undefined, undefined],
    ['I bow my head and think of home', undefined, undefined, undefined]]);

  const { id, created } = createText({ title: '静夜思', lines: viaClaude.lines });
  assert.equal(created, 3); // the third line was already a card
  const text = getText(id);
  // the reused card keeps its own text, so its line shows without the comma
  assert.deepEqual(text.lines.map((l) => l.hanzi), ['床前明月光，', '疑是地上霜。', '举头望明月', '低头思故乡。']);
  assert.equal(text.lines[2].note_id, own);
  assert.ok(text.tagId && listTags().find((t) => t.id === text.tagId).count === 4);
  for (const line of text.lines) {
    assert.deepEqual(getNote(line.note_id).cards.map((c) => c.direction), ['zh2en', 'en2zh', 'listen', 'next']);
  }
  assert.deepEqual(listTexts().find((t) => t.id === id).lines, 4);

  // the cue of a "next" card: where it sits and the (at most two) lines before it
  assert.deepEqual(cueFor(text.lines[0].note_id), { textId: id, title: '静夜思', line: 1, of: 4, since: null, before: [] });
  const last = cueFor(text.lines[3].note_id);
  assert.deepEqual([last.line, last.before.map((b) => b.hanzi), last.since], [4, ['疑是地上霜。', '举头望明月'], null]); // no line repeats: the two lines before are enough
  assert.equal(cueFor(createNote({ hanzi: '不在文中', english: 'not in a text' })), null);

  // the queue hands out "next" cards with their cue, whatever the direction settings say
  const settings = getSettings();
  setSettings({ newPerDay: 500, directions: 'zh2en', listening: false });
  try {
    const far = Date.now() + 400 * 86400000;
    let card, seen = [];
    while ((card = nextCard(far, db, text.tagId)) && seen.length < 20) {
      seen.push(card.direction);
      if (card.direction === 'next') { assert.equal(card.cue.title, '静夜思'); break; }
      answer(card.id, 4, { now: far });
    }
    assert.equal(card, null, 'today: only the reading card of each line; its "next" card waits for another day');
    // the next day they come in text order; the card you already had is older, so it comes first
    const order = [];
    while ((card = nextCard(far + 86400000, db, text.tagId)) && order.length < 20) {
      assert.equal(card.direction, 'next');
      order.push(card.cue.line);
      answer(card.id, 4, { now: far + 86400000 });
    }
    assert.deepEqual(order, [3, 1, 2, 4]);
  } finally { setSettings(settings); }

  // deleting the text with its cards: lines it created go, your own earlier card stays without its "next" card
  deleteText(id, { cards: true });
  assert.equal(getText(id), null);
  assert.deepEqual(getNote(own).cards.map((c) => c.direction), ['zh2en', 'en2zh', 'listen']);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM notes WHERE source = 'text'").get().n, 0);
  assert.ok(!listTags().some((t) => t.name === '静夜思'));
  deleteNote(own);
});

test('a line shared by two texts survives the deletion of one; bad input is refused', () => {
  setSettings({ listening: true }); // written for a word with three cards: listening cards are on here (they start off)
  const a = createText({ title: 'A', lines: [{ hanzi: '共同的一句' }, { hanzi: '只在甲里' }] });
  const b = createText({ title: 'B', lines: [{ hanzi: '共同的一句。' }] }); // same characters: the same card
  assert.equal(b.created, 0);
  deleteText(a.id, { cards: true });
  const shared = getText(b.id).lines[0];
  assert.equal(shared.hanzi, '共同的一句');
  assert.ok(getNote(shared.note_id).cards.some((c) => c.direction === 'next'));
  deleteText(b.id); // keeping the cards
  assert.deepEqual(getNote(shared.note_id).cards.map((c) => c.direction), ['zh2en', 'en2zh', 'listen']);
  deleteNote(shared.note_id);

  assert.throws(() => createText({ title: '', lines: [{ hanzi: '你好' }] }), /title/);
  assert.throws(() => createText({ title: 'x', lines: [] }), /no lines/);
  assert.throws(() => createText({ title: 'x', lines: [{ hanzi: 'hello' }] }), /Chinese/);
  assert.throws(() => deleteText(999999), /This text no longer exists/);
  assert.equal(openDb().prepare("SELECT COUNT(*) n FROM texts WHERE title = 'x'").get().n, 0); // a refused text leaves nothing behind
});

test('examples: longer cards and text lines containing a word, plus saved sentences from the AI', async () => {
  const { examplesFor, generateExamples } = await import('../lib/examples.js');
  const db = openDb();
  const word = createNote({ hanzi: '月亮', pinyin: 'yuè liang', english: 'moon' });
  const phrase = createNote({ hanzi: '月亮很圆', english: 'the moon is very round' });
  const text = createText({ title: '月', lines: [{ hanzi: '今晚的月亮真美。', english: 'The moon is beautiful tonight.' }] });
  try {
    // found in the deck by themselves, shortest first; a card is never its own example
    assert.deepEqual(examplesFor(word).map((e) => [e.hanzi, e.source, e.title]),
      [['月亮很圆', 'card', null], ['今晚的月亮真美。', 'text', '月']]);
    assert.deepEqual(examplesFor(phrase), []);

    // the AI's sentences: one without the word is dropped, bad pinyin is replaced, the rest are saved
    const reply = { ok: true, data: { examples: [
      { hanzi: '月亮出来了。', pinyin: 'yuè liang chū lái le', english: 'The moon has come out.', sense: 'the moon in the sky' },
      { hanzi: '太阳很大。', pinyin: 'tài yáng hěn dà', english: 'The sun is big.', sense: '' },
      { hanzi: '你看月亮！', pinyin: 'nonsense', english: 'Look at the moon!', sense: 'pointing it out' },
    ] } };
    let asked;
    const first = await generateExamples(word, { ask: async (q) => { asked = q; return reply; } });
    assert.deepEqual([asked.word, asked.deck.includes('月亮'), asked.deck.includes('今晚的月亮真美。')], ['月亮', false, false]); // short cards only
    const saved = first.examples.filter((e) => e.source === 'ai');
    assert.deepEqual(saved.map((e) => e.hanzi), ['月亮出来了。', '你看月亮！']);
    assert.equal(saved[1].pinyin.split(' ').length, 4);
    assert.equal(saved[0].sense, 'the moon in the sky');

    // asking again replaces them; a refusal changes nothing
    await generateExamples(word, { ask: async () => ({ ok: true, data: { examples: [reply.data.examples[2]] } }) });
    const refused = await generateExamples(word, { ask: async () => ({ ok: false, reason: 'No API credits left this month.' }) });
    assert.equal(refused.reason, 'No API credits left this month.');
    // the AI's sentences come first, then the ones found in the deck
    assert.deepEqual(examplesFor(word).map((e) => [e.hanzi, e.source]), [['你看月亮！', 'ai'], ['月亮很圆', 'card'], ['今晚的月亮真美。', 'text']]);
    // one of the AI's sentences that you made a card of is listed once
    const made = createNote({ hanzi: '你看月亮', english: 'look at the moon' });
    assert.deepEqual(examplesFor(word).map((e) => e.hanzi), ['你看月亮！', '月亮很圆', '今晚的月亮真美。']);
    deleteNote(made);
    // the card becomes another word: the sentences written for the old one are hidden, and come back with it
    const { updateNote } = await import('../lib/notes.js');
    const as = (hanzi) => updateNote(word, { hanzi, pinyin: '', english: 'moon', notes: '', tags: [] });
    as('太阳');
    assert.deepEqual(examplesFor(word), []);
    assert.equal(db.prepare('SELECT COUNT(*) n FROM examples WHERE note_id = ?').get(word).n, 1, 'hidden, not deleted');
    as('月亮');
    assert.deepEqual(examplesFor(word).map((e) => e.hanzi), ['你看月亮！', '月亮很圆', '今晚的月亮真美。']);

    // the review queue carries them along, and they go when the card goes
    const settings = getSettings();
    setSettings({ newPerDay: 500 });
    try {
      const far = Date.now() + 800 * 86400000;
      const tag = db.prepare("INSERT INTO tags(name) VALUES('ex-scope')").run().lastInsertRowid;
      db.prepare('INSERT INTO note_tags(note_id, tag_id) VALUES(?, ?)').run(word, tag);
      assert.deepEqual(nextCard(far, db, Number(tag)).examples.map((e) => e.hanzi), ['你看月亮！', '月亮很圆', '今晚的月亮真美。']);
      // a review shows four: with many cards containing the word, the AI's sentence is still among them
      const more = ['月亮真大', '月亮不见了', '我喜欢看月亮', '月亮上有人吗'].map((hanzi) => createNote({ hanzi, english: 'x' }));
      try {
        const shown = nextCard(far, db, Number(tag)).examples;
        assert.deepEqual([shown.length, shown[0].hanzi, shown[0].source], [4, '你看月亮！', 'ai']);
      } finally { more.forEach((n) => deleteNote(n)); }
    } finally { setSettings(settings); }
  } finally {
    deleteText(text.id, { cards: true });
    [word, phrase].forEach((n) => deleteNote(n));
  }
  assert.equal(db.prepare('SELECT COUNT(*) n FROM examples').get().n, 0);
});

test('a text keeps its tag when the tag is renamed, and only loses it when the tag is deleted', async () => {
  const { listTags, renameTag, deleteTag } = await import('../lib/tags.js');
  const db = openDb();
  const { id } = createText({ title: '小诗', lines: [{ hanzi: '春眠不觉晓', english: 'a' }, { hanzi: '处处闻啼鸟', english: 'b' }] }, db);
  try {
    const tagId = getText(id, db).tagId;
    assert.equal(listTags(db).find((t) => t.id === tagId).name, '小诗');
    renameTag(tagId, 'spring poem', db);
    assert.deepEqual([getText(id, db).title, getText(id, db).tagId], ['小诗', tagId]);  // the title stays, "review this text" still works
    deleteTag(tagId, db);
    assert.equal(getText(id, db).tagId, null);
  } finally { deleteText(id, { cards: true }, db); }
  assert.equal(db.prepare("SELECT COUNT(*) n FROM notes WHERE hanzi IN ('春眠不觉晓', '处处闻啼鸟')").get().n, 0);
});

test('after a refrain, the cue names the last line the text has only once, so the place is clear', () => {
  // verse, refrain (two lines), verse, the same refrain, verse
  const lines = ['一去二三里', '啦啦啦', '啦啦', '烟村四五家', '啦啦啦', '啦啦', '亭台六七座'].map((hanzi) => ({ hanzi, english: 'x' }));
  const { id } = createText({ title: '有副歌的歌', lines });
  try {
    const text = getText(id);
    assert.equal(new Set(text.lines.map((l) => l.note_id)).size, 5, 'the refrain is two cards, used twice');
    const cue = (i) => { const c = cueFor(text.lines[i].note_id); return [c.line, c.since ? `${c.since.hanzi} +${c.since.skipped}` : null, c.before.map((b) => b.hanzi)]; };
    // 烟村四五家 and 亭台六七座 both follow the same two lines: each is told apart by the verse before the refrain
    assert.deepEqual(cue(3), [4, '一去二三里 +0', ['啦啦啦', '啦啦']]); // right before the refrain: no line is left out
    assert.deepEqual(cue(6), [7, '烟村四五家 +0', ['啦啦啦', '啦啦']]);
    // a line whose lines before occur nowhere else needs no more: the first refrain line after the first verse
    assert.deepEqual(cue(1), [2, null, ['一去二三里']]);
    assert.deepEqual(cue(0), [1, null, []]);
    // a longer refrain: the lines between the verse and the lines shown are counted
    const long = createText({ title: '长副歌', lines: ['春眠不觉晓', '呀呀呀', '啦啦啦', '啦啦', '处处闻啼鸟', '呀呀呀', '啦啦啦', '啦啦', '夜来风雨声'].map((hanzi) => ({ hanzi, english: 'x' })) });
    try {
      const c = cueFor(getText(long.id).lines[8].note_id);
      assert.deepEqual([c.since, c.before.map((b) => b.hanzi)], [{ hanzi: '处处闻啼鸟', pinyin: c.since.pinyin, skipped: 1 }, ['啦啦啦', '啦啦']]);
    } finally { deleteText(long.id, { cards: true }); }
    // the refrain's own second line comes after 啦啦啦 both times, and is the same card both times: nothing to tell apart
    assert.deepEqual(cue(2).slice(0, 2), [3, null]);
  } finally { deleteText(id, { cards: true }); }
});

test('the AI is asked to build examples from words you know: studied first, and never an unstudied list or text card', async () => {
  const { generateExamples } = await import('../lib/examples.js');
  const db = openDb();
  const t0 = Date.now();
  const make = (hanzi, source, { studied = false, age = 0 } = {}) => {
    const n = createNote({ hanzi, english: 'x', source });
    db.prepare('UPDATE notes SET created_at = ? WHERE id = ?').run(t0 - age * 86400000, n);
    if (studied) db.prepare('UPDATE cards SET state = 2 WHERE note_id = ? AND direction = ?').run(n, 'zh2en');
    return n;
  };
  const ids = [
    make('目标', 'manual'),
    make('老词', 'manual', { studied: true, age: 300 }), make('学过', 'list', { studied: true, age: 200 }),
    make('新词', 'manual', { age: 1 }), make('导入', 'import', { age: 2 }),
    make('表上', 'list', { age: 0 }), make('诗句', 'text', { age: 0 }), make('这是一个长句子', 'manual', { studied: true }),
  ];
  try {
    let asked;
    await generateExamples(ids[0], { ask: async (q) => { asked = q; return { ok: false, reason: 'stop here' }; } });
    assert.deepEqual(asked.deck, ['学过', '老词', '新词', '导入'], 'studied ones first, newest first; then your own unstudied ones; no unstudied list or text card, no long card, not the word itself');
  } finally { ids.forEach((n) => deleteNote(n)); }
});

test('a card that is a sentence is not sent to the AI for examples; what the deck holds of it is still found', async () => {
  const { examplesFor, generateExamples } = await import('../lib/examples.js');
  const { isSentence, WORD_MAX } = await import('../public/shared/limits.js');
  // the rule counts Chinese characters only: six is still a phrase, seven a sentence
  assert.equal(WORD_MAX, 6);
  assert.deepEqual(['月亮', '不好意思', '今晚的月亮美', '今晚的月亮美。', '今晚的月亮真美', '今晚 的 月亮，真美！', '', null].map(isSentence),
    [false, false, false, false, true, true, false, false]);
  const sentence = createNote({ hanzi: '今晚的月亮真美', english: 'The moon is beautiful tonight' });
  const phrase = createNote({ hanzi: '今晚的月亮美', english: 'six characters' });
  let asked = 0;
  const ask = async () => { asked++; return { ok: true, data: { examples: [{ hanzi: '今晚的月亮美吗', pinyin: '', english: 'x', sense: '' }] } }; };
  try {
    await assert.rejects(generateExamples(sentence, { ask }), (e) => e.status === 409 && /sentence already/.test(e.message));
    assert.equal(asked, 0, 'refused before anything is sent');
    assert.equal((await generateExamples(phrase, { ask })).ok, true);
    assert.equal(asked, 1);
    // nothing holds the sentence: no examples, so its page shows no section at all
    assert.deepEqual(examplesFor(sentence), []);
    // a text with a line that holds it: found by itself, as for a word
    const text = createText({ title: '月夜', lines: [{ hanzi: '你看，今晚的月亮真美啊。', english: 'Look, the moon is beautiful tonight.' }] });
    try {
      assert.deepEqual(examplesFor(sentence).map((e) => [e.hanzi, e.source, e.title]), [['你看，今晚的月亮真美啊。', 'text', '月夜']]);
    } finally { deleteText(text.id, { cards: true }); }
    // a word card that had the AI's sentences and was then edited into a sentence: they are for the old word, and are not shown
    const { updateNote } = await import('../lib/notes.js');
    updateNote(phrase, { hanzi: '我们明天一起去看电影', pinyin: '', english: 'x', notes: '', tags: [] });
    assert.deepEqual(examplesFor(phrase), []);
  } finally { deleteNote(sentence); deleteNote(phrase); }
});

test('a line saved with the dictionary\'s guess is marked "check"; one you wrote, or the AI wrote, is not', async () => {
  const db = openDb();
  const flag = (hanzi) => db.prepare('SELECT needs_check AS n FROM notes WHERE hanzi = ?').get(hanzi).n;
  const preview = await previewText({ title: '问候', text: '再见\n我的书很好看\n明天见面吧\n谢谢你来' });
  assert.deepEqual(preview.lines.map((l) => l.guessed), [true, true, true, true]);
  // what the page sends: `guessed` is true only where the box still holds the guess, untouched
  const lines = [
    { hanzi: '再见', english: preview.lines[0].english, guessed: true },          // a dictionary entry by itself ("goodbye"): still nobody's translation
    { hanzi: '我的书很好看', english: preview.lines[1].english, guessed: true },  // word by word, glosses joined by " · "
    { hanzi: '明天见面吧', english: 'See you tomorrow, then', guessed: false },    // typed by you
    { hanzi: '谢谢你来', english: '' },                                           // left empty: filled from the dictionary, flagged as for any card
  ];
  assert.ok(preview.lines[1].english.includes(' · '));
  const text = createText({ title: '问候', lines });
  try {
    assert.deepEqual(lines.map((l) => flag(l.hanzi)), [1, 1, 0, 1]);
    assert.deepEqual(getText(text.id).lines.map((l) => l.needs_check), [1, 1, 0, 1], 'the page of the text shows the "check" chip from this');
    // `guessed` is a yes or nothing: anything but true leaves a written line unflagged
    const other = createText({ title: '问候二', lines: [{ hanzi: '你吃了吗', english: 'Have you eaten?', guessed: 'yes' }] });
    assert.equal(flag('你吃了吗'), 0);
    deleteText(other.id, { cards: true });
  } finally { deleteText(text.id, { cards: true }); }
});

test('a text says which tag its cards carry, so the page can name it', () => {
  const { id } = createText({ title: '小诗', lines: [{ hanzi: '床前明月光', english: 'Before my bed, the bright moonlight' }] });
  const text = getText(id);
  assert.equal(text.tag, '小诗');
  assert.equal(text.tag, listTags().find((t) => t.id === text.tagId).name);
});
