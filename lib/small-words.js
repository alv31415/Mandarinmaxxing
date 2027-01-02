// What the small words of Chinese mean to a learner, written by hand.
//
// Why this exists. The reference data describes each of these well for a reader who already knows
// Chinese, and badly for one who is learning it. The character table gives the oldest meaning
// first (的: "aim, goal"; 和: "harmony, peace"; 离: "rare beast"), and the dictionary lists every
// use it has on record (把: "to hold; to grasp; to hold a baby in position to..."). In a sentence
// these words nearly always do one plain job, and that job is what is written here.
//
// When it applies. Only when the word stands by itself: as a card, or as a word of a sentence.
// A character inside a longer word keeps its meaning as a character (的 in 目的 is "aim", and 得
// in 得到 is "to get"), which is what the breakdown tree shows there.
//
// How an entry is written.
//   - A plain string is the meaning whatever the reading.
//   - A character read in several ways has one meaning per reading: 得 is "de" after a verb,
//     "děi" for "must" and "dé" for "to get". The reading comes from the card's own pinyin when
//     there is one, otherwise from the dictionary's usual reading (see lookupWord()).
//     A reading not listed here falls back to the reference data.
//   - The part before the first ";" or "," is what stands for the word in a word-by-word draft
//     (我的书 -> "I · 's · book"), so it is kept short.
//   - At most 60 characters, the width the breakdown tree and the side panel are made for.
//
// To change a meaning or add a word, edit this table; test/smallwords.test.js checks the rules above.

import { pinyinRuns, numericToMarks, toneOf, toneless } from '../public/shared/pinyin.js';

export const SMALL_WORDS = {
  // ----- particles: words that mark grammar and have no translation of their own -----
  的: { de: "'s; links a description to the noun after it" },
  了: { le: '(done); marks a finished action or a new situation', liǎo: 'to finish; with 得 or 不: can or cannot manage' },
  着: { zhe: '-ing; marks a state or action that is going on', zháo: 'to touch; after a verb: managed to (睡着)' },
  过: { guò: 'to pass; to spend (time); after a verb: have done before', guo: '(before); after a verb: have done at some time' },
  得: { de: '(how well); links a verb to how it is done (说得好)', děi: 'must; have to', dé: 'to get; to obtain' },
  地: { de: '-ly; links a manner to the verb after it', dì: 'ground; land; place' },
  吗: { ma: '?; turns a statement into a yes/no question' },
  呢: { ne: 'and …?; asks the question back, or marks something going on' },
  吧: { ba: "let's; suggests, or guesses: …, right?" },
  把: { bǎ: '(object next); puts the object before the verb' },
  被: { bèi: 'by; marks the passive (被他吃了: eaten by him)' },

  // ----- small adverbs -----
  就: { jiù: 'then; right away; just; exactly' },
  才: { cái: 'only then; not until; only; just' },
  都: { dōu: 'all; both; even; already', dū: 'capital city' },
  还: { hái: 'still; also; even more', huán: 'to give back; to return (something)' },
  // ----- two everyday characters whose readings mean different things, and get one line between them in the data -----
  长: { cháng: 'long; length', zhǎng: 'to grow; chief; elder' },
  干: { gàn: 'to do; to work', gān: 'dry' },
  再: { zài: 'again; then (after that); more' },
  太: { tài: 'too; extremely' },
  没: { méi: 'not; did not; not have', mò: 'to sink; to cover over' },
  更: { gèng: 'even more; more', gēng: 'to change; to replace' },
  别: { bié: "don't; other" },
  刚: { gāng: 'just now; just; barely' },
  正: { zhèng: 'just; right now (正在); straight; correct' },
  挺: { tǐng: 'quite; rather (挺好: quite good)' },
  越: { yuè: 'the more (越…越…); to go beyond' },
  却: { què: 'but; yet (against what you would expect)' },
  便: { biàn: 'then (formal 就); convenient' },
  只: { zhī: 'measure word for animals; read zhǐ: only', zhǐ: 'only; just' },

  // ----- words that link: prepositions and conjunctions -----
  在: { zài: 'at; in; to be at; before a verb: in the middle of' },
  和: { hé: 'and; with' },
  跟: { gēn: 'with; and; to follow' },
  给: { gěi: 'to give; for; to (someone)' },
  对: { duì: 'right; correct; to; towards; about' },
  到: { dào: 'to arrive; to; until; after a verb: managed to (看到)' },
  往: { wǎng: 'towards; to (a direction)' },
  比: { bǐ: 'than; to compare' },
  离: { lí: 'away from; from; to leave' },
  为: { wèi: 'for; because of', wéi: 'to be; to act as; to do' },
  由: { yóu: 'by; from; up to (someone)' },
  连: { lián: 'even (连…都); to connect; in a row' },
  像: { xiàng: 'to be like; to look like; such as; picture' },
  但: { dàn: 'but; however' },
  将: { jiāng: 'will; about to; formal 把' },
  等: { děng: 'to wait; and so on; etc.' },
  里: { lǐ: 'in; inside' },
  中: { zhōng: 'middle; in; among; China (中文)', zhòng: 'to hit (a target); to be hit by' },

  // ----- verbs that help another verb, or follow one to give its direction -----
  会: { huì: 'can (know how to); will; meeting' },
  要: { yào: 'to want; to need; will; going to' },
  想: { xiǎng: 'to want to; to think; to miss' },
  让: { ràng: 'to let; to make (someone do); to give way' },
  叫: { jiào: 'to be called; to call; to shout; to tell (someone to)' },
  去: { qù: 'to go; after a verb: away from here' },
  来: { lái: 'to come; after a verb: towards here' },

  // ----- pronouns and counting -----
  他: { tā: 'he; him' },
  个: { gè: 'measure word; the general one (一个人: one person)' },
  些: { xiē: 'some; a few (一些, 这些)' },
  几: { jǐ: 'how many; a few', jī: 'small table; almost (几乎)' },
  第: { dì: '-th; makes a number an ordinal (第一: first)' },
  位: { wèi: 'polite measure word for people; position; seat' },
  本: { běn: 'measure word for books; root; this (本人)' },
  张: { zhāng: 'sheet; measure word for flat things (paper, tables)' },
  条: { tiáo: 'strip; measure word for long thin things (roads, fish)' },
  次: { cì: 'time (一次: once); next; second-rate' },
  遍: { biàn: 'time through; as in 再说一遍: say it once more' },
  点: { diǎn: "a little (一点); o'clock; dot; to order (food)" },
  种: { zhǒng: 'kind; sort; seed', zhòng: 'to plant' },

  // ----- words of two or three characters whose dictionary entry misleads -----
  一下: 'a bit; briefly (after a verb: 看一下)',
  一点儿: 'a little; a bit',
  差点儿: 'almost; nearly',
  一直: 'all along; always; straight on',
  一起: 'together',
  一边: 'while (一边…一边…); one side',
  还是: 'or (in a question); still; had better',
  还有: 'and also; there is still',
  不过: 'but; however; only',
  不是: 'is not; no',
  不管: 'no matter; whatever, whoever, however',
  不然: 'otherwise; or else',
  不得了: 'terrible; extremely (after 得)',
  没有: 'not have; there is no; did not',
  只有: 'only; only if (只有…才)',
  有的: 'some (有的人: some people)',
  别的: 'other; else',
  当然: 'of course',
  这么: 'so; this (much); like this',
  那么: 'so; that (much); then',
  那样: 'like that; that kind',
  多么: 'how …!; what a …!',
  怎么样: 'how?; how about it?',
  起来: 'to get up; after a verb: up, or start to',
  出来: 'to come out; after a verb: out',
  下去: 'to go down; after a verb: keep on',
  关于: 'about; regarding',
  由于: 'because of; due to',
  尽管: 'even though; feel free to',
  而是: 'but rather (不是…而是…)',
  就要: 'about to; going to (就要…了)',
  快要: 'about to; nearly (快要…了)',
  另外: 'besides; another; other',
  比较: 'rather; fairly; to compare',
  特别: 'especially; special',
  大概: 'probably; roughly',
  到底: 'after all; (in a question) really; to the end',
  难道: 'surely not …?; a question that expects the answer no',
  千万: "be sure to; with 别: whatever you do, don't; ten million",
  根本: 'at all (with 不 or 没); basic; root',
  曾经: 'once; at some time before',
  从来: 'ever; always (从来不: never)',
  好像: 'to seem; as if; like',
  恐怕: "I'm afraid (that); probably",
  愿意: 'to be willing; to want to',
  能够: 'can; to be able to',
  左右: 'about; or so (after a number); left and right',
  算了: 'forget it; never mind',
};

