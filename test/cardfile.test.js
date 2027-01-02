// Many cards from a file of your own (lib/cardfile.js): reading the file, the preview, and adding.
// Run all tests with: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './helpers.js'; // first: it points the app at a throwaway data folder
import { openDb, setSettings } from '../lib/db.js';
import { createNote, deleteNote, getNote } from '../lib/notes.js';
import { counts } from '../lib/scheduler.js';
import { readCards, previewFile, importFile, ASK_ABOVE, MAX_FILE } from '../lib/cardfile.js';
import { filePinyin } from '../lib/file-pinyin.js';
import { readTable } from '../lib/csv.js';
import { extraFields } from '../public/shared/messages.js';
import { readLinkList } from '../lib/list-sources.js';

const db = openDb();
const tidy = () => { for (const n of db.prepare('SELECT id FROM notes').all()) deleteNote(n.id, db); };
const status = (text) => readCards(text, db).rows.map((r) => [r.hanzi, r.status]);

test('pinyin from a file is brought to one syllable per character, and kept only when it fits', () => {
  const p = (given, hanzi) => { const r = filePinyin(given, hanzi); return [r.pinyin, r.fits]; };
  assert.deepEqual(p('píng guǒ', '苹果'), ['píng guǒ', true]);
  assert.deepEqual(p('Ping2 guo3', '苹果'), ['píng guǒ', true], 'tone numbers become marks');
  assert.deepEqual(p('píngguǒ', '苹果'), ['píng guǒ', true], 'written in one piece: cut by the characters');
  assert.deepEqual(p('nv3ren2', '女人'), ['nǚ rén', true], 'v is how ü is typed');
  assert.deepEqual(p("Xī'ān", '西安'), ['xī ān', true]);
  assert.deepEqual(p('hǎowánr', '好玩儿'), ['hǎo wán r', true], '儿 written as r');
  assert.deepEqual(p('zhǐ', '只'), ['zhǐ', true], 'the file decides which reading a character has');
  assert.deepEqual(p('háizi', '孩子'), ['hái zi', true], 'a neutral tone is kept as the file wrote it');
  assert.deepEqual(p('pingguo', '苹果'), ['píng guǒ', true], 'no tones written: the dictionary agrees on the sounds and supplies them');
  assert.deepEqual(p('xiangjiao', '苹果'), ['píng guǒ', false], 'other sounds and no tones: nothing to keep');
  assert.deepEqual(p('xiāngjiāo', '苹果'), ['píng guǒ', false], 'does not fit the characters');
  assert.deepEqual(p('', '苹果'), ['píng guǒ', null], 'none given');
  // a word with letters or digits of its own: the pinyin often repeats them, and they are no character's syllable
  assert.deepEqual(p('kǎlā OK', '卡拉OK'), ['kǎ lā', true]);
  assert.deepEqual(p('ka3 la1 OK', '卡拉OK'), ['kǎ lā', true]);
  assert.deepEqual(p('T xùshān', 'T恤衫'), ['xù shān', true]);
  assert.deepEqual(p('T xù', 'T恤'), ['xù', true], 'before, right pinyin was reported as replaced');
  assert.deepEqual(p('3D dǎyìn', '3D打印'), ['dǎ yìn', true]);
  assert.deepEqual(p('ng4', '嗯'), ['ǹg', true], 'a tone number on a sound with no vowel is kept');
});

test('a word read another way than its characters usually are keeps the reading the file gives', () => {
  const p = (given, hanzi) => { const r = filePinyin(given, hanzi); return [r.pinyin, r.fits]; };
  // the character table lists one reading for most characters (便 biàn, 大 dà, 地 de, 行 xíng); words use others
  assert.deepEqual(p('piányi', '便宜'), ['pián yi', true]);
  assert.deepEqual(p('dàifu', '大夫'), ['dài fu', true]);
  assert.deepEqual(p('dìfang', '地方'), ['dì fang', true]);
  assert.deepEqual(p('hángjia', '行家'), ['háng jia', true]);
  assert.deepEqual(p('xiàtiáo', '下调'), ['xià tiáo', true]);
  // readings the dictionary has for a character standing alone count as known too (的 is "de" in the table, also dì; 重 zhòng, also chóng)
  assert.deepEqual(p('mùdìdì', '目的地'), ['mù dì dì', true]);
  assert.deepEqual(p('chóngchóng', '重重'), ['chóng chóng', true]);
  assert.deepEqual(p('fēiděi', '非得'), ['fēi děi', true]);
  assert.deepEqual(p('gèháng-gèyè', '各行各业'), ['gè háng gè yè', true], 'a hyphen between the halves of an idiom');
  assert.deepEqual(p('yìmú-yíyàng', '一模一样'), ['yì mú yí yàng', true], 'tones as they change in speech are kept as written');
  assert.deepEqual(p('shéi/shuí', '谁'), ['shéi', true], 'two ways of saying it: the first');
  assert.deepEqual(p('ǹg', '嗯'), ['ǹg', true], 'a sound with no vowel');
  assert.deepEqual(p('nǚ’ér', '女儿'), ['nǚ ér', true]);
  assert.deepEqual(p('cèlu:è', '策略'), ['cè lüè', true], 'ü written as u:');
  // no tones written, and other sounds than the app's first choice: the dictionary knows the word read that way too
  assert.deepEqual(p('pianyi', '便宜'), ['pián yi', true]);
  assert.deepEqual(p('zhongdian', '重点'), ['zhòng diǎn', true]);
  // still refused: pinyin of another word altogether, even with the right number of syllables
  assert.deepEqual(p('xiāngjiāo', '苹果'), ['píng guǒ', false]);
  assert.deepEqual(p('mǎshàng', '便宜')[1], false);
  assert.deepEqual(p('piányihuò', '便宜')[1], false, 'a syllable too many');
  // the app's own reading never shows the reference data's raw "u:"
  assert.deepEqual(p('', '策略'), ['cè lüè', null]);
  assert.deepEqual(p('', '略'), ['lüè', null]);
});

