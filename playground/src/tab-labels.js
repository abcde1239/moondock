import { tabName } from './fixtures.js';
import { tabMeta } from './metadata.js';

export function tabDisplayName(state, id) {
  const { title } = tabMeta(state, id);
  return title.trim() ? title : tabName(id);
}

export function tabIdentity(state, id) {
  const name = tabDisplayName(state, id);
  return name === id ? id : `${name}（ID: ${id}）`;
}
