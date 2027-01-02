// The Texts page: passages you are learning by heart, and the form that turns a pasted block of
// Chinese into one card per line. What a text is, and what saving one creates, is explained at
// the top of lib/texts.js.
import { h, fill } from '../ui/dom.js';
import { api } from '../ui/api.js';
import { session, toast, problem, zh, plural, withBusy, dayLabel, askAi, labelled } from '../ui/common.js';
import { oneSentencePerLine, linesOf } from '../shared/text-split.js';
import { latestOnly } from '../shared/latest-only.js';
import { keptTranslations } from '../shared/kept-translations.js';
import { cardKey } from '../shared/pinyin.js';
import { IN_YOUR_CARDS } from '../shared/messages.js';

export async function textsView(ctx) {
  const texts = await api('GET', '/texts');

  // ---------- the form ----------
  const title = h('input', { type: 'text', placeholder: 'Title, for example 静夜思 or “Ordering food”' });
  const body = h('textarea', { rows: 8, class: 'zh passage', lang: 'zh-Hans', placeholder: 'Paste the Chinese text here' });
  const previewBox = h('div');
  const lineCount = h('span', { class: 'muted small' });
  let lines = null;                 // the previewed lines, once "Preview" was pressed
  const beginPreview = latestOnly(); // a preview that arrives after the text was edited again is dropped

  // The translations of the lines previewed so far, yours and the AI's, so that they outlive a change of the text.
  const kept = keptTranslations();
  const remember = () => kept.remember((lines || []).filter((line) => !line.noteId).map((line) => {
    const now = line.input.value.trim(), untouched = now === line.english;
    return {
      key: cardKey(line.hanzi),
      text: untouched && line.guessed ? '' : now,          // the dictionary's guess is made afresh each time
      mine: !untouched || line.yours === line.english,     // a box you left alone still counts as yours if what is in it is yours
      hanzi: line.hanzi, pinyin: line.pinyin,              // the AI reads a line's pinyin too, so that is kept with its translation
    };
  }));

  // Each line of the box becomes one card, so the box itself is where you adjust the split:
  // press Enter to cut a line in two, Backspace to join two.
  const onEdit = () => {
    beginPreview();
    remember();
    lines = null;
    const now = linesOf(body.value), n = now.length;
    fill(previewBox, kept.forLines(now.map(cardKey)).some(Boolean) ? h('p', { class: 'muted small' }, 'Press Preview to see your translations again.') : null);
    lineCount.textContent = n ? `${plural(n, 'line')}: each becomes a card` : '';
  };
  const splitSentences = () => { body.value = oneSentencePerLine(body.value); onEdit(); };

  // What was on screen right after the AI last answered: the title, the text and every box. While it is
  // still exactly that, asking the AI again would be the same question about the same lines, and
  // a second, paid request (a line the AI corrected no longer counts as typed by you, so the
  // request would not even match the saved answer). So nothing is sent until something is edited.
  let answered = null;
  const onScreen = () => JSON.stringify([title.value, body.value, (lines || []).map((line) => (line.noteId ? '' : line.input.value))]);

  async function preview(ai) {
    if (ai && lines && answered === onScreen()) {
      toast(`Nothing has changed since ${session.aiName} answered. Edit a translation to ask again.`);
      return;
    }
    const stillLatest = beginPreview();
    const sent = (lines || []).map((line) => line.input.value), sentTitle = title.value;
    // Each line gets back the translation it had. Yours are sent along, so that the AI sees them and the server
    // leaves them alone (previewText in lib/texts.js). The AI's own are put back below, where it gives no new one.
    remember();
    const had = kept.forLines(linesOf(body.value).map(cardKey));
    const r = await api('POST', '/texts/preview', { title: sentTitle, text: body.value, ai, typed: had.map((t) => (t?.mine ? t.text : '')) });
    if (!stillLatest()) return;
    // The AI takes a while, and the boxes stay open meanwhile. What you typed in one since is yours, and newer than the
    // answer, so it stays. The boxes are drawn again below, so the cursor is put back where it was too.
    const since = (lines || []).map((line, i) => (line.input.value !== sent[i] ? line.input.value : null));
    const typingIn = (lines || []).findIndex((line) => line.input === document.activeElement);
    const cursor = typingIn < 0 ? null : [lines[typingIn].input.selectionStart, lines[typingIn].input.selectionEnd];
    lines = r.lines.map((fromServer, i) => {
      const restored = fromServer.guessed && had[i] ? { ...fromServer, english: had[i].text, guessed: false } : fromServer;
      // The pinyin a line had stays with it, whoever wrote its English: the AI may have read a character better
      // than the dictionary does (得 as děi), and changing the English does not change how the Chinese is said.
      // Only for a line that reads exactly as it did, since pinyin is written with the line's punctuation, and
      // not when the AI has just answered, because then the server's pinyin is the AI's newest.
      const keepPinyin = had[i] && !fromServer.noteId && had[i].hanzi === fromServer.hanzi && !(ai && !r.aiError);
      const line = keepPinyin ? { ...restored, pinyin: had[i].pinyin } : restored;
      const newer = since[i] ?? null;
      // no verdict on a line you have changed since: it would be about your earlier wording
      return { ...line, verdict: newer === null ? line.verdict : null, input: h('input', { type: 'text', value: newer ?? line.english, 'aria-label': 'English for this line', placeholder: 'English' }) };
    });
    if (r.aiError) problem(r.aiError + (lines.some((l) => !l.guessed && !l.noteId) ? ' The translations you had are kept; the rest is the dictionary’s version.' : ' Showing the dictionary’s version.'));
    const same = lines.filter((l) => l.verdict === 'kept').length, changed = lines.filter((l) => l.verdict === 'changed').length;
    if (same || changed) toast(`${session.aiName} kept ${same} of your ${plural(same + changed, 'translation')} and changed ${changed}${changed ? ': see the notes under those lines' : ''}.`);
    const changedSince = title.value !== sentTitle || since.some((text) => text !== null); // the AI has not seen that
    if (ai && !r.aiError && !changedSince) answered = onScreen();
    drawPreview(r.missing);
    if (cursor && !lines[typingIn].noteId) { lines[typingIn].input.focus(); lines[typingIn].input.setSelectionRange(...cursor); }
  }

  /** Under a line you translated yourself, after the AI saw it: what the AI did with your wording, and a way back to it. */
  function verdictNote(line) {
    if (line.verdict === 'kept') return h('div', { class: 'muted small line-note' }, `✓ ${session.aiName} kept your translation`);
    if (line.verdict !== 'changed') return null;
    const note = h('div', { class: 'muted small line-note' },
      h('b', {}, `${session.aiName} changed your translation`), line.why ? `: ${line.why}` : '.',
      h('br'), `You wrote: “${line.yours}” `,
      h('button', { type: 'button', class: 'btn quiet small', onclick: () => { line.input.value = line.yours; fill(note, 'Back to your own wording.'); } }, 'Use mine'));
    return note;
  }

  function drawPreview(missing) {
    const guessed = lines.filter((l) => l.guessed).length;
    const row = (line, i) => h('div', { class: 'line' },
      h('span', { class: 'n' }, i + 1),
      h('div', {},
        zh(line.hanzi, line.pinyin),
        line.noteId ? h('div', { class: 'muted small' }, line.english, ' ', h('span', { class: 'chip' }, IN_YOUR_CARDS)) : [line.input, verdictNote(line)]));
    fill(previewBox,
      h('h2', {}, 'Preview'),
      guessed ? h('p', { class: 'muted small' },
        `${plural(guessed, 'translation')} below ${guessed === 1 ? 'is' : 'are'} word-for-word from the dictionary. `,
        session.ai ? `Edit any that sound wrong, or ask ${session.aiName} to translate.` : 'Edit any that sound wrong.') : null,
      lines.map(row),
      missing.length ? h('p', { class: 'muted small mt16' },
        `${plural(missing.length, 'word')} in this text ${missing.length === 1 ? 'isn’t' : 'aren’t'} in your cards yet. You can add ${missing.length === 1 ? 'it' : 'them'} after saving.`) : null,
      session.ai ? h('p', { class: 'muted small mt16' },
        `${session.aiName} will also check the translations you’ve typed. If it changes one, you can switch back to yours.`) : null,
      h('div', { class: 'row mt16' },
        h('button', { class: 'btn primary', onclick: save }, 'Save text and make cards'),
        session.ai ? h('button', { class: 'btn', onclick: (e) => askAi(e.target, () => preview(true)) }, `Translate with ${session.aiName}`) : null));
  }

  let saving = false;
  async function save() {
    if (saving || !lines) return;
    saving = true;
    try {
      const r = await api('POST', '/texts', {
        title: title.value,
        // guessed: the box still holds the dictionary's word-by-word version, untouched, so the card is marked as one to check
        lines: lines.map((l) => ({
          hanzi: l.hanzi, pinyin: l.pinyin, english: l.noteId ? l.english : l.input.value,
          guessed: !l.noteId && l.guessed === true && l.input.value.trim() === l.english.trim(),
        })),
      });
      toast(`Saved: ${plural(r.created, 'new card')}`);
      // `saving` stays on: the text is saved, and a second press must not save it again.
      // You are taken to the new text, unless you went to another page while it was being saved.
      if (ctx.isCurrent()) location.hash = '#/text/' + r.id;
    } catch (e) {
      problem(e.message); // e.g. "Give the text a title."
      saving = false;
    }
  }

  body.addEventListener('input', onEdit);

  // ---------- the page ----------
  const item = (t) => h('a', { class: 'item', href: '#/text/' + t.id },
    h('div', { class: 'zh' }, t.title),
    h('div', { class: 'mid' }, plural(t.lines, 'line')),
    h('div', { class: 'row end' },
      h('span', { class: 'chip', 'data-tip': 'Lines you can continue from the ones before' }, `${t.linked} / ${t.lines} linked`),
      h('span', { class: 'chip' }, dayLabel(t.created_at))));

  fill(ctx.page,
    h('h1', {}, 'Texts'),
    h('p', { class: 'muted' }, 'Learn a poem, song or dialogue by heart. Each line becomes a card, and “what comes next” cards link the lines together.'),
    texts.length ? h('div', { class: 'list' }, texts.map(item)) : null,

    h('h2', {}, 'New text'),
    h('div', { class: 'cardform' },
      labelled('Title (also becomes the tag of its cards)', title),
      labelled('Text: one card per line', body),
      h('div', { class: 'row spread mt12' },
        h('div', { class: 'row' },
          h('button', { class: 'btn', onclick: splitSentences, title: 'Start a new line after each 。！？；' }, 'One sentence per line'),
          h('button', { class: 'btn primary', onclick: (e) => withBusy(e.target, 'Looking up…', () => preview(false)) }, 'Preview')),
        lineCount)),
    previewBox);
}