test('a file is read row by row: new, already yours, repeated, or not a card', () => {
  const mine = createNote({ hanzi: '你好', english: 'hello' }, db);
  try {
    const file = 'Word,Pinyin,Meaning,Notes,Tags\n苹果,píngguǒ,apple,red,fruit; food\n打,dǎ,"to hit, to strike",,\n你好！,nǐ hǎo,hi there,,\nhello,x,y,,\n,,nothing,,\n苹果,,again,,\n香蕉,,,,\n好玩儿,xiangjiao,fun,,\n';
    const { rows, columns, headerless, separator } = readCards(file, db);
    assert.deepEqual([separator, headerless, columns], [',', false, { word: 'Word', pinyin: 'Pinyin', meaning: 'Meaning', notes: 'Notes', tags: 'Tags' }]);
    assert.deepEqual(rows.map((r) => [r.row, r.hanzi, r.status]), [
      [2, '苹果', 'new'], [3, '打', 'new'], [4, '你好！', 'have'], [5, 'hello', 'bad'], [6, '', 'bad'], [7, '苹果', 'twice'], [8, '香蕉', 'new'], [9, '好玩儿', 'new']]);
    assert.deepEqual(rows[0], { row: 2, hanzi: '苹果', english: 'apple', status: 'new', pinyin: 'píng guǒ', notes: 'red', tags: ['fruit', 'food'], pinyinReplaced: false, guessed: false });
    assert.equal(rows[1].english, 'to hit, to strike', 'a comma inside quotes belongs to the field');
    assert.equal(rows[2].noteId, mine, 'punctuation does not make it another card');
    assert.deepEqual([rows[3].why, rows[4].why], ['no Chinese characters', 'no Chinese']);
    assert.deepEqual([rows[6].guessed, rows[7].pinyinReplaced, rows[7].pinyin], [true, true, 'hǎo wán r']);
    // the preview: the numbers, the rows that would not be added, and nothing stored
    const seen = previewFile(file, db);
    assert.deepEqual(seen.counts, { rows: 8, new: 4, have: 1, twice: 1, bad: 2, guessed: 1, pinyinReplaced: 1 });
    assert.deepEqual(seen.notAdded.map((r) => r.row), [4, 5, 6, 7]);
    assert.equal(seen.sample[6].english, 'banana', 'the meaning the dictionary would give is shown');
    assert.equal(db.prepare('SELECT COUNT(*) n FROM notes').get().n, 1);
  } finally { tidy(); }
});

test('other shapes of file: other column names, semicolons, tabs, no first line, only Chinese', () => {
  assert.deepEqual(status('中文;拼音;英文\n橘子;júzi;tangerine\n'), [['橘子', 'new']]);
  assert.equal(readCards('Chinese\tEnglish\n橘子\ttangerine, a fruit\n', db).rows[0].english, 'tangerine, a fruit', 'tabs: a comma is then just a comma');
  assert.equal(readCards('\uFEFFHanzi,Translation\r\n橘子,tangerine\r\n', db).rows[0].english, 'tangerine', 'a byte order mark and Windows line ends');
  const bare = readCards('橘子,júzi,tangerine\n梨,lí,pear\n', db);
  assert.deepEqual([bare.headerless, bare.columns.word, bare.columns.pinyin, bare.columns.meaning, bare.rows.length, bare.rows[0].row], [true, 'column 1', 'column 2', 'column 3', 2, 1]);
  assert.deepEqual(readCards('橘子,tangerine\n', db).rows[0].english, 'tangerine', 'two columns: Chinese and meaning');
  assert.deepEqual(status('橘子\n梨\n'), [['橘子', 'new'], ['梨', 'new']]);
  // a sentence is a card too; a field too long to be one is not
  assert.deepEqual(status(`Word,Meaning\n我们去吃饭吧。,let us go and eat\n${'好'.repeat(201)},x\n好,${'x'.repeat(501)}\n`).map((r) => r[1]), ['new', 'bad', 'bad']);
});

test('a row with more fields than the file has columns is pointed out, by its number in the preview', () => {
  const extra = (text) => readTable(text).extra;
  // a comma inside a meaning, without quotes around it: "to play" is a third field, and the file has two columns
  assert.deepEqual(extra('Word,Meaning\n打,to hit, to play\n苹果,apple\n"想念","to miss, to long for"\n'), { count: 1, rows: [2], separator: ',' });
  assert.equal(extra('Word,Meaning\n苹果,apple,,\n').count, 0, 'empty fields at the end are not fields too many');
  assert.equal(extra('Word,Number,Meaning\n苹果,1,apple\n').count, 0, 'a column the app does not read is still a column');
  // without column names: most rows say how many fields a row has
  assert.deepEqual(extra('苹果,apple\n打,to hit, to play\n香蕉,banana\n'), { count: 1, rows: [2], separator: ',' });
  // many of them: all are counted, the first five are named
  const many = extra('Word;Meaning\n' + Array.from({ length: 8 }, (_, i) => `${'一二三四五六七八'[i]};one;two`).join('\n'));
  assert.deepEqual(many, { count: 8, rows: [2, 3, 4, 5, 6], separator: ';' });
  // the number is the one the preview shows beside the row
  const seen = previewFile('Word,Meaning\n苹果,apple\n\n打,to hit, to play\n', db);
  assert.deepEqual([seen.extra.rows, seen.sample.find((r) => r.hanzi === '打').row], [[3], 3]);
  assert.deepEqual(readLinkList('Word,Meaning\n苹果,apple\n打,to hit, to play\n').extra.rows, [3]);
  // and the page says it in a sentence
  assert.equal(extraFields({ count: 1, rows: [2], separator: ',' }, 'row'),
    'Row 2 has more fields than the file has columns, so part of it may be missing or in the wrong place. If a field has a comma in it, put double quotes around that field.');
  assert.match(extraFields({ count: 3, rows: [2, 5, 9], separator: '\t' }), /^Lines 2, 5 and 9 have more fields than the file has columns, so part of them .* has a tab in it/);
  assert.match(extraFields(many, 'row'), /^8 rows have more fields than the file has columns \(the first are rows 2, 3, 4, 5 and 6\), so part of them .* has a semicolon in it/);
  assert.equal(extraFields({ count: 0, rows: [], separator: ',' }), '');
});

