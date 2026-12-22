import { createDock } from '../../web/index.js';
import { dispatch } from '../../web/engine.js';

const status = document.querySelector('output');
const dock = createDock({ container: document.querySelector('#dock'), dispatch,
  onError: error => { status.textContent = error.message; } });
dock.registerPanel('file', {
  mount(node, { id, data }) {
    const editor = document.createElement('textarea');
    editor.setAttribute('aria-label', id);
    editor.value = data ?? '';
    node.append(editor);
    return { save: () => editor.value };
  },
});
dock.registerPanel('tree', { singleton: true, mount(node) { node.textContent = 'src / main.mbt · notes.md'; } });
dock.batch([
  { type: 'add', component: 'file', id: 'notes.md', data: '项目笔记' },
  { type: 'add', component: 'file', id: 'main.mbt', data: 'fn main {\n  println("MoonDock")\n}' },
  { type: 'splitGroup', component: 'tree', id: 'files', title: '资源管理器', target: 'main', zone: 'left',
    splitId: 'columns', groupId: 'sidebar', ratio: 2400 },
  { type: 'policies', value: { priorities: { sidebar: 1 } } },
]);
const key = 'moondock:example:editor:v1';
let serial = 0;
const actions = {
  new() {
    const { panels } = dock.snapshot();
    while (Object.hasOwn(panels, `untitled-${++serial}`)) { /* skip imported names */ }
    const group = dock.groupOf('main.mbt') ?? dock.groupOf(Object.keys(panels)[0]) ?? 'main';
    dock.addPanel({ id: `untitled-${serial}`, component: 'file', group });
  },
  undo: dock.undo, redo: dock.redo,
  save() { localStorage.setItem(key, JSON.stringify(dock.snapshot())); status.textContent = '已保存到当前浏览器'; },
  load() {
    const data = localStorage.getItem(key);
    if (!data) throw new Error('请先保存');
    dock.restore(JSON.parse(data)); status.textContent = '已恢复';
  },
};
for (const [id, run] of Object.entries(actions)) document.getElementById(id).onclick = () => {
  try { run(); } catch (error) { status.textContent = error.message; }
};
