// Chinese text (lib/dictionary.js, lib/breakdown.js, public/shared/pinyin.js): pinyin, word splitting, breakdown, answer checking.
// Run all tests with: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './helpers.js'; // first: it points the app at a throwaway data folder
import { numericToMarks, autoPinyin, segment } from '../lib/dictionary.js';
import { componentsOf, breakdown } from '../lib/breakdown.js';

test('tone numbers become tone marks', () => {
  assert.equal(numericToMarks('hao3'), 'hǎo');
  assert.equal(numericToMarks('lu:4'), 'lǜ');
  assert.equal(numericToMarks('xue2'), 'xué');
  assert.equal(numericToMarks('gui4'), 'guì');
  assert.equal(numericToMarks('liu2'), 'liú');
  assert.equal(numericToMarks('ma5'), 'ma');
  // a sound with no vowel carries its mark on the n or the m (嗯, 呣); before, the tone was dropped without a word
  assert.deepEqual(['ng2', 'ng3', 'ng4', 'm2', 'hm5'].map(numericToMarks), ['ńg', 'ňg', 'ǹg', 'ḿ', 'hm']);
  assert.equal(numericToMarks('m4'), 'm\u0300', 'no single character exists for this one: the letter, then the mark');
});

test('phrases are split into dictionary words and given pinyin', () => {
  assert.deepEqual(segment('没关系').map((s) => s.text), ['没关系']);
  assert.deepEqual(segment('他会说中文').map((s) => s.text), ['他', '会', '说', '中文']);
  // two ways to cut with the same number of words: the more common words win (手机, not 把手)
  assert.deepEqual(segment('我把手机忘在出租车上了').map((s) => s.text), ['我', '把', '手机', '忘', '在', '出租车', '上', '了']);
  assert.deepEqual(segment('研究生命的起源').map((s) => s.text), ['研究', '生命', '的', '起源']);
  // known words stay whole even when their characters are very common alone
  assert.deepEqual(segment('我有点累').map((s) => s.text), ['我', '有点', '累']);
  // text that is not Chinese is kept as one piece
  assert.deepEqual(segment('我用iPhone，你呢？').map((s) => s.text), ['我', '用', 'iPhone，', '你', '呢', '？']);
  assert.equal(autoPinyin('他会说中文'), 'tā huì shuō zhōng wén');
  assert.equal(autoPinyin('好吧'), 'hǎo ba');
  assert.equal(autoPinyin('你为啥是gay').split(' ').length, 4, 'one syllable per Chinese character, Latin skipped');
});

test('characters break down into components with roles', () => {
  assert.deepEqual(componentsOf('好'), ['女', '子']);
  assert.deepEqual(componentsOf('得'), ['彳', '旦', '寸']);
  const tree = breakdown('好');
  assert.equal(tree.type, 'char');
  assert.deepEqual(tree.children.map((c) => c.text), ['女', '子']);
  assert.equal(tree.children[0].role, 'radical');
});