test('a file that is not a list of cards is refused with a reason', () => {
  const refused = (text, pattern, code = 400) => assert.throws(() => previewFile(text, db), (e) => e.status === code && pattern.test(e.message));
  refused('', /empty/);
  refused('\n\n', /empty/);
  refused('just some words\nand more\n', /no column of Chinese/);
  refused('Word,Meaning\n', /has column names but no cards/);
  refused('Word\n\uFFFD\uFFFD\n', /CSV UTF-8/);
  refused(undefined, /No file/);
  refused('好'.repeat(MAX_FILE / 3 + 1), /too large\. The limit is 20 MB/, 413);
});

test('adding: every new card or none, as ordinary new cards of your own, with the tags', () => {
  setSettings({ listening: true }); // written for a word with three cards: listening cards are on here (they start off)
  createNote({ hanzi: '你好', english: 'hello' }, db);
  try {
    const file = 'Word,Pinyin,Meaning,Notes,Tags\n苹果,píngguǒ,apple,red,fruit\n你好,,hi,,\n香蕉,,,,\n';
    const before = counts(Date.now(), db);
    const done = importFile(file, { tags: ['from file'] }, db);
    assert.deepEqual([done.added, done.have, done.rows], [2, 1, 3]);
    const note = (hanzi) => getNote(db.prepare('SELECT id FROM notes WHERE hanzi = ?').get(hanzi).id, db);
    const apple = note('苹果'), banana = note('香蕉');
    assert.deepEqual([apple.pinyin, apple.english, apple.notes, apple.source, apple.needs_check], ['píng guǒ', 'apple', 'red', 'import', 0]);
    assert.deepEqual(apple.tags.map((t) => t.name ?? t).sort(), ['from file', 'fruit']);
    assert.deepEqual([banana.english, banana.needs_check], ['banana', 1], 'a dictionary meaning is flagged');
    assert.equal(note('你好').english, 'hello', 'a card you have is left as it is');
    assert.equal(db.prepare("SELECT COUNT(*) n FROM cards WHERE state = 0 AND note_id IN (?, ?)").get(apple.id, banana.id).n, 6, 'three new cards each');
    assert.ok(counts(Date.now(), db).new >= before.new, 'they join the new cards under your own daily limit');
    // again: nothing new, and it says so instead of doing nothing silently
    assert.throws(() => importFile(file, {}, db), (e) => e.status === 409 && /You already have every card in this file/.test(e.message));
    assert.throws(() => importFile('Word\n梨\n', { tags: 'fruit' }, db), (e) => e.status === 400);
  } finally { tidy(); }
});

test('more new cards than ASK_ABOVE are added only when the page has asked', () => {
  // 20,001 different "words": two characters each, taken from a run of the Chinese block
  const word = (i) => String.fromCodePoint(0x4e00 + Math.floor(i / 200), 0x5000 + (i % 200));
  const file = 'Word,Meaning\n' + Array.from({ length: ASK_ABOVE + 1 }, (_, i) => `${word(i)},meaning ${i}`).join('\n');
  try {
    assert.throws(() => importFile(file, {}, db), (e) => e.status === 409 && /20001 cards/.test(e.message));
    assert.equal(db.prepare('SELECT COUNT(*) n FROM notes').get().n, 0, 'refused whole');
    assert.equal(importFile(file, { sure: true }, db).added, ASK_ABOVE + 1);
  } finally { db.exec('DELETE FROM notes'); }
});

test('a quote that is never closed is refused with its line, instead of swallowing the rest of the file', () => {
  tidy();
  const file = 'Chinese,English\n你好,hello\n"谢谢,thanks\n西瓜,melon\n再见,bye';
  assert.throws(() => readCards(file, db), (e) => e.status === 400 && /unclosed double quote on line 3/.test(e.message) && e.line === 3);
  assert.throws(() => previewFile(file, db), (e) => e.status === 400);
  assert.throws(() => importFile(file, {}, db), (e) => e.status === 400);
  assert.equal(db.prepare('SELECT count(*) AS n FROM notes').get().n, 0, 'nothing was added');
  // lines are counted whichever way the file ends them, and a quoted field may run over several
  assert.throws(() => readCards('Chinese,English\r\n你好,"good\r\nday"\r\n\r\n谢谢,"thanks', db), (e) => e.line === 5);
  // a quote only wraps a field when it opens it: inside the text it is a quote, and need not be closed
  assert.deepEqual(readCards('Chinese,English\n你好,say "hi\n寸,1" (an inch)\n谢谢, "thanks, a lot"', db).rows.map((r) => r.english), ['say "hi', '1" (an inch)', 'thanks, a lot']);
});

