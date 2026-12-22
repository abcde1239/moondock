import { dispatch } from '../engine.js';
import { createHost } from './adapter.js';

const stage = document.querySelector('main');
const status = document.querySelector('output');
const toggle = document.querySelector('#toggle');
const tab = (id, width) => ({ id, width, height: 120, closed: false });
const workspace = { schema: 1, root: {
  type: 'split', id: 'columns', axis: 'horizontal', ratio: 2500,
  first: { type: 'group', id: 'sidebar', active: 'files', tabs: [tab('files', 160)] },
  second: { type: 'group', id: 'editor', active: 'notes', tabs: [tab('notes', 220), tab('preview', 220)] },
} };
let text = 'Hello, MoonDock!';
const secondary = document.querySelector('#secondary');
const transfer = document.querySelector('#transfer');
function mount(id, saved, container = stage) {
  const element = document.createElement('section');
  element.dataset.panel = id;
  if (id === 'notes') {
    const editor = document.createElement('textarea');
    editor.setAttribute('aria-label', '笔记内容');
    if (saved !== undefined) text = saved;
    editor.value = text;
    editor.oninput = () => { text = editor.value; if (away) host.refresh('preview'); };
    element.append('笔记', editor);
  } else if (id === 'files') {
    element.textContent = '目录 / notes.txt';
  }
  container.append(element);
  return {
    save: () => id === 'notes' ? text : undefined,
    update({ rect }) {
      element.hidden = !rect;
      if (!rect) return;
      if (id === 'preview') element.textContent = text;
      Object.assign(element.style, { left: `${rect.x}px`, top: `${rect.y}px`,
        width: `${rect.width}px`, height: `${rect.height}px` });
    },
    dispose() { element.remove(); },
  };
}

const host = createHost({ dispatch, mount, workspace, priorities: { sidebar: 1 },
  width: Math.max(220, stage.clientWidth), height: stage.clientHeight });
function report(view) {
  status.textContent = view.error ?? (view.hidden.length ? '目录已自动折叠' : '');
}
for (const button of document.querySelectorAll('[data-tab]')) {
  button.onclick = () => report(host.run({ type: 'activate', id: button.dataset.tab }));
}
const other = createHost({ dispatch, workspace: { schema: 1, root: null }, mount: (id, saved) => mount(id, saved, secondary),
  width: Math.max(220, stage.clientWidth), height: stage.clientHeight });
let away = false;
transfer.onclick = () => {
  const result = away ? other.transferTo(host, 'notes', 'editor') : host.transferTo(other, 'notes', 'notes-window');
  if (result.error) { status.textContent = result.error; return; }
  away = !away;
  secondary.hidden = !away;
  document.querySelector('[data-tab="notes"]').disabled = away;
  transfer.textContent = away ? '移回主工作区' : '移到第二工作区';
  report(host.snapshot());
};
let closed = false;
toggle.onclick = () => {
  const result = host.run({ type: closed ? 'reopen' : 'close', id: 'files' });
  if (!result.error) closed = !closed;
  toggle.textContent = closed ? '重开目录' : '关闭目录';
  report(result);
};
const observer = new ResizeObserver(() => {
  report(host.resize(stage.clientWidth, stage.clientHeight));
  const resized = other.resize(stage.clientWidth, stage.clientHeight);
  if (resized.error) report(resized);
});
observer.observe(stage);
window.addEventListener('pagehide', event => {
  if (event.persisted) return;
  observer.disconnect();
  host.dispose();
  other.dispose();
});
