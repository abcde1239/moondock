import { createDock } from '../../web/index.js';
import { dispatch } from '../../../engine.js';

const dock = createDock({ container: document.querySelector('#dock'), dispatch });
dock.registerPanel('text', {
  mount(node, { data }) { node.textContent = data; },
});
dock.addPanel({ id: 'welcome', component: 'text', title: '欢迎', data: '拖动标签到另一个面板的边缘试试。' });
dock.execute({ type: 'splitGroup', id: 'outline', component: 'text', title: '大纲', data: '这是独立的第二个实例。',
  target: 'main', zone: 'right', splitId: 'columns', groupId: 'tools', ratio: 7000 });
