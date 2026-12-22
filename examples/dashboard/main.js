import { createDock } from '../../web/index.js';
import { dispatch } from '../../web/engine.js';

const dock = createDock({ container: document.querySelector('#dock'), dispatch, theme: 'light' });
dock.registerPanel('metric', {
  mount(node, { data }) {
    const value = document.createElement('strong');
    node.append('模拟数据 · 每秒更新', value);
    let timer;
    const update = () => { value.textContent = `${Math.round(10 + Math.random() * 70)} ${data}`; };
    return {
      visibilityChanged(visible) {
        clearInterval(timer);
        if (visible) { update(); timer = setInterval(update, 1000); }
      },
      dispose() { clearInterval(timer); },
    };
  },
});
dock.batch([
  { type: 'add', component: 'metric', id: 'CPU', data: '%' },
  { type: 'splitGroup', component: 'metric', id: 'Latency', data: 'ms', target: 'main', zone: 'right',
    groupId: 'timing', splitId: 'columns', ratio: 6000 },
  { type: 'policies', value: { sizing: { timing: { maxWidth: 520 } }, priorities: { timing: 1 } } },
]);
let count = 0;
document.querySelector('#new').onclick = () => dock.addPanel({ id: `Metric ${++count}`, component: 'metric', data: 'MB' });
document.querySelector('#theme').onclick = () => dock.execute({ type: 'theme', value: dock.snapshot().preferences.theme === 'dark' ? 'light' : 'dark' });
document.querySelector('#undo').onclick = dock.undo;
dock.subscribe(event => { if (event.type === 'transactionCommitted') document.querySelector('output').textContent = event.action; });
