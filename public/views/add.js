// The Add page: type Chinese, watch the breakdown appear, save it as a card.
// The form itself lives in ui/card-form.js, because the side panel shows the same one.
import { h, fill } from '../ui/dom.js';
import { treeView } from '../ui/tree.js';
import { cardForm } from '../ui/card-form.js';

export async function addView(ctx) {
  const treeBox = h('div');
  const form = await cardForm({
    autofocus: true,
    text: ctx.params.get('text') || '', // filled in when arriving from "Look" on the Discover page
    onBreakdown: (tree) => {
      if (tree) fill(treeBox, h('h2', {}, 'Breakdown'), treeView(tree));
      else fill(treeBox);
    },
  });
  // A card added or deleted in the side panel changes which parts of the breakdown count as "already yours".
  ctx.onDeckChanged(form.refresh);

  fill(ctx.page,
    h('h1', {}, 'Add a phrase'),
    h('p', { class: 'muted' }, 'Type or paste Chinese. You will see what it is made of and which parts you already know.'),
    form.el,
    treeBox);
}
