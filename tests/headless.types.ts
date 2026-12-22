import { createWorkspace } from '../packages/web/index.js';
import { dispatch } from '../playground/engine.js';
const workspace = createWorkspace({ dispatch });
workspace.registerPanel('text', { mount() {} });
workspace.addPanel({ component: 'text', id: 'a' });
workspace.subscribe(event => {
  if (event.type === 'panelMoved') {
    // @ts-expect-error A closed tab has no open position.
    event.openIndex.toFixed();
    event.slot.toFixed();
  }
});