/**
 * The learner's meaning of `word` standing by itself, or undefined when it is not in the table.
 * `pinyin` is how it is read here ("de"), with or without capitals; a word of several characters
 * needs none. A character answers only for a reading it lists: 得 read "dé" on a card is "to
 * get", and read some way the table does not know it is left to the reference data.
 */
export function smallWord(word, pinyin = '') {
  const entry = SMALL_WORDS[word];
  if (!entry || typeof entry === 'string') return entry;
  // The reading as the table writes it. Pinyin in a sentence comes typed in many ways: with a tone number
  // ("ba3"), with the punctuation stuck to it ("ma?"), with capitals. pinyinRuns() keeps the syllable only.
  const said = numericToMarks(pinyinRuns(String(pinyin))[0] ?? '').normalize('NFC');
  if (entry[said]) return entry[said];
  // Written without a tone, as these small words often are ("ge" for gè, "qu" for qù): it is the listed
  // reading with those letters, if there is just one. A reading with some other tone is not guessed at.
  if (toneOf(said) !== 5) return undefined;
  const alike = Object.keys(entry).filter((reading) => toneless(reading) === said);
  return alike.length === 1 ? entry[alike[0]] : undefined;
}

/** Every reading of `word` the table has a meaning for: [{ pinyin, meaning }], empty when it has none. */
export function smallWordReadings(word) {
  const entry = SMALL_WORDS[word];
  if (!entry) return [];
  return typeof entry === 'string' ? [{ pinyin: '', meaning: entry }] : Object.entries(entry).map(([pinyin, meaning]) => ({ pinyin, meaning }));
}
