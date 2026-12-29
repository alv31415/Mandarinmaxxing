// Putting "what this word does here" into a breakdown tree. Pure, so the tests can check it.

/**
 * Replaces the dictionary gloss of each word of a phrase tree with its role in this sentence
 * (from sentenceNotes in lib/grammar.js), so that 得 reads "links the verb to how it is done"
 * and not "to obtain". Nothing is changed unless the words match the tree one for one.
 * Returns true if the tree was changed.
 */
export function applyRoles(tree, words) {
  if (tree?.type !== 'phrase' || !words?.length) return false;
  const nodes = tree.children;
  if (nodes.length !== words.length || !nodes.every((n, i) => n.text === words[i].text)) return false;
  nodes.forEach((node, i) => {
    if (words[i].role) node.gloss = words[i].role;
  });
  return true;
}

/**
 * The tree with the roles written into it, or null if they cannot be made to fit.
 * The AI may have cut the sentence into words differently from the tree on screen. The server has
 * saved the AI's cut, so asking for the tree again (fetchTree, which may resolve with nothing)
 * gives one the roles fit. Both pages that show a breakdown with roles use this.
 */
export async function treeWithRoles(tree, words, fetchTree) {
  if (applyRoles(tree, words)) return tree;
  const fresh = await fetchTree();
  return fresh && applyRoles(fresh, words) ? fresh : null;
}
