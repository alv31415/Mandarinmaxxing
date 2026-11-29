// A small example deck offered to first-time users, so there is something to review straight away.
// The pinyin and English are written out by hand (not auto-filled) so the examples are exactly right.
import { openDb } from './db.js';
import { createNote } from './notes.js';

// Some examples carry tags and some do not, on purpose: a new user sees what tags look like
// and still has untagged cards to practise tagging on.
export const STARTER = [
  ['你好', 'nǐ hǎo', 'Hello', ['greetings']],
  ['谢谢', 'xiè xie', 'Thank you', ['greetings', 'polite']],
  ['不客气', 'bù kè qi', "You're welcome", ['polite']],
  ['不用谢', 'bù yòng xiè', 'No need to thank me', ['polite']],
  ['再见', 'zài jiàn', 'Goodbye', ['greetings']],
  ['中国', 'zhōng guó', 'China'],
  ['中国人', 'zhōng guó rén', 'Chinese person'],
  ['中文', 'zhōng wén', 'Chinese (the language)'],
  ['说', 'shuō', 'to speak; to say'],
  ['我说中文', 'wǒ shuō zhōng wén', 'I speak Chinese'],
  ['老师', 'lǎo shī', 'teacher'],
  ['学生', 'xué sheng', 'student'],
  ['好', 'hǎo', 'good', ['adjectives']],
  ['大', 'dà', 'big', ['adjectives']],
  ['小', 'xiǎo', 'small', ['adjectives']],
  ['西瓜头', 'xī guā tóu', 'Watermelon head'],
];

/** Adds the example cards. Cards that already exist are skipped, so calling it twice is harmless. */
export function addStarterDeck(db = openDb()) {
  let added = 0;
  for (const [hanzi, pinyin, english, tags = []] of STARTER) {
    try { createNote({ hanzi, pinyin, english, tags, source: 'starter' }, db); added++; }
    catch (e) { if (e.status !== 409) throw e; }
  }
  return { added };
}
