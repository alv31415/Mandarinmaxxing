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
  assert.deepEqual(cueFor(text.lines[0].note_id), { textId: id, title: '静夜思', line: 1, of: 4, before: [] });
  const last = cueFor(text.lines[3].note_id);
  assert.deepEqual([last.line, last.before.map((b) => b.hanzi)], [4, ['疑是地上霜。', '举头望明月']]);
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
  assert.throws(() => deleteText(999999), /No such text/);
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
    assert.deepEqual(examplesFor(word).filter((e) => e.source === 'ai').map((e) => e.hanzi), ['你看月亮！']);

    // the review queue carries them along, and they go when the card goes
    const settings = getSettings();
    setSettings({ newPerDay: 500 });
    try {
      const far = Date.now() + 800 * 86400000;
      const tag = db.prepare("INSERT INTO tags(name) VALUES('ex-scope')").run().lastInsertRowid;
      db.prepare('INSERT INTO note_tags(note_id, tag_id) VALUES(?, ?)').run(word, tag);
      assert.deepEqual(nextCard(far, db, Number(tag)).examples.map((e) => e.hanzi), ['月亮很圆', '今晚的月亮真美。', '你看月亮！']);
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
