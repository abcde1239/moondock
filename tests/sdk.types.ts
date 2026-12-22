import { createDock, createHost, DockError, type Command, type DockEvent } from '../packages/web/index.js';
import { dispatch } from '../playground/engine.js';

const dock = createDock({ dispatch, container: document.body, renderTab(button, panel) { button.title = panel.title; } });
dock.registerPanel('note', {
  mount(node, { data }) {
    node.textContent = typeof data === 'string' ? data : '';
    return { save: () => node.textContent, update({ rect }) { node.style.width = `${rect.width}px`; } };
  },
});
const edits: Command[] = [{ type: 'add', component: 'note', id: 'a' },
  { type: 'splitGroup', component: 'note', id: 'b', target: 'main', zone: 'right', splitId: 's', groupId: 'tools' }];
dock.batch(edits);
dock.subscribe((e: DockEvent) => {
  if (e.type === 'panelMoved' && e.openIndex !== null) e.openIndex.toFixed();
  if (e.type === 'resized' && e.kind === 'split') e.next.toFixed();
});
try { dock.restore(dock.snapshot()); } catch (e) {
  if (!(e instanceof DockError && e.reason === 'POLICY')) throw e;
}
const host = createHost({ dispatch, width: 800, height: 480, workspace: dock.snapshot().layout,
  mount() { return { update(frame) { frame.rect?.width.toFixed(); }, dispose() {} }; } });
const view = host.run({ type: 'solve' });
if (!('error' in view)) view.workspace.schema.toFixed();
// @ts-expect-error Only dockTo and floatDrop may be previewed.
dock.preview({ type: 'close', id: 'a' });
// @ts-expect-error Edge docking requires a ratio.
dock.execute({ type: 'dockTo', sourceKind: 'tab', id: 'a', placement: 'root', zone: 'left' });
// @ts-expect-error Functions are not JSON data.
dock.addPanel({ component: 'note', id: 'bad', data: () => 1 });
// @ts-expect-error Geometry is not a restorable SDK document.
dock.restore(dock.layout());
// @ts-expect-error Hosts use bridge actions rather than component commands.
host.run(edits[0]);
