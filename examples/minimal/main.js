import { createDock } from '../../web/index.js';

const container = document.querySelector('#dock');
const status = document.querySelector('#status');
const alert = document.querySelector('#error');
const widthButton = document.querySelector('#toggle-width');
function showError(error) {
  alert.textContent = `操作失败：${error?.message ?? error}`;
  alert.hidden = false;
}

const notes = {
  welcome: { title: '发布摘要', data: '本次上线：访客可在订单页下载电子收据。\n影响范围：网页端已完成的订单。' },
  checklist: { title: '验收清单', data: '□ 验证收据包含正确金额\n□ 验证退款订单不会显示下载入口' },
};

try {
  const { dispatch } = await import('../../web/engine.js');
  const dock = createDock({
    container, dispatch, theme: 'light', emptyText: '没有打开的便笺', onError: showError,
  });
  dock.registerPanel('note', {
    mount(node, { id, title, data }) {
      const draft = document.createElement('textarea');
      draft.id = `draft-${id}`;
      draft.setAttribute('aria-label', `${title}草稿`);
      draft.value = data;
      node.append(draft);
      // The SDK saves the draft before closing and supplies it on reopen.
      return { save: () => draft.value };
    },
  });
  dock.registerPanel('guide', {
    mount(node, { data }) {
      const text = document.createElement('p');
      text.className = 'guide';
      text.textContent = data;
      node.append(text);
    },
  });

  const tab = (id, width) => ({ id, width, height: 150, closed: false });
  const initial = dock.snapshot();
  // Load the tree and folding policy together so narrow containers can start folded.
  dock.restore({
    ...initial,
    layout: { schema: 1, root: {
      type: 'split', id: 'columns', axis: 'horizontal', ratio: 7000,
      first: { type: 'group', id: 'main', active: 'welcome', tabs: [tab('welcome', 206), tab('checklist', 206)] },
      second: { type: 'group', id: 'tools', active: 'outline', tabs: [tab('outline', 180)] },
    } },
    panels: {
      welcome: { component: 'note', ...notes.welcome },
      checklist: { component: 'note', ...notes.checklist },
      outline: { component: 'guide', title: '发布提示', data: '发版前请核对客服话术，并在发布后抽查一笔真实订单。' },
    },
    policies: { ...initial.policies, priorities: { tools: 1 } },
  });

  function showLayout() {
    const { width, hidden } = dock.layout();
    status.textContent = `${width}px · ${hidden.includes('tools') ? '已折叠发布提示，放宽可恢复' : '可拖动标签调整布局'}`;
  }
  for (const id of Object.keys(notes)) {
    const button = document.querySelector(`#reopen-${id}`);
    button.onclick = () => {
      alert.hidden = true;
      try { dock.execute({ type: 'reopen', id }); }
      catch (error) { showError(error); }
    };
  }
  dock.subscribe(event => {
    if ((event.type === 'panelClosed' || event.type === 'panelReopened') && Object.hasOwn(notes, event.id)) {
      document.querySelector(`#reopen-${event.id}`).hidden = event.type !== 'panelClosed';
    }
    if (event.type === 'layoutChanged' || (event.type === 'resized' && event.kind === 'viewport')) showLayout();
  });
  widthButton.disabled = false;
  widthButton.onclick = () => {
    alert.hidden = true;
    const narrow = container.classList.toggle('is-narrow');
    widthButton.setAttribute('aria-pressed', String(narrow));
    // createDock observes the actual container; no manual dock.resize() is needed.
  };
  showLayout();
} catch (error) {
  status.textContent = '工作区未启动';
  showError(error);
}