test('typed answers: spacing or numbering does not change the verdict', async () => {
  const shared = await import('../public/shared/pinyin.js');
  assert.deepEqual(['hǎo', 'ma', 'lǜ', 'Shéi'].map(shared.toneOf), [3, 5, 4, 2]);
  const card = { hanzi: '你好！', pinyin: 'nǐ hǎo' };
  assert.equal(shared.checkTyped('ni3 hao3', card), 'ok');
  assert.equal(shared.checkTyped('Nǐ Hǎo', card), 'ok');
  assert.equal(shared.checkTyped('ni3hao3', card), 'ok');              // numbers need no spaces
  assert.equal(shared.checkTyped('你好', card), 'ok');                  // punctuation on the card is ignored
  assert.equal(shared.checkTyped('ni hao', card), 'near');             // right syllables, tones missing
  assert.equal(shared.checkTyped('ni2 hao3', card), 'near');
  assert.equal(shared.checkTyped('你们', card), 'no');
  assert.equal(shared.checkTyped('ni men', card), 'no');
  assert.equal(shared.checkTyped('   ', card), null);
  // tone marks typed without spaces: the syllables cannot be counted, the written tones still can
  assert.equal(shared.checkTyped('nǐhǎo', card), 'ok');
  assert.equal(shared.checkTyped('níhǎo', card), 'near');
  assert.equal(shared.checkTyped('ni2hao3', card), 'near');            // numbered, unspaced, one wrong tone
  assert.equal(shared.checkTyped('nihao', card), 'near');
  // neutral-tone syllables
  const thanks = { hanzi: '谢谢', pinyin: 'xiè xie' };
  for (const good of ['xiè xie', 'xie4 xie5', 'xie4xie', 'xie4 xie', 'xièxie']) assert.equal(shared.checkTyped(good, thanks), 'ok', good);
  for (const off of ['xie xie4', 'xie4 xie4', 'xie xie']) assert.equal(shared.checkTyped(off, thanks), 'near', off);
  // ü can be typed as u: or v
  const green = { hanzi: '绿色', pinyin: 'lǜ sè' };
  for (const good of ['lu:4 se4', 'lv4se4', 'lǜ sè']) assert.equal(shared.checkTyped(good, green), 'ok', good);
  assert.equal(shared.checkTyped('lu4 se4', green), 'no');             // lu is a different sound from lü
  // the typed answer cut into pieces, each marked against the card
  const marks = (typed, c) => shared.compareTyped(typed, c).map((p) => `${p.text}:${p.mark}`).join(' ');
  assert.equal(marks('ni3 hao3', card), 'ni3:ok hao3:ok');
  assert.equal(marks('ni2hao', card), 'ni2:tone hao:tone');             // wrong tone, missing tone
  assert.equal(marks('Ni3 men', card), 'ni3:ok men:wrong');
  assert.equal(marks('你们', card), '你:ok 们:wrong');
  assert.equal(marks('lv4 se4', green), 'lü4:ok se4:ok');
  // a piece left out shows as a gap, one too many is crossed out, and the rest is still marked
  assert.equal(marks(' ni3 ', card), 'ni3:ok _:missing');
  assert.equal(marks('你', card), '你:ok _:missing');
  const well = { hanzi: '我们很好', pinyin: 'wǒ men hěn hǎo' };
  assert.equal(marks('我很好', well), '我:ok _:missing 很:ok 好:ok');
  assert.equal(marks('很好', well), '_:missing _:missing 很:ok 好:ok');
  assert.equal(marks('我们很很好', well), '我:ok 们:ok 很:ok 很:wrong 好:ok');
  assert.equal(marks('我门很好', well), '我:ok 门:wrong 很:ok 好:ok', 'one character in place of another is one mark, not an extra and a gap');
  assert.equal(marks('wo3 men hao3', well), 'wo3:ok men:ok _:missing hao3:ok');
  assert.equal(marks('wo men hen hao ma', well), 'wo:tone men:ok hen:tone hao:tone ma:wrong');
  // nothing in common with the card: all wrong, with no row of gaps
  assert.equal(marks('西瓜', well), '西:wrong 瓜:wrong');
  assert.equal(marks('xi gua', well), 'xi:wrong gua:wrong');
  // pinyin typed without spaces or tones is cut into the card's own syllables, so it can be marked too
  assert.equal(marks('nihao', card), 'ni:tone hao:tone');
  assert.equal(marks('women hao', well), 'wo:tone men:ok _:missing hao:tone');
  assert.equal(marks('xian', { hanzi: '西安', pinyin: 'xī ān' }), 'xi:tone an:tone');
  assert.equal(marks('xian', { hanzi: '先', pinyin: 'xiān' }), 'xian:tone', 'a run that is one of the card\'s syllables is not cut');
  assert.equal(marks('womenma', well), 'womenma:wrong', 'a run that is not made of the card\'s syllables is left whole');
  // …also when it carries tone marks: each piece keeps the mark typed on it
  assert.equal(marks('nǐhǎo', card), 'nǐ:ok hǎo:ok');
  assert.equal(marks('wǒmen', well), 'wǒ:ok men:ok _:missing _:missing', 'two right syllables are not crossed out for being typed as one');
  assert.equal(marks('womén hěn hǎo', well), 'wo:tone mén:tone hěn:ok hǎo:ok');
  // the verdict has the last word: checkTyped() takes this tone, typed one syllable late, as right
  assert.equal(shared.checkTyped('women3 hen3 hao3', well), 'ok');
  assert.equal(marks('women3 hen3 hao3', well), 'wo:ok men3:ok hen3:ok hao3:ok');
  // nothing that could be pinyin is still shown, as wrong; two tone marks on one syllable cannot be read, and are shown plain
  // the right sounds, cut where this card does not cut them: "check the tones", so no piece may be crossed out
  const xian = { hanzi: '先西安', pinyin: 'xiān xī ān' };
  assert.equal(shared.checkTyped('xi an xian', xian), 'near');
  assert.equal(marks('xi an xian', xian), 'xi an xian:null');
  assert.equal(marks('???', well), '???:wrong');
  assert.equal(marks('hǎò', well), 'hǎò:null');
  assert.deepEqual(shared.compareTyped('  ', well), []);
});