test('characters nobody can see are dropped before a card is stored, however it arrives', async () => {
  tidy();
  const { visible, tidyLine, tidyWord } = await import('../public/shared/tidy.js');
  const ZW = '\u200B', SHY = '\u00AD', RLO = '\u202E', BOM = '\uFEFF', ZWJ = '\u200D';
  assert.equal(tidyLine(` a${ZW}b${SHY}c\u00A0\u3000d${RLO}\u0007 \n`), 'abc d', 'and every kind of space becomes one ordinary space');
  assert.equal(visible(`line one\nline${ZW} two\t`), 'line one\nline two\t', 'line breaks and tabs are not invisible characters');
  assert.equal(visible(`👩${ZWJ}🚀`), `👩${ZWJ}🚀`, 'the joiner that holds an emoji together is kept…');
  assert.equal(tidyWord(`你${ZWJ}好`), '你好', '…but not in Chinese or pinyin');
  // typed or pasted into the Add form
  const created = createNote({ hanzi: `你${ZW}好${RLO}`, pinyin: `nǐ${ZW} hǎo`, english: `hel${SHY}lo ${BOM}`, notes: `a${ZW}b\nc` }, db);
  const made = getNote(created.id ?? created, db);
  assert.deepEqual([made.hanzi, made.pinyin, made.english, made.notes], ['你好', 'nǐ hǎo', 'hello', 'ab\nc']);
  // from a file: the row is seen as the card you have, and a new one is stored clean
  const file = `Chinese,Pinyin,English,Notes,Tags\n你${ZW}好,,hello,,\n谢${ZW}谢${SHY},xiè${ZW} xie,than${ZW}ks,no${SHY}te,gree${ZW}tings`;
  const rows = readCards(file, db).rows;
  assert.deepEqual(rows.map((r) => [r.hanzi, r.status]), [['你好', 'have'], ['谢谢', 'new']]);
  importFile(file, {}, db);
  const thanks = getNote(db.prepare("SELECT id FROM notes WHERE card_key = '谢谢'").get().id, db);
  assert.deepEqual([thanks.hanzi, thanks.pinyin, thanks.english, thanks.notes, thanks.tags.map((t) => t.name ?? t)], ['谢谢', 'xiè xie', 'thanks', 'note', ['greetings']]);
  for (const row of db.prepare('SELECT hanzi, pinyin, english, notes FROM notes').all()) assert.ok(!/[\u200B\u00AD\u202E\uFEFF]/.test(Object.values(row).join('')), JSON.stringify(row));
  tidy();
});

test('a word with no meaning that the dictionary does not know is not made into a card', () => {
  // 㐀 is a character the dictionary has no entry for; 书 has one, so its missing meaning can be filled in.
  const FILE = 'Word,Meaning\n㐀,\n书,\n';
  const { rows } = readCards(FILE);
  assert.deepEqual(rows.map((r) => r.status), ['bad', 'new']);
  assert.match(rows[0].why, /no meaning, and the dictionary does not know it/);
  assert.equal(rows[1].guessed, true);
  const seen = previewFile(FILE);
  assert.deepEqual([seen.counts.new, seen.counts.bad, seen.notAdded.map((r) => r.hanzi)], [1, 1, ['㐀']]);
  assert.equal(importFile(FILE).added, 1);
  assert.deepEqual(db.prepare('SELECT hanzi FROM notes ORDER BY id').all().map((n) => n.hanzi), ['书'], 'no card with an empty meaning');
  // a file with nothing else in it says so, and adds nothing
  assert.throws(() => importFile('Word,Meaning\n㐀,\n'), (e) => e.status === 409);
});

// What lib/csv.js makes of a file, before the deck is asked anything: [the Chinese, the pinyin as written, the meaning] of each row.
const brief = (text) => readTable(text).rows.map((r) => [r.hanzi, r.given, r.english]);

test('a first line that is a card about words is not taken for column names', () => {
  // 字, 中文, 单词 … are names a column may have, and they are also words people learn
  assert.deepEqual(brief('字,zì,character\n书,shū,book\n'), [['字', 'zì', 'character'], ['书', 'shū', 'book']], 'its own pinyin beside it: no column is named that');
  assert.deepEqual(brief('生词,sheng1 ci2,new word\n书,shu1,book\n'), [['生词', 'sheng1 ci2', 'new word'], ['书', 'shu1', 'book']], 'tones written as numbers');
  assert.deepEqual(brief('中文,zhōng wén,Chinese\n书,shū,book\n')[0], ['中文', 'zhōng wén', 'Chinese']);
  assert.deepEqual(brief('汉语;Hànyǔ;Chinese (the language)\n书;shū;book\n')[0], ['汉语', 'Hànyǔ', 'Chinese (the language)']);
  // without pinyin: a Chinese name beside an English name for the same column is a word and its translation
  assert.deepEqual(brief('单词,word\n书,book\n'), [['单词', '', 'word'], ['书', '', 'book']]);
  assert.deepEqual(brief('中文,Chinese\n书,book\n')[0], ['中文', '', 'Chinese']);
  assert.deepEqual(brief('拼音,pinyin\n书,book\n')[0], ['拼音', '', 'pinyin']);
  // names after all: each names a different column, or the "pinyin" is the word Pinyin itself
  assert.deepEqual(brief('中文,English\n书,book\n'), [['书', '', 'book']]);
  assert.deepEqual(brief('汉字,拼音,意思\n书,shū,book\n'), [['书', 'shū', 'book']]);
  assert.deepEqual(brief('词,Pīnyīn,Meaning\n书,shū,book\n'), [['书', 'shū', 'book']]);
  // a name written with its tone marks, or in capitals, is the same name: the column is read, not silently left out
  const marked = readTable('Word,Pīnyīn,Meaning\n书,shū,book\n');
  assert.deepEqual([marked.headerless, marked.columns.pinyin, marked.rows[0].given], [false, 'Pīnyīn', 'shū']);
  assert.equal(readTable('WORD,PĪNYĪN,MEANING\n书,shū,book\n').rows[0].given, 'shū');
  assert.deepEqual(brief('单词,Word,Meaning\n书,x,book\n'), [['书', '', 'book']], 'with a column for the meaning they are names');
  // one known name and nothing to tell by: read as names, and the preview says so (firstLineDoubt)
  const unsure = readTable('字,zi,a written sign\n书,shu,book\n');
  assert.deepEqual([unsure.headerless, unsure.columns], [false, { word: '字', pinyin: null, meaning: null, notes: null, tags: null }]);
  // a line that names two different columns is column names, whatever else is on it: "lesson2" only looks like pinyin with a tone number
  const extra = readTable('汉字,意思,拼音,lesson2\n苹果,apple,píngguǒ,3\n');
  assert.deepEqual([extra.headerless, extra.columns.pinyin, extra.columns.meaning, extra.rows.map((r) => [r.hanzi, r.given, r.english])], [false, '拼音', '意思', [['苹果', 'píngguǒ', 'apple']]]);
  assert.deepEqual(brief('中文,English,Lesson1\n苹果,apple,2\n'), [['苹果', '', 'apple']]);
  // and through to the deck: the first word becomes a card like the others
  assert.deepEqual(status('字,zì,character\n书,shū,book\n'), [['字', 'new'], ['书', 'new']]);
});

