// Saying Chinese out loud. Nothing is recorded or stored: the browser hands the characters to the
// speech voice that comes with the computer (on a Mac, "Tingting"), which makes the sound on the
// spot. It works offline and costs nothing.
//
// Every sound in the app goes through speak(). To switch to recorded audio one day, this is the
// only file that has to change.
import { h } from './dom.js';
import { problem } from './common.js';
import { NO_VOICE } from '../shared/messages.js';

const synth = typeof speechSynthesis === 'undefined' ? null : speechSynthesis;
synth?.getVoices(); // some browsers only start loading their voices when first asked
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let turn = 0; // goes up with every speak() and hush(), so that a voice found late does not speak over a newer request

/** False in the rare browser that cannot speak; the play buttons are then left out. */
export const canSpeak = () => Boolean(synth);

// A Mac lists a dozen mainland-Chinese voices, several of them joke voices. These are the plain,
// clear ones, best first. Without one of those, any other Mandarin voice is used: of the mainland
// first, then of Taiwan. Cantonese (zh-HK) is another language, so it is never used.
const PREFERRED = [/tingting|婷婷/i, /google.*普通话/i, /lili|yu-?shu|xiaoxiao|huihui/i];
function bestVoice() {
  const voices = synth.getVoices().map((v) => ({ voice: v, lang: v.lang.replace('_', '-').toLowerCase() }));
  const mainland = voices.filter((v) => /^zh-(cn|hans)/.test(v.lang)).map((v) => v.voice);
  for (const name of PREFERRED) {
    const voice = mainland.find((v) => name.test(v.name));
    if (voice) return voice;
  }
  return mainland[0] ?? voices.find((v) => /^zh-tw/.test(v.lang) || v.lang === 'zh')?.voice ?? null;
}

/** The Mandarin voice of this computer, or null when it has none. Waits a moment for it: the list of voices can arrive late. */
async function findVoice() {
  for (let i = 0; i < 10 && !synth.getVoices().length; i++) await wait(100);
  return bestVoice();
}

/** Can this computer say Chinese at all? (A browser that can speak, and a Mandarin voice for it to use.) */
export const hasVoice = async () => Boolean(synth) && Boolean(await findVoice());

let told = false; // you know that there is no voice, until the page is loaded again

/**
 * Says `text` in Mandarin, cutting off anything still being said. Resolves with whether it was said.
 *   auto   true when the app speaks by itself, not because you pressed something. If this computer has no voice,
 *          you are then told once, not at every card; a button you press always says so.
 * A browser refuses to make sound on a page you have not clicked or typed on yet; in that case
 * nothing happens, and the play button works as soon as you press it.
 * With no Chinese voice on the computer, nothing is said and a message says why: better silent
 * than Chinese read out by an English voice.
 */
export async function speak(text, { slow = false, auto = false } = {}) {
  if (!synth || !text) return false;
  synth.cancel();
  const mine = ++turn;
  const voice = await findVoice();
  if (mine !== turn) return false; // something else was asked for meanwhile
  if (!voice) {
    if (!auto || !told) problem(NO_VOICE);
    told = true;
    return false;
  }
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.voice = voice;
  utterance.lang = voice.lang;
  utterance.rate = slow ? 0.6 : 0.9; // a little under normal speed: easier to catch the tones
  synth.speak(utterance);
  return true;
}

/** Stops whatever is being said (when leaving a page, say). */
export const hush = () => { turn++; synth?.cancel(); };

/**
 * A small play button for `text`. Shift-click says it slowly. `shortcut` draws a key next to it.
 * Returns null where speech is unavailable, which h() and fill() skip.
 */
export function speakButton(text, { label = '', shortcut = '', cls = '' } = {}) {
  if (!canSpeak()) return null;
  return h('button', {
    class: `btn quiet speak ${cls}`, title: 'Hear it (shift-click: slowly)', 'aria-label': 'Hear it',
    onclick: (e) => { e.stopPropagation(); speak(text, { slow: e.shiftKey }); },
  }, '🔊', label ? ' ' + label : '', shortcut ? h('kbd', {}, shortcut) : null);
}
