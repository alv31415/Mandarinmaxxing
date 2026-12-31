// A walk through the basic life of one card.
// Run all tests with: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withNotes } from './helpers.js'; // first: it points the app at a throwaway data folder
import { setSettings } from '../lib/db.js';
import { breakdown } from '../lib/breakdown.js';
import { createNote, getNote } from '../lib/notes.js';
import { nextCard, answer, undo, counts } from '../lib/scheduler.js';
import { offlineSuggestions } from '../lib/suggest.js';
import { stats } from '../lib/stats.js';

test('creating a card, answering it and undoing', () => {
  setSettings({ listening: true }); // written for a word with three cards: listening cards are on here (they start off)
  const id = createNote({ hanzi: '小学', english: 'primary school' });
  const note = getNote(id);
  assert.equal(note.pinyin, 'xiǎo xué');
  assert.deepEqual(note.cards.map((c) => c.direction), ['zh2en', 'en2zh', 'listen']);
  assert.throws(() => createNote({ hanzi: '小学', english: 'x' }), /You already have this card/);
  assert.throws(() => createNote({ hanzi: 'hello', english: 'x' }), /Enter some Chinese first/);

  const card = nextCard();
  assert.equal(card.hanzi, '小学');
  assert.deepEqual(Object.keys(card.intervals), ['1', '2', '3', '4']);
  answer(card.id, 3);
  assert.equal(counts().doneToday, 1);
  // the other direction of the same note is held back for the rest of the day
  const after = nextCard();
  assert.equal(after.id, card.id, 'only the learning card is offered, not its sibling');
  assert.equal(undo(), card.id);
  assert.equal(counts().doneToday, 0);
  assert.equal(getNote(id).cards.find((c) => c.id === card.id).state, 0);
});

test('breakdown marks, offline suggestions and stats follow the deck', () => withNotes([['小学', 'primary school']], () => {
  const tree = breakdown('大学');
  const [da, xue] = tree.children;
  assert.equal(da.seen, 0, '大 is new');
  assert.equal(xue.seen, 1, '学 is in 小学');
  const sugg = offlineSuggestions(30);
  assert.ok(sugg.length > 0);
  for (const s of sugg) {
    assert.ok(s.newChars.length <= 1, `${s.hanzi} has at most one new character`);
    assert.ok([...s.hanzi].some((c) => '小学'.includes(c)), `${s.hanzi} shares a character with the deck`);
  }
  const st = stats();
  assert.equal(st.totals.notes, 1);
  assert.equal(st.totals.characters, 2);
  assert.ok(st.radicals.some((r) => r.ch === '子' && r.chars.includes('学')));
}));
