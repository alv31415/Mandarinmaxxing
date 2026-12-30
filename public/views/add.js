// The Add page: type Chinese, watch the breakdown appear, save it as a card.
// The form itself lives in ui/card-form.js, because the side panel shows the same one.
// Below it: many cards at once from a file (ui/card-file.js).
import { h, fill } from '../ui/dom.js';
import { session } from '../ui/common.js';
import { treeView } from '../ui/tree.js';
import { newTreeState } from '../shared/tree-depth.js';
import { cardForm } from '../ui/card-form.js';
import { cardFile } from '../ui/card-file.js';
import { api } from '../ui/api.js';

export async function addView(ctx) {
  const treeBox = h('div');
  let shownText = null, treeState = null; // the text the breakdown is for, and how far it is opened
  const form = await cardForm({
    autofocus: true,
    text: ctx.params.get('text') || '', // filled in when arriving from "Look" on the Discover page
    onBreakdown: (tree) => {
      if (!tree) { fill(treeBox); return; }
      // Keep what you opened by hand while the text stays the same (the tree is drawn again after
      // a card is added from the side panel); new text starts again from the setting.
      if (tree.text !== shownText) {
        shownText = tree.text;
        treeState = newTreeState(session.settings.breakdownDepth);
      }
      fill(treeBox, h('h2', {}, 'Breakdown'), treeView(tree, treeState));
    },
  });
  // A card added or deleted in the side panel changes which parts of the breakdown count as "already yours".
  ctx.onDeckChanged(form.refresh);

  fill(ctx.page,
    h('h1', {}, 'Add a phrase'),
    h('p', { class: 'muted' }, 'Type or paste Chinese. You will see what it is made of and which parts you already know.'),
    form.el,
    treeBox,
    cardFile(await api('GET', '/tags')));
}