test('typed answers: a tone on the wrong syllable, sounds with no vowel, wide letters', async () => {
  const shared = await import('../public/shared/pinyin.js');
  // typed in one run, with the right tone on the wrong syllable: the card says where its syllables end
  const thing = { hanzi: '东西', pinyin: 'dōng xi' }, mum = { hanzi: '妈妈', pinyin: 'mā ma' };
  assert.equal(shared.checkTyped('dongxī', thing), 'near');
  assert.equal(shared.checkTyped('mamā', mum), 'near');
  assert.equal(shared.checkTyped('dōngxi', thing), 'ok');
  assert.equal(shared.checkTyped('māma', mum), 'ok');
  assert.deepEqual(shared.compareTyped('dongxī', thing), [{ text: 'dong', mark: 'tone' }, { text: 'xī', mark: 'tone' }]);
  // characters with letters or digits among them: those are part of the answer, as they are part of the card
  const tom = { hanzi: '我叫Tom。', pinyin: 'wǒ jiào' }, print = { hanzi: '3D打印', pinyin: 'dǎ yìn' };
  const marks = (typed, c) => shared.compareTyped(typed, c).map((p) => `${p.text}:${p.mark}`).join(' ');
  assert.deepEqual(['我叫Tom', '我叫 tom！', '我叫ＴＯＭ', '我叫Tim', '我叫', '我叫Tomas'].map((typed) => shared.checkTyped(typed, tom)), ['ok', 'ok', 'ok', 'no', 'no', 'no']);
  assert.equal(marks('我叫 tom！', tom), '我:ok 叫:ok tom:ok', 'shown as you typed it');
  assert.equal(marks('我叫Tim', tom), '我:ok 叫:ok Tim:wrong');
  assert.equal(marks('我叫', tom), '我:ok 叫:ok _:missing', 'before, this was marked right');
  assert.deepEqual(['3D打印', '3d 打印', '打印', '4D打印'].map((typed) => shared.checkTyped(typed, print)), ['ok', 'ok', 'no', 'no']);
  assert.equal(marks('打印', print), '_:missing 打:ok 印:ok');
  assert.equal(marks('4D打印', print), '4D:wrong 打:ok 印:ok');
  // 嗯 "ǹg" and 呣 "ḿ": the mark sits on a consonant
  const mm = { hanzi: '嗯', pinyin: 'ǹg' };
  assert.deepEqual(['ǹg', 'ng4', 'ng', 'ng2', 'g', 'n'].map((typed) => shared.checkTyped(typed, mm)), ['ok', 'ok', 'near', 'near', 'no', 'no']);
  assert.equal(shared.checkTyped('m2', { hanzi: '呣', pinyin: 'ḿ' }), 'ok');
  assert.equal(shared.checkTyped('m4', { hanzi: '呣', pinyin: 'm\u0300' }), 'ok', 'a mark written as a character of its own');
  assert.deepEqual(['ǹg', 'ńg', 'ḿ', 'm\u0300', 'ng'].map(shared.toneOf), [4, 2, 2, 4, 5]);
  // a Chinese keyboard left in "wide" mode types these letters and digits
  assert.equal(shared.checkTyped('ｎｉ３ ｈａｏ３', { hanzi: '你好', pinyin: 'nǐ hǎo' }), 'ok');
  // tones taken off, ü kept (searching folds ü into u; showing a sound must not)
  assert.equal(shared.toneless('Lǚ xíng, ǹg'), 'Lü xing, ng');
  assert.equal(shared.plainPinyin('Lǚ xíng'), 'luxing');
  // tone numbers as marks, for storing: only what is a syllable with a number is touched
  assert.equal(shared.numbersToMarks('ni3 hao3'), 'nǐ hǎo');
  assert.equal(shared.numbersToMarks('lu:4se4'), 'lǜsè');
  assert.equal(shared.numbersToMarks('3D da3 yin4'), '3D dǎ yìn');
  assert.equal(shared.numbersToMarks('nǐ hǎo'), 'nǐ hǎo');
});