test('column names in the forms people write them, and a second column that is pinyin', () => {
  const read = (text) => { const t = readTable(text); return [t.headerless, t.columns.word, t.columns.pinyin, t.columns.meaning, ...t.rows.map((r) => [r.hanzi, r.given, r.english].join('|'))]; };
  // one word or several, capitals, an invisible character beside the name
  assert.deepEqual(read('Character,Pin yin,English meaning\n书,shū,book\n'), [false, 'Character', 'Pin yin', 'English meaning', '书|shū|book']);
  assert.deepEqual(read('Simplified Chinese,PINYIN,Definition\n书,shū,book\n'), [false, 'Simplified Chinese', 'PINYIN', 'Definition', '书|shū|book']);
  assert.deepEqual(read('Hanzi\u200b,Pinyin,English\n书,shū,book\n').slice(0, 4), [false, 'Hanzi', 'Pinyin', 'English']);
  assert.deepEqual(read('简体,拼音,英文\n书,shū,book\n'), [false, '简体', '拼音', '英文', '书|shū|book']);
  // the Chinese column under a name the app does not know: the two other names say that this line is column names
  assert.deepEqual(read('词表一,拼音,英文\n书,shū,book\n'), [false, '词表一', '拼音', '英文', '书|shū|book']);
  // …but one known name is not enough for that: this is a card, read by position
  assert.deepEqual(read('拼音,pīn yīn,pinyin\n书,shū,book\n'), [true, 'column 1', 'column 2', 'column 3', '拼音|pīn yīn|pinyin', '书|shū|book']);
  // two columns without names: a word and its meaning, unless the second is plainly pinyin
  assert.deepEqual(read('你好,nǐ hǎo\n苹果,píng guǒ\n'), [true, 'column 1', 'column 2', null, '你好|nǐ hǎo|', '苹果|píng guǒ|']);
  assert.deepEqual(read('你好,ni3 hao3\n苹果,ping2 guo3\n').slice(0, 4), [true, 'column 1', 'column 2', null]);
  assert.deepEqual(read('你好,hello\n苹果,apple\n'), [true, 'column 1', null, 'column 2', '你好||hello', '苹果||apple']);
});

test('the separator is the one that cuts the lines alike, not the one there is most of', () => {
  assert.deepEqual(brief('打;to hit, to strike\n'), [['打', '', 'to hit, to strike']], 'both on the line: the first one in it');
  assert.deepEqual(brief('打;dǎ;to hit, to strike, to beat, to fight\n书;shū;book\n'), [['打', 'dǎ', 'to hit, to strike, to beat, to fight'], ['书', 'shū', 'book']]);
  assert.deepEqual(brief('打,to hit; to strike; to beat\n书,book\n'), [['打', '', 'to hit; to strike; to beat'], ['书', '', 'book']], 'the other way round');
  assert.deepEqual(brief('打\tto hit, to strike\n'), [['打', '', 'to hit, to strike']], 'a tab is never part of a meaning');
  assert.deepEqual(brief('Word;Meaning\n打;"to hit; to strike"\n书;book\n'), [['打', '', 'to hit; to strike'], ['书', '', 'book']], 'what is inside quotes is not counted');
});

test('a file without column names is read the way most of its rows are written, whatever one row does', () => {
  const read = (text) => { const t = readTable(text); return [t.columns.pinyin, t.columns.meaning, ...t.rows.map((r) => [r.hanzi, r.given, r.english].join('|'))]; };
  // an empty field at the end of one row: before, that made three columns of the file, and every meaning was read as pinyin
  assert.deepEqual(read('你好,hello,\n谢谢,thanks\n'), [null, 'column 2', '你好||hello', '谢谢||thanks']);
  // a comma inside one meaning: the other rows are read as before, and that row is pointed out
  assert.deepEqual(read('苹果,apple\n打,to hit, to play\n香蕉,banana\n'), [null, 'column 2', '苹果||apple', '打||to hit', '香蕉||banana']);
  assert.deepEqual(readTable('苹果,apple\n打,to hit, to play\n香蕉,banana\n').extra.rows, [2]);
  // three columns are still a word, its pinyin and its meaning, also when a row leaves one out
  assert.deepEqual(read('你好,nǐ hǎo,hello\n谢谢,,thanks\n苹果,píngguǒ,\n'), ['column 2', 'column 3', '你好|nǐ hǎo|hello', '谢谢||thanks', '苹果|píngguǒ|']);
  // a word and its pinyin, with a meaning on one row only: that meaning is kept
  assert.deepEqual(read('你好,nǐ hǎo\n谢谢,xièxie\n打,dǎ,to hit\n'), ['column 2', 'column 3', '你好|nǐ hǎo|', '谢谢|xièxie|', '打|dǎ|to hit']);
  // mostly words alone: the meanings some rows have are still meanings
  assert.deepEqual(read('你好\n谢谢,thanks\n苹果\n香蕉\n'), [null, 'column 2', '你好||', '谢谢||thanks', '苹果||', '香蕉||']);
});

