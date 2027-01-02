// The Discover page: what to learn next. First the ready-made word lists (ui/wordlists.js), then
// ideas based on your own cards, in two lists: the AI's (connected by meaning) and
// the offline one (built from characters you already know). The AI can be asked directly, with an API key, or
// through any chatbot: copy the prompt there, and paste its answer here.
import { h, fill } from '../ui/dom.js';
import { api } from '../ui/api.js';
import { session, toast, problem, zh, goAdd, withBusy, copyText, plural, hskLevel } from '../ui/common.js';
import { opinionBar } from '../ui/opinion.js';
import { oneAtATime } from '../shared/one-at-a-time.js';
import { latestOnly } from '../shared/latest-only.js';
import { wordLists } from '../ui/wordlists.js';
import { AI_OFF } from '../shared/messages.js';

export async function discoverView(ctx) {
  const box = h('div'), chatbot = h('div');

  // Ideas can be for the whole deck or for one tag ("give me more colours").
  // Arriving from "Suggest more" on the Cards page preselects that tag (?tag=3 in the address).
  // (asked for together with the standard instructions used further down: neither waits for the other)
  const [tags, { standard }] = await Promise.all([api('GET', '/tags'), api('GET', '/suggestions/instructions')]);
  const wanted = Number(ctx.params.get('tag')) || 0;
  const target = !tags.length ? null : h('select', { class: 'scope', title: 'Ideas for the whole deck, or to grow one tag', 'aria-label': 'Ideas for the whole deck, or to grow one tag' },
    h('option', { value: 0 }, 'for the whole deck'),
    tags.map((t) => h('option', { value: t.id, selected: t.id === wanted }, `for “${t.name}”`)));
  const tagId = () => Number(target?.value) || null;
  const askButton = h('button', { class: 'btn primary', onclick: generate }, `Ask ${session.aiName} for ideas`);

  async function generate() {
    const r = await withBusy(askButton, 'Thinking…', async () => {
      await saving; // interests typed just now count too
      return api('POST', '/suggestions/generate', { tagId: tagId() });
    }).catch((e) => ({ ok: false, reason: e.message }));
    if (!r.ok) { problem(r.reason); return; }
    toast(plural(r.added, 'new idea'));
    await draw();
  }

  // ---------- through any chatbot ----------
  async function copyPrompt() {
    const forTag = tagId(); // the answer belongs to the tag chosen now, even if the menu is changed meanwhile
    const prompt = saving.then(() => api('GET', '/suggestions/prompt' + (forTag ? '?tag=' + forTag : ''))).then((r) => r.prompt);
    const copied = await copyText(prompt);
    let text;
    try { text = await prompt; } catch (e) { problem(e.message); return; }
    const answer = h('textarea', { rows: 5, 'aria-label': 'The chatbot’s answer', placeholder: 'Paste the whole answer here' });
    const addButton = h('button', { class: 'btn primary', onclick: paste }, 'Add these ideas');
    async function paste() {
      try {
        const { added } = await withBusy(addButton, 'Reading…', () => api('POST', '/suggestions/paste', { text: answer.value, tagId: forTag }));
        toast(plural(added, 'new idea'));
      } catch (e) { problem(e.message); return; }
      fill(chatbot);
      await draw();
    }
    fill(chatbot, h('div', { class: 'steps' },
      h('p', {}, h('b', {}, copied ? '1. The prompt is copied. ' : '1. Copy the prompt below. '), 'Paste it into any chatbot (ChatGPT, Claude, Gemini…) and send it.'),
      h('details', { open: !copied }, h('summary', { class: 'muted small' }, 'See the prompt (it includes up to 150 of your cards)'),
        h('textarea', { rows: 8, readonly: true, 'aria-label': 'The prompt', value: text, onfocus: (e) => e.target.select() })),
      h('p', {}, h('b', {}, '2. Copy its answer '), 'and paste it here.'),
      answer,
      h('div', { class: 'row mt12' }, addButton, h('button', { class: 'btn', onclick: () => fill(chatbot) }, 'Cancel'))));
  }

  // ---------- what the AI is told about you ----------
  let saving = Promise.resolve(); // the latest save; asking waits for it
  function save(patch) {
    saving = api('PUT', '/settings', patch).then((s) => { session.settings = s; toast('Saved'); }, (e) => problem(e.message));
    return saving;
  }
  const interests = h('textarea', {
    id: 'interests', rows: 2, maxlength: 1000, value: session.settings.interests,
    placeholder: 'For example: food and cooking, internet slang, a trip to Chengdu, talking to my friends’ parents',
    onchange: (e) => save({ interests: e.target.value }),
  });
  const instructions = h('textarea', {
    id: 'instructions', rows: 12, maxlength: 6000, value: session.settings.suggestPrompt || standard,
    // the standard text is stored as '', so that improvements to it in later versions reach you
    onchange: (e) => save({ suggestPrompt: e.target.value.trim() === standard ? '' : e.target.value }),
  });
  const customise = h('details', { class: 'customise' },
    h('summary', {}, 'What are you interested in?'),
    h('label', { for: 'interests' }, 'Suggestions will lean towards these topics.'),
    interests,
    h('details', {},
      h('summary', { class: 'muted small' }, 'Edit the full instructions'),
      h('label', { for: 'instructions' }, 'What makes a good suggestion? Edit this to change what the AI looks for.'),
      instructions,
      h('button', { class: 'btn mt6', onclick: () => { instructions.value = standard; save({ suggestPrompt: '' }); } }, 'Reset')));
  customise.open = Boolean(session.settings.interests);

  // ---------- the lists ----------
  async function addCard(s) {
    try {
      await api('POST', '/notes', {
        hanzi: s.hanzi, pinyin: s.pinyin, english: s.english,
        notes: s.source === 'ai' ? s.reason : '', // keep the AI's explanation on the card
        source: 'suggestion',
        tags: s.tag ? [s.tag] : [],               // an idea requested for a tag joins that tag
      });
    } catch (e) {
      problem(e.message);
      return;
    }
    toast(`Added ${s.hanzi}`);
    await draw();
  }

  async function dismiss(s) {
    await api('POST', '/suggestions/dismiss', { hanzi: s.hanzi });
    await draw();
  }

  const chip = (text, attrs = {}) => h('span', { class: 'chip', ...attrs }, text);
  function suggestion(s) {
    // Until the list is drawn again, an idea just handled is still on screen: a second press on it
    // does nothing. Each idea has its own guard, so you can go on to the next one without waiting.
    const handling = oneAtATime();
    return h('div', { class: 'sugg' },
    h('div', {},
      h('div', {}, zh(s.hanzi, s.pinyin)),
      h('div', {}, s.english),
      h('div', { class: 'reason' }, s.reason),
      h('div', { class: 'row mt6' },
        s.tag ? chip('tag: ' + s.tag, { class: 'chip tag', title: 'Adding this card gives it this tag' }) : null,
        s.relation ? chip(s.relation) : null,
        s.related_to ? chip('↔ ' + s.related_to) : null,
        chip(s.newChars?.length ? `new: ${s.newChars.join(' ')}` : 'no new characters'),
        s.level ? chip('HSK ' + hskLevel(s.level)) : null),
      // An idea from the AI can be judged. A thumb down also dismisses it: the reason is what the AI learns from.
      s.source === 'ai' ? opinionBar({
        kind: 'suggestion', text: `${s.hanzi} (${s.english})`, context: s.reason, question: 'Good idea?',
        onSaved: (verdict) => { if (verdict < 0) handling.run(() => dismiss(s)); },
      }) : null),
    h('div', { class: 'row top' },
      h('button', { class: 'btn', onclick: () => handling.run(() => addCard(s)) }, 'Add'),
      h('button', { class: 'btn quiet', title: 'See how it’s built', onclick: () => goAdd(s.hanzi) }, 'Look'),
      h('button', { class: 'btn quiet', title: 'Do not suggest again', onclick: () => handling.run(() => dismiss(s)) }, 'Dismiss')));
  }

  const beginDraw = latestOnly(); // two ideas handled quickly draw the list twice: only the newer list counts
  async function draw() {
    const stillLatest = beginDraw();
    const d = await api('GET', '/suggestions');
    if (!stillLatest()) return;
    fill(box,
      d.connected.length ? d.connected.map(suggestion) : h('p', { class: 'muted' },
        'Get suggestions based on your cards: opposites, related words and slang. ',
        session.ai ? null
          : session.aiOff ? `${AI_OFF} “Copy prompt” still works with any chatbot.` // a key may well be saved: do not ask for one
            : ['Press “Copy prompt” to use any chatbot, or add an API key in ', h('a', { href: '#/settings/ai' }, 'Settings'), '.']),
      h('h2', {}, 'More words to learn'),
      h('p', { class: 'muted small' },
        'Common words made of characters you know, with at most one new one.'),
      d.offline.map(suggestion));
  }

  const lists = wordLists();
  fill(ctx.page,
    h('h1', {}, 'Discover'),
    h('h2', {}, 'Word lists'),
    lists.el,
    h('h2', {}, 'AI suggestions'),
    h('div', { class: 'row' }, target, session.ai ? askButton : null,
      h('button', { class: 'btn', title: 'Ask any chatbot yourself, without an API key', onclick: copyPrompt }, 'Copy prompt')),
    customise,
    chatbot,
    box);
  await Promise.all([lists.draw(), draw()]);
}
