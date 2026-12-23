// Tags (lib/tags.js).
// Run all tests with: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DAY, MIN } from './helpers.js'; // first: it points the app at a throwaway data folder
import { createNote, getNote } from '../lib/notes.js';
import { nextCard, answer, counts } from '../lib/scheduler.js';
import { stats } from '../lib/stats.js';

test('tags: many per card, case-insensitive, review can be narrowed to one tag', async () => {
  const { openDb } = await import('../lib/db.js');
  const { listTags, renameTag, deleteTag } = await import('../lib/tags.js');
  const { updateNote, listNotes, deleteNote } = await import('../lib/notes.js');
  const db = openDb();
  const red = createNote({ hanzi: '红色', english: 'red', tags: ['Colours', 'top 100', 'colours '] });
  const blue = createNote({ hanzi: '蓝色', english: 'blue', tags: ['colours'] });
  assert.deepEqual(getNote(red).tags, ['Colours', 'top 100']); // duplicate differing only in case was merged
  const tag = (name) => listTags().find((t) => t.name.toLowerCase() === name);
  assert.equal(tag('colours').count, 2);
  assert.deepEqual(listNotes('', tag('colours').id).map((n) => n.hanzi).sort(), ['红色', '蓝色'].sort());
  assert.deepEqual(listNotes('', tag('top 100').id).map((n) => n.hanzi), ['红色']);

  // scoped review only offers cards with the tag, and totals are per scope
  const far = Date.now() + 400 * DAY; // a new study day, so today's new-card limit is untouched
  const t100 = tag('top 100').id;
  assert.equal(counts(far, db, t100).newTotal, 3); // 红色: both directions and listening
  assert.equal(nextCard(far, db, t100).hanzi, '红色');
  assert.ok(counts(far, db).newTotal > 2);

  updateNote(red, { english: 'red (colour)' });           // no tags in the request: tags untouched
  assert.deepEqual(getNote(red).tags, ['Colours', 'top 100']);
  updateNote(red, { tags: ['colours'] });                 // "top 100" loses its last card and disappears
  assert.equal(tag('top 100'), undefined);
  assert.throws(() => renameTag(tag('colours').id, ''), /needs a name/);
  renameTag(tag('colours').id, 'colors');
  assert.deepEqual(getNote(blue).tags, ['colors']);
  deleteTag(tag('colors').id);
  assert.deepEqual(getNote(blue).tags, []);               // the card survives, the label is gone
  deleteNote(red); deleteNote(blue);
});

test('tags: stats per tag, and a waiting suggestion follows a tag rename', async () => {
  const { openDb } = await import('../lib/db.js');
  const { listTags, renameTag, deleteTag } = await import('../lib/tags.js');
  const { deleteNote } = await import('../lib/notes.js');
  const db = openDb();
  const a = createNote({ hanzi: '黄色', english: 'yellow', tags: ['hues'] });
  const b = createNote({ hanzi: '绿色', english: 'green', tags: ['hues'] });
  const card = db.prepare("SELECT id FROM cards WHERE note_id = ? AND direction = 'zh2en'").get(a).id;
  const t0 = Date.now();
  answer(card, 3, { now: t0 }); answer(card, 1, { now: t0 + 20 * MIN });
  const row = stats(t0 + 21 * MIN).tags.find((t) => t.name === 'hues');
  assert.deepEqual([row.notes, row.new, row.learning, row.attempts, row.recall], [2, 5, 1, 2, 0.5]);

  const id = listTags().find((t) => t.name === 'hues').id;
  db.prepare("INSERT INTO suggestions(hanzi, source, tag, created_at) VALUES('紫色', 'claude', 'hues', 0)").run();
  renameTag(id, 'colour words');
  assert.equal(db.prepare("SELECT tag FROM suggestions WHERE hanzi = '紫色'").get().tag, 'colour words');
  deleteTag(id);
  assert.equal(db.prepare("SELECT tag FROM suggestions WHERE hanzi = '紫色'").get().tag, '');
  db.prepare("DELETE FROM suggestions WHERE hanzi = '紫色'").run(); deleteNote(a); deleteNote(b);
});