test('a list of place names is not a list of pinyin, rows full of commas are meanings, and a fourth column is not a stray comma', () => {
  const read = (text) => { const t = readTable(text); return [t.columns.pinyin, t.columns.meaning, ...t.rows.map((r) => [r.hanzi, r.given, r.english].join('|'))]; };
  // "Beijing" is the pinyin of 北京 and its English. Before, such a file was taken for pinyin, and 广州 got the dictionary's "see 廣州市".
  assert.deepEqual(read('北京,Beijing\n上海,Shanghai\n广州,Guangzhou\n'), [null, 'column 2', '北京||Beijing', '上海||Shanghai', '广州||Guangzhou']);
  try { assert.deepEqual(previewFile('北京,Beijing\n上海,Shanghai\n广州,Guangzhou\n', db).sample.map((r) => [r.english, r.guessed]), [['Beijing', false], ['Shanghai', false], ['Guangzhou', false]]); } finally { tidy(); }
  // among rows of pinyin a name is pinyin too: it is only left out of the count
  assert.deepEqual(read('你好,ni hao\n北京,Beijing\n谢谢,xiexie\n').slice(0, 2), ['column 2', null]);
  assert.deepEqual(read('你好,hello\n北京,Beijing\n谢谢,thanks\n').slice(0, 2), [null, 'column 2']);
  // ...however many names there are: the two rows that can be told apart are both pinyin
  assert.deepEqual(read('你好,ni hao\n北京,Beijing\n上海,Shanghai\n广州,Guangzhou\n谢谢,xiexie\n').slice(0, 2), ['column 2', null]);
  // a meaning with a capital is not a name: "Thanks" is not how 谢谢 is read, so it counts against pinyin like any meaning
  assert.deepEqual(read('你好,ni hao\n谢谢,Thanks\n再见,Goodbye\n').slice(0, 2), [null, 'column 2']);
  // most rows have a comma in the meaning, and no second field is pinyin: it is the meaning. Before, 打 was "to play" with the pinyin "to hit".
  const commas = '打,to hit, to play\n看,to see, to look\n好,good\n';
  assert.deepEqual(read(commas), [null, 'column 2', '打||to hit', '看||to see', '好||good']);
  assert.deepEqual(readTable(commas).extra.rows, [1, 2], 'and the two rows are pointed out');
  // Three columns where no second field is clearly pinyin are still a word, its pinyin and its meaning, unless a
  // second field has text of its own. (For a while each of these three lost its meaning to the second field.)
  assert.deepEqual(read('谢谢,,thanks\n你好,,hello\n'), ['column 2', 'column 3', '谢谢||thanks', '你好||hello'], 'an empty pinyin column');
  assert.deepEqual(read('你好,Ni hao,hello\n谢谢,Xiexie,thanks\n'), ['column 2', 'column 3', '你好|Ni hao|hello', '谢谢|Xiexie|thanks'], 'pinyin with a capital and no tones');
  assert.deepEqual(read('北京,Beijing,the capital\n上海,Shanghai,a big city\n'), ['column 2', 'column 3', '北京|Beijing|the capital', '上海|Shanghai|a big city'], 'places with a third column');
  for (const file of ['谢谢,,thanks\n你好,,hello\n', '你好,Ni hao,hello\n谢谢,Xiexie,thanks\n', '北京,Beijing,the capital\n上海,Shanghai,a big city\n']) {
    assert.equal(readTable(file).extra.count, 0, 'and nothing is pointed out');
  }
  try {
    assert.deepEqual(previewFile('你好,Ni hao,hello\n谢谢,,thanks\n北京,Beijing,the capital\n', db).sample.map((r) => [r.pinyin, r.english, r.guessed]),
      [['nǐ hǎo', 'hello', false], ['xiè xie', 'thanks', false], ['běi jīng', 'the capital', false]]);
  } finally { tidy(); }
  // pinyin written with something else is still pinyin: a sentence's full stop, a hyphen, two readings, a curly apostrophe
  for (const [row, meaning] of [['我是学生。,Wǒ shì xuésheng.,I am a student', 'I am a student'], ['你好,nǐ-hǎo,hello', 'hello'], ['谁,shéi/shuí,who', 'who'], ['女儿,nǚ’ér,daughter', 'daughter']]) {
    const t = readTable(`${row}\n${row}\n`);
    assert.deepEqual([t.columns.pinyin, t.columns.meaning, t.rows[0].english, t.extra.count], ['column 2', 'column 3', meaning, 0], row);
  }
  assert.deepEqual(read('我是学生。,Wǒ shì xuésheng.\n你好吗？,Nǐ hǎo ma?\n').slice(0, 2), ['column 2', null], 'and in two columns');
  // three ways of writing the pinyin column that the app read before this rule, and must still read: between
  // slashes, a dash where there is none, a note after it (with tones and without)
  for (const second of ['/nǐ hǎo/', '/ni hao/', '(ni hao)', '-', '—', 'nǐ hǎo (v.)', 'ni hao (v.)', 'ni hao（动）', 'NI HAO', 'pinyin: ni hao', 'n/a', 'none']) {
    const t = readTable(`你好,${second},hello\n你好,${second},hello\n`);
    assert.deepEqual([t.columns.pinyin, t.columns.meaning, t.rows[0].english, t.extra.count], ['column 2', 'column 3', 'hello', 0], second);
  }
  // ...also when a row has no meaning, which is what a file of meanings full of commas has too. Here the pinyin
  // differs from row to row, so it has to be recognised: between slashes or brackets, in capitals, with a note.
  for (const write of [(p) => `/${p}/`, (p) => `(${p})`, (p) => p.toUpperCase(), (p) => `${p} (v.)`, (p) => `${p}（动）`]) {
    const t = readTable(`你好,${write('ni hao')},hello\n谢谢,${write('xiexie')},thanks\n苹果,${write('pingguo')}\n`);
    assert.deepEqual([t.columns.pinyin, t.columns.meaning, t.rows.map((r) => r.english)], ['column 2', 'column 3', ['hello', 'thanks', '']], write('ni hao'));
  }
  // one row of pinyin is enough to know the column, whatever the others hold and though a row is short
  assert.deepEqual(read('你好,ni hao,hello\n苹果,pin guo,apple\n香蕉,xian jiao,banana\n谢谢,xiexie\n').slice(0, 2), ['column 2', 'column 3']);
  // and with no short row, three fields are three columns even if no pinyin is recognised (two slips of the pen)
  assert.deepEqual(read('苹果,pin guo,apple\n香蕉,xian jiao,banana\n').slice(0, 2), ['column 2', 'column 3']);
  for (const second of ['/ni hao/', '(ni hao)', 'NI HAO', 'Ni hao', 'n/a', 'none', '-']) {
    const t = readTable(`你好,${second},hello\n你好,${second},hello\n你好,${second}\n`);
    assert.deepEqual([t.columns.pinyin, t.columns.meaning, t.rows[0].english], ['column 2', 'column 3', 'hello'], second);
  }
  try {
    assert.deepEqual(previewFile('你好,/nǐ hǎo/,hello\n谢谢,-,thanks\n苹果,píngguǒ (n.),apple\n', db).sample.map((r) => [r.pinyin, r.english]),
      [['nǐ hǎo', 'hello'], ['xiè xie', 'thanks'], ['píng guǒ', 'apple']]);
  } finally { tidy(); }
  assert.deepEqual(read('你好,-\n谢谢,thanks\n').slice(0, 2), [null, 'column 2'], 'in two columns a dash changes nothing');
  // pinyin with tones is pinyin even when it is not how the dictionary reads the word (here, two slips of the pen)
  assert.deepEqual(read('苹果,pín guǒ\n香蕉,xiāng jāo\n').slice(0, 2), ['column 2', null]);
  // three columns, where only one row's toneless pinyin is recognised (the others have slips): still word, pinyin, meaning
  assert.deepEqual(read('你好,ni hao,hello\n苹果,pin guo,apple\n香蕉,xian jiao,banana\n').slice(0, 2), ['column 2', 'column 3']);
  // a word, its pinyin, its meaning and a note, on every row: nothing to point out
  const four = readTable('你好,nǐ hǎo,hello,greeting\n谢谢,xièxie,thanks,polite\n');
  assert.deepEqual([four.columns.pinyin, four.columns.meaning, four.extra.count, four.rows.map((r) => r.english)], ['column 2', 'column 3', 0, ['hello', 'thanks']]);
});

