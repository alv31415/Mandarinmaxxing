// Saying Chinese out loud. Nothing is recorded or stored: the browser hands the characters to the
// speech voice that comes with the computer (on a Mac, "Tingting"), which makes the sound on the
// spot. It works offline and costs nothing.
//
// Every sound in the app goes through speak(). To switch to recorded audio one day, this is the
// only file that has to change.
import { h } from './dom.js';

const synth = typeof speechSynthesis === 'undefined' ? null : speechSynthesis;

/** False in the rare browser that cannot speak; the play buttons are then left out. */
export const canSpeak = () => Boolean(synth);

// A Mac lists a dozen mainland-Chinese voices, several of them joke voices. These are the plain,
// clear ones, best first. If none is installed the browser picks its own voice for Chinese.
const PREFERRED = [/tingting|婷婷/i, /google.*普通话/i, /lili|yu-?shu|xiaoxiao|huihui/i];
function bestVoice() {
  const chinese = synth.getVoices().filter((v) => /^zh[-_](cn|hans)/i.test(v.lang));
  for (const name of PREFERRED) {
    const voice = chinese.find((v) => name.test(v.name));
    if (voice) return voice;
  }
  return null;
}

/**
 * Says `text` in Mandarin, cutting off anything still being said.
 * A browser refuses to make sound on a page you have not clicked or typed on yet; in that case
 * nothing happens, and the play button works as soon as you press it.
 */
export function speak(text, { slow = false } = {}) {
  if (!synth || !text) return;
  synth.cancel();
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.lang = 'zh-CN';
  const voice = bestVoice();
  if (voice) utterance.voice = voice;
  utterance.rate = slow ? 0.6 : 0.9; // a little under normal speed: easier to catch the tones
  synth.speak(utterance);
}

/** Stops whatever is being said (when leaving a page, say). */
export const hush = () => synth?.cancel();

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
