// A page with a menu down its side: Settings and Help. The menu lists the page's groups, and the chosen group is
// shown beside it. Each group has an address of its own (#/settings/ai, #/help/keys), so the back button and a
// reload keep your place, and another page can link straight to a group.
import { h } from './dom.js';

/**
 * Which group to show: the one the address asks for, or the first when it asks for none (or for one that does not exist).
 *   groups  [['study', 'Studying'], ['cards', 'Cards'], …]: each group's name in the address, and its name on screen
 *   asked   the part of the address after the page: 'cards' for #/settings/cards
 */
export const groupOf = (groups, asked) => (groups.some(([id]) => id === asked) ? asked : groups[0][0]);

/**
 * The menu, and beside it the chosen group under its name.
 *   address  the page's own address: '#/settings' makes the links #/settings/study, #/settings/cards, …
 *   label    what a screen reader calls the menu
 *   group    the group being shown (see groupOf)
 *   pane     what that group holds
 */
export function sideMenu({ address, label, groups, group, pane }) {
  return h('div', { class: 'sided' },
    // the menu: ordinary links, so the keyboard, the back button and "open in a new tab" all work
    h('nav', { class: 'side', 'aria-label': label },
      groups.map(([id, name]) => h('a', { href: `${address}/${id}`, class: id === group ? 'on' : '', 'aria-current': id === group ? 'page' : null }, name))),
    h('div', { class: 'pane' },
      h('h2', {}, groups.find(([id]) => id === group)[1]),
      pane));
}