test('pinyin without tones in a two-column file is read as pinyin, when the dictionary reads the words that way', () => {
  const file = '你好,ni hao\n谢谢,xiexie\n苹果,pingguo\n';
  assert.deepEqual([readTable(file).columns.pinyin, readTable(file).columns.meaning], ['column 2', null]);
  assert.deepEqual(readCards(file, db).rows.map((r) => [r.hanzi, r.pinyin, r.english, r.guessed]),
    [['你好', 'nǐ hǎo', '', true], ['谢谢', 'xiè xie', '', true], ['苹果', 'píng guǒ', '', true]]);
  assert.equal(previewFile(file, db).sample[0].english, 'hello; hi', 'and the meaning comes from the dictionary, not from the pinyin');
  // English words that happen to be syllables are still meanings: the dictionary does not read 他 as "he", nor 男 as "man"
  const english = readTable('他,he\n龙,long\n男,man\n');
  assert.deepEqual([english.columns.pinyin, english.columns.meaning, english.rows.map((r) => r.english)], [null, 'column 2', ['he', 'long', 'man']]);
});

test('pinyin with other words in it does not fit: the card gets the dictionary’s pinyin, and the preview says so', () => {
  const p = (given, hanzi) => { const r = filePinyin(given, hanzi); return [r.pinyin, r.fits]; };
  assert.deepEqual(p('píngguǒ (fruit)', '苹果'), ['píng guǒ', false], 'before, this was two pieces for two characters: "píngguǒ fruit"');
  assert.deepEqual(p('píngguǒ fruit', '苹果'), ['píng guǒ', false]);
  assert.deepEqual(p('píng guǒ (fruit)', '苹果'), ['píng guǒ', false]);
  assert.deepEqual([p('hǎo wánr', '好玩儿'), p('zhèr', '这儿'), p('ǹg', '嗯')], [['hǎo wán r', true], ['zhè r', true], ['ǹg', true]], 'real syllables still fit, a final r and a sound with no vowel too');
  assert.deepEqual(p('nǎr', '哪'), ['nǎr', true], 'a syllable with an r added, for a character written without its 儿');
  // 佛 is only "fú" in the table of characters, and "fó" in every word: the dictionary's syllables count as well
  assert.deepEqual([p('fó jiào', '佛教'), p('Fó', '佛')], [['fó jiào', true], ['fó', true]]);
  try {
    const file = 'Word,Pinyin,Meaning\n苹果,píngguǒ (fruit),apple\n';
    const seen = previewFile(file, db);
    assert.deepEqual([seen.sample[0].pinyin, seen.sample[0].pinyinReplaced, seen.counts.pinyinReplaced], ['píng guǒ', true, 1]);
    importFile(file, {}, db);
    assert.equal(db.prepare("SELECT pinyin FROM notes WHERE hanzi = '苹果'").get().pinyin, 'píng guǒ');
    const link = readLinkList(file);
    assert.deepEqual([link.words[0].pinyin, link.counts.pinyinReplaced], ['píng guǒ', 1]);
  } finally { tidy(); }
});