test('the marks on a typed answer never contradict its verdict, on thousands of spoiled answers', async () => {
  const { checkTyped, compareTyped, hanChars } = await import('../public/shared/pinyin.js');
  const cards = [
    ['你好', 'nǐ hǎo'], ['谢谢', 'xiè xie'], ['我们很好', 'wǒ men hěn hǎo'], ['西安', 'xī ān'], ['绿色', 'lǜ sè'], ['先', 'xiān'],
    ['我的书很好看', 'wǒ de shū hěn hǎo kàn'], ['明天见面吧', 'míng tiān jiàn miàn ba'], ['妈妈骂马吗', 'mā ma mà mǎ ma'], ['可爱', 'kě ài'],
    ['你们吃西瓜吗', 'nǐ men chī xī guā ma'], ['女儿', 'nǚ ér'], ['一点儿', 'yì diǎn r'], ['不', 'bù'],
  ].map(([hanzi, pinyin]) => ({ hanzi, pinyin }));
  let seed = 12345; // a fixed sequence of "random" numbers, so a failure can be repeated
  const pick = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor(seed / 2147483648 * n); }; // the high digits: the low ones of this recipe repeat every few numbers
  const TONE = { 'ā': 'a1', 'á': 'a2', 'ǎ': 'a3', 'à': 'a4', 'ē': 'e1', 'é': 'e2', 'ě': 'e3', 'è': 'e4', 'ī': 'i1', 'í': 'i2', 'ǐ': 'i3', 'ì': 'i4', 'ō': 'o1', 'ó': 'o2', 'ǒ': 'o3', 'ò': 'o4', 'ū': 'u1', 'ú': 'u2', 'ǔ': 'u3', 'ù': 'u4', 'ǖ': 'ü1', 'ǘ': 'ü2', 'ǚ': 'ü3', 'ǜ': 'ü4' };
  const bare = (syl) => [...syl].map((ch) => TONE[ch]?.[0] ?? ch).join('');
  const numbered = (syl) => { const t = [...syl].map((ch) => TONE[ch]?.[1]).find(Boolean); return bare(syl) + (t ?? ''); };
  const others = cards.flatMap((c) => c.pinyin.split(' ')), otherChars = cards.flatMap((c) => [...c.hanzi]);
  function spoil(list, extras) { // none (one time in four) to three of: leave one out, type one twice, put another in its place, swap two
    list = [...list];
    for (let n = pick(4); n > 0 && list.length; n--) {
      const at = pick(list.length), how = pick(4);
      if (how === 0) list.splice(at, 1);
      else if (how === 1) list.splice(at, 0, list[at]);
      else if (how === 2) list[at] = extras[pick(extras.length)];
      else { const to = pick(list.length); [list[at], list[to]] = [list[to], list[at]]; }
    }
    return list;
  }
  let tried = 0; const seen = { ok: 0, near: 0, no: 0 };
  for (let round = 0; round < 8000; round++) {
    const card = cards[pick(cards.length)];
    let typed;
    if (pick(2)) typed = spoil([...card.hanzi], otherChars).join('');
    else {
      const style = pick(4), sep = pick(3) ? ' ' : ''; // tone marks, numbers, bare letters or a mixture; with or without spaces
      typed = spoil(card.pinyin.split(' '), others).map((syl) => [syl, numbered(syl), bare(syl), pick(2) ? numbered(syl) : bare(syl)][style]).join(sep);
    }
    const verdict = checkTyped(typed, card);
    if (!verdict) continue;
    tried++; seen[verdict]++;
    const parts = compareTyped(typed, card), marks = parts.map((p) => p.mark), say = `${typed} for ${card.hanzi} ${card.pinyin}: ${verdict}, ${JSON.stringify(parts)}`;
    assert.ok(parts.length > 0, say); // whatever you typed is shown
    if (marks.length === 1 && marks[0] === null) { assert.equal(parts[0].text, typed.trim(), say); continue; } // shown whole: says nothing, so contradicts nothing
    assert.ok(marks.every((m) => ['ok', 'tone', 'wrong', 'missing'].includes(m)), say);
    if (verdict === 'ok') assert.ok(marks.every((m) => m === 'ok'), say);
    if (verdict === 'near') assert.ok(marks.every((m) => m === 'ok' || m === 'tone') && marks.includes('tone'), say);
    if (verdict === 'no') assert.ok(marks.some((m) => m === 'wrong' || m === 'missing'), say);
    // what you typed is all there, in order: only spaces, capitals and v for ü may differ, and the gaps are additions
    const shown = parts.filter((p) => p.mark !== 'missing').map((p) => p.text).join('');
    const letters = hanChars(typed).length ? hanChars(typed).join('') : typed.toLowerCase().replace(/u:|v/g, 'ü').replace(/\s+/g, '');
    assert.equal(shown, letters, say);
    assert.ok(parts.filter((p) => p.mark === 'missing').every((p) => p.text === '_'), say);
  }
  assert.ok(tried > 5000 && seen.ok > 50 && seen.near > 50 && seen.no > 2000, `enough of each verdict was tried: ${JSON.stringify(seen)}`);
});

