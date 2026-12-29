// The Texts page: passages you are learning by heart, and the form that turns a pasted block of
// Chinese into one card per line. What a text is, and what saving one creates, is explained at
// the top of lib/texts.js.
import { h, fill } from '../ui/dom.js';
import { api } from '../ui/api.js';
import { session, toast, zh, plural, withBusy, dayLabel } from '../ui/common.js';
import { oneSentencePerLine, linesOf } from '../shared/text-split.js';
import { latestOnly } from '../shared/latest-only.js';

export async function textsView(ctx) {
  const texts = await api('GET', '/texts');

  // ---------- the form ----------
  const title = h('input', { type: 'text', placeholder: 'Title, for example 静夜思 or “Ordering food”' });
  const body = h('textarea', { rows: 8, class: 'zh passage', placeholder: 'Paste the Chinese text here' });
  const previewBox = h('div');
  const lineCount = h('span', { class: 'muted small' });
  let lines = null;                 // the previewed lines, once "Preview" was pressed
  const beginPreview = latestOnly(); // a preview that arrives after the text was edited again is dropped

  // Each line of the box becomes one card, so the box itself is where you adjust the split:
  // press Enter to cut a line in two, Backspace to join two.
  const onEdit = () => {
    beginPreview();
    lines = null;
    fill(previewBox);
    const n = linesOf(body.value).length;
    lineCount.textContent = n ? `${plural(n, 'line')}: each becomes a card` : '';
  };
  const splitSentences = () => { body.value = oneSentencePerLine(body.value); onEdit(); };

  async function preview(ai) {
    const stillLatest = beginPreview();
    const r = await api('POST', '/texts/preview', { title: title.value, text: body.value, ai });
    if (!stillLatest()) return;
    if (r.aiError) toast(r.aiError + ' Showing the dictionary’s version.');
    lines = r.lines.map((line) => ({ ...line, input: h('input', { type: 'text', value: line.english, placeholder: 'English' }) }));
    drawPreview(r.missing);
  }

  function drawPreview(missing) {
    const guessed = lines.filter((l) => l.guessed).length;
    const row = (line, i) => h('div', { class: 'line' },
      h('span', { class: 'n' }, i + 1),
      h('div', {},
        zh(line.hanzi, line.pinyin),
        line.noteId ? h('div', { class: 'muted small' }, line.english, ' ', h('span', { class: 'chip' }, 'already a card')) : line.input));
    fill(previewBox,
      h('h2', {}, 'Preview'),
      guessed ? h('p', { class: 'muted small' },
        `${plural(guessed, 'translation')} below ${guessed === 1 ? 'is' : 'are'} word-by-word from the dictionary. `,
        session.ai ? `Ask ${session.aiName} for proper ones, or type your own.` : 'Type your own where it reads badly; you can also fix them later on each card.') : null,
      lines.map(row),
      missing.length ? h('p', { class: 'muted small mt16' },
        `${plural(missing.length, 'word')} in this text ${missing.length === 1 ? 'is' : 'are'} not in your cards yet. You can add them from the text’s page after saving.`) : null,
      h('div', { class: 'row mt16' },
        h('button', { class: 'btn primary', onclick: save }, 'Save text and make cards'),
        session.ai ? h('button', { class: 'btn', onclick: (e) => withBusy(e.target, `Asking ${session.aiName}…`, () => preview(true)) }, `Translate with ${session.aiName}`) : null));
  }

  let saving = false;
  async function save() {
    if (saving || !lines) return;
    saving = true;
    try {
      const r = await api('POST', '/texts', {
        title: title.value,
        lines: lines.map((l) => ({ hanzi: l.hanzi, pinyin: l.pinyin, english: l.noteId ? l.english : l.input.value })),
      });
      toast(`Saved: ${plural(r.created, 'new card')}`);
      // `saving` stays on: the text is saved, and a second press must not save it again.
      // You are taken to the new text, unless you went to another page while it was being saved.
      if (ctx.isCurrent()) location.hash = '#/text/' + r.id;
    } catch (e) {
      toast(e.message); // e.g. "Give the text a title."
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
    h('p', { class: 'muted' }, 'Learn a passage by heart: a poem, a song, a dialogue. Each line becomes a card, and “what comes next” cards link the lines together.'),
    texts.length ? h('div', { class: 'list' }, texts.map(item)) : null,

    h('h2', {}, 'New text'),
    h('div', { class: 'cardform' },
      h('label', {}, 'Title (also becomes the tag of its cards)'), title,
      h('label', {}, 'Text: one card per line'), body,
      h('div', { class: 'row spread mt12' },
        h('div', { class: 'row' },
          h('button', { class: 'btn', onclick: splitSentences, title: 'Start a new line after each 。！？；' }, 'One sentence per line'),
          h('button', { class: 'btn primary', onclick: (e) => withBusy(e.target, 'Looking up…', () => preview(false)) }, 'Preview')),
        lineCount)),
    previewBox);
}