test('a meaning the dictionary supplies goes by the pinyin the file gives, and a word with letters is looked up whole', async () => {
  const { autoEnglish, autoPinyin } = await import('../lib/dictionary.js');
  // 便宜 is "biàn yí" (convenient) and "pián yi" (cheap): the reading chooses
  assert.equal(autoEnglish('便宜').english, 'convenient');
  for (const pinyin of ['piányi', 'pián yi', 'pian2 yi5', 'pianyi']) assert.match(autoEnglish('便宜', pinyin).english, /^cheap/, pinyin);
  assert.equal(autoEnglish('便宜', 'biànyí').english, 'convenient');
  assert.equal(autoEnglish('便宜', 'something else').english, 'convenient', 'a reading the dictionary does not have changes nothing');
  assert.match(autoEnglish('大夫', 'dàifu').english, /doctor/);
  // A character with two readings: the data has one line of meanings for both, so each reading gets its own.
  // Before, 长 read zhǎng was "long, lasting" and 干 read gàn "arid, dry": the meaning of the other reading.
  assert.deepEqual([autoEnglish('长', 'cháng').english, autoEnglish('长', 'zhǎng').english], ['long; length', 'to grow; chief; elder']);
  assert.deepEqual([autoEnglish('干', 'gàn').english, autoEnglish('干', 'gān').english], ['to do; to work', 'dry']);
  assert.deepEqual([autoEnglish('重', 'zhòng').english, autoEnglish('重', 'chóng').english], [autoEnglish('重').english, 'to repeat; repetition; again; re-']);
  // the usual reading changes nothing: the app's own short meaning is better than the dictionary's first entry ("then" for 那 read nà)
  for (const word of ['那', '当', '这', '与', '好', '长', '干', '便宜', '银行']) assert.equal(autoEnglish(word, autoPinyin(word)).english, autoEnglish(word).english, word);
  assert.equal(autoPinyin('长'), 'cháng', 'by itself 长 is "long" far more often than "to grow"');
  // a reading that is only a surname changes nothing either: 张 "Zhāng" is still "sheet", and 单 "Shàn" still "single"
  for (const [word, name] of [['张', 'Zhāng'], ['单', 'Shàn']]) assert.equal(autoEnglish(word, name).english, autoEnglish(word).english, word);
  assert.equal(autoEnglish('干', 'gan').english, autoEnglish('干').english, 'letters that fit two readings choose none');
  // a reading the dictionary only points elsewhere for ("used in 上声", "used in names") keeps the useful meaning
  assert.deepEqual([autoEnglish('上', 'shǎng').english, autoEnglish('绿', 'lù').english], [autoEnglish('上').english, autoEnglish('绿').english]);
  assert.doesNotMatch(autoEnglish('上', 'shǎng').english + autoEnglish('绿', 'lù').english, /used in/);
  // and the Add page asks with the pinyin you typed there
  const { describe } = await import('../lib/lookup.js');
  assert.deepEqual([describe('便宜').english, describe('便宜', 'piányi').english.split(';')[0], describe('便宜', 'piányi').pinyin], ['convenient', 'cheap', 'biàn yí']);
  // T恤 is a T-shirt; 恤 alone is "to pity". AA制 is going Dutch; 制 alone is "system".
  assert.deepEqual([autoEnglish('T恤'), autoEnglish('t恤'), autoEnglish('Ｔ恤')].map((m) => [m.english, m.exact]), Array(3).fill(['T-shirt', true]));
  assert.match(autoEnglish('AA制').english, /split the bill|go Dutch/);
  assert.equal(autoEnglish('X恤').exact, false, 'letters the dictionary does not know with it: the characters alone are a guess, not the entry');
  try {
    // from a file, in the preview and on the card; from a link; and typed on the Add page
    const file = 'Word,Pinyin,Meaning\n便宜,piányi,\nT恤,,\nAA制,,\n';
    assert.deepEqual(previewFile(file, db).sample.map((r) => [r.hanzi, r.english.split(';')[0], r.guessed]), [['便宜', 'cheap', true], ['T恤', 'T-shirt', true], ['AA制', 'to split the bill', true]]);
    importFile(file, {}, db);
    assert.deepEqual(db.prepare('SELECT english FROM notes ORDER BY id').all().map((n) => n.english.split(';')[0]), ['cheap', 'T-shirt', 'to split the bill']);
    assert.match(readLinkList(file).words[0].senses[0].meaning, /^cheap/);
    tidy();
    assert.match(getNote(createNote({ hanzi: '便宜', pinyin: 'pián yi' }, db), db).english, /^cheap/);
  } finally { tidy(); }
});