test('a typed answer is marked without failing when the card\'s pinyin has no spaces', async () => {
  const { checkTyped, compareTyped } = await import('../public/shared/pinyin.js');
  const card = { hanzi: '你好', pinyin: 'nǐhǎo' }; // one run with two tone marks: its syllables cannot be told apart
  assert.equal(checkTyped('nihao', card), 'near');
  assert.deepEqual(compareTyped('nihao', card), [{ text: 'nihao', mark: null }], 'shown whole, not marked part by part');
  assert.deepEqual(compareTyped('ni', card), [{ text: 'ni', mark: null }]);
  assert.deepEqual(compareTyped('nǐhǎo', card), [{ text: 'nǐhǎo', mark: 'ok' }], 'right is right, even when the pieces cannot be told apart');
});

test('pinyin fits when it has one syllable per character, and empty pinyin never fits', async () => {
  const { pinyinFits } = await import('../lib/dictionary.js');
  assert.equal(pinyinFits('nǐ hǎo', '你好'), true);
  assert.equal(pinyinFits('  hóng ', '红'), true);
  assert.equal(pinyinFits('nǐ', '你好'), false);
  assert.equal(pinyinFits('nǐ hǎo', '你好！'), true, 'punctuation is not a character to pronounce');
  assert.equal(pinyinFits('', '红'), false, 'the old check counted an empty string as one syllable');
  assert.equal(pinyinFits('   ', '红'), false);
  assert.equal(pinyinFits('', ''), false);
});

test('a drafted card falls back to the dictionary when the AI gives no usable pinyin', async () => {
  const { draft, describe, why } = await import('../lib/lookup.js');
  const claude = (data) => async () => ({ ok: true, data: { english: 'red', literal: '', note: '', ...data } });

  const blank = await draft('红', { ask: claude({ pinyin: '' }) });
  assert.equal(blank.pinyin, 'hóng', 'a blank pinyin for a single character is replaced');
  assert.equal(blank.source, 'ai');
  assert.equal(blank.english, 'red');
  assert.equal((await draft('你好', { ask: claude({ pinyin: 'nǐ' }) })).pinyin, 'nǐ hǎo', 'wrong number of syllables');
  assert.equal((await draft('你好', { ask: claude({ pinyin: ' Ní Hǎo ' }) })).pinyin, 'ní hǎo', 'a fitting answer is kept');

  const refused = await draft('你好', { ask: async () => ({ ok: false, reason: 'no credits' }) });
  assert.equal(refused.source, 'dictionary');
  assert.equal(refused.aiError, 'no credits');
  const never = () => { throw new Error('the AI must not be asked'); };
  assert.equal((await draft('你好', { ai: false, ask: never })).source, 'dictionary');
  await assert.rejects(draft('hello', { ask: never }), (e) => e.status === 400);

  assert.equal(describe(' 你好 ').pinyin, 'nǐ hǎo');
  assert.throws(() => describe('hello'), (e) => e.status === 400);
  const offline = await why('好', { ask: async () => ({ ok: false, reason: 'offline' }) });
  assert.equal(offline.source, 'dictionary');
  assert.ok(offline.why.length > 0);
  assert.deepEqual(await why('好', { ask: async () => ({ ok: true, data: { why: ' Woman and child. ' } }) }), { why: 'Woman and child.', source: 'ai' });
});
