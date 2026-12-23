import { createDock, createHost, DockError, type Command, type DockEvent } from '../packages/web/index.js';
import { dispatch } from '../playground/engine.js';

const dock = createDock({ dispatch, container: document.body, renderTab(button, panel) { button.title = panel.title; } });
dock.registerPanel('note', {
  mount(node, { data, icon, dirty }) {
    node.textContent = typeof data === 'string' ? data : '';
    node.dataset.icon = icon;
    node.dataset.dirty = String(dirty);
    return {
      save: () => node.textContent, update({ rect }) { node.style.width = `${rect.width}px`; },
      beforeClose: () => true, onFocus() {}, onBlur() {}, onRestore() {},
      onResize({ rect }) { rect.width.toFixed(); }, onMove({ group }) { group.toUpperCase(); },
    };
  },
});
const edits: Command[] = [{ type: 'add', component: 'note', id: 'a' },
  { type: 'splitGroup', component: 'note', id: 'b', target: 'main', zone: 'right', splitId: 's', groupId: 'tools' }];
dock.batch(edits);
const commands: Command[] = [{ type: 'closeOthers', id: 'a' }, { type: 'closeRight', id: 'a' },
  { type: 'autoHide', id: 'tools', value: true }, { type: 'updatePanel', id: 'a', patch: { title: 'New title' } }];
if (dock.focusPanel('a')) dock.batch(commands);
dock.updatePanel('a', { title: 'Renamed', icon: '◆', dirty: true });
dock.getPanel('a')?.id.toUpperCase();
dock.getGroup('main')?.tabs.map(tab => tab.id);
dock.maximizeGroup('main');
dock.maximizedGroup()?.toUpperCase();
dock.maximizeGroup(null);
dock.getActivePanel('tools')?.icon.toUpperCase();
dock.getPanels().map(panel => panel.title.toUpperCase());
const saved = dock.snapshot();
saved.floating.tools = { mode: 'rail', x: 0, y: 0, width: 240, height: 180 };
// @ts-expect-error Panel business data is not a presentation patch.
dock.updatePanel('a', { data: [] });
// @ts-expect-error The dirty marker is boolean.
dock.updatePanel('a', { dirty: 'yes' });
// @ts-expect-error closeRight targets a single panel id.
dock.execute({ type: 'closeRight', ids: ['a'] });
dock.subscribe((e: DockEvent) => {
  if (e.type === 'panelMoved' && e.openIndex !== null) e.openIndex.toFixed();
  if (e.type === 'resized' && e.kind === 'split') e.next.toFixed();
  if (e.type === 'panelUpdated') e.group.toUpperCase();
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
