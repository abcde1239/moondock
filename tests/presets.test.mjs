import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { deletePreset, listPresets, loadPreset, savePreset } from '../playground/presets.js';

class MemoryStorage {
  #items = new Map();

  get length() { return this.#items.size; }
  key(index) { return [...this.#items.keys()][index] ?? null; }
  getItem(key) { return this.#items.get(key) ?? null; }
  setItem(key, value) { this.#items.set(key, String(value)); }
  removeItem(key) { this.#items.delete(key); }
}

beforeEach((t) => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: new MemoryStorage() });
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'localStorage', original);
    else delete globalThis.localStorage;
  });
});

const preset = (fields = {}) => ({
  workspace: { schema: 1, root: null }, width: 960, height: 490, preset: 'develop', ...fields,
});
const chineseError = { name: 'Error', message: /\p{Script=Han}/u };

test('按名称隔离，支持覆盖和删除，不碰其他应用的键', () => {
  localStorage.setItem('调试', 'unrelated');
  assert.deepEqual(listPresets(), []);

  const debug = preset({ width: 1, height: 2400, preset: 'debug' });
  savePreset('调试', debug);
  savePreset('开发', preset());
  assert.deepEqual(listPresets(), ['开发', '调试']);
  assert.equal(localStorage.length, 3);
  assert.deepEqual(loadPreset('调试'), debug);

  const replacement = preset({ width: 2400, height: 1 });
  savePreset('开发', replacement);
  assert.deepEqual(loadPreset('开发'), replacement);
  assert.deepEqual(loadPreset('调试'), debug);
  deletePreset('调试');
  deletePreset('调试');
  assert.deepEqual(listPresets(), ['开发']);
  assert.throws(() => loadPreset('调试'), chineseError);
  assert.equal(localStorage.getItem('调试'), 'unrelated');
});

test('名称允许中文、内部空格和特殊键名，首尾空白去除', () => {
  savePreset('  工作区 A  ', preset());
  savePreset('__proto__', preset());
  assert.deepEqual(listPresets(), ['__proto__', '工作区 A']);
  assert.deepEqual(loadPreset(' 工作区 A '), preset());
  deletePreset(' 工作区 A ');
  assert.deepEqual(listPresets(), ['__proto__']);

  for (const name of ['', ' \t ', 'a\u0000b', 'a\nb', 123, null, undefined]) {
    assert.throws(() => savePreset(name, preset()), chineseError);
    assert.throws(() => loadPreset(name), chineseError);
    assert.throws(() => deletePreset(name), chineseError);
  }
});

test('列表忽略无法按原键寻址的名称，不把异常键映射到正常预设', () => {
  savePreset('A', preset());
  const canonicalKey = localStorage.key(0);
  const anomalousKeys = ['', ' ', ' A ', 'A ', '\u00a0A', 'B\u0000B']
    .map((name) => `moondock:preset:${name}`);
  for (const key of anomalousKeys) localStorage.setItem(key, '{bad');

  const names = listPresets();
  assert.deepEqual(names, ['A']);
  assert.deepEqual(loadPreset(names[0]), preset());
  deletePreset(names[0]);
  assert.equal(localStorage.getItem(canonicalKey), null);
  assert.deepEqual(listPresets(), []);
  for (const key of anomalousKeys) assert.equal(localStorage.getItem(key), '{bad');
});

test('只接受范围内的整数尺寸、已知策略和 schema 1 工作区外层', () => {
  savePreset('保留', preset());
  for (const field of ['width', 'height']) {
    for (const value of [0, 2401, -1, 1.5, '960', NaN, Infinity, null, undefined]) {
      assert.throws(() => savePreset('保留', preset({ [field]: value })), chineseError);
    }
  }
  for (const policy of [null, undefined, 'custom', 'constructor', 'Debug']) {
    assert.throws(() => savePreset('保留', preset({ preset: policy })), chineseError);
  }
  for (const workspace of [null, [], {}, { schema: '1', root: null }, { schema: 2, root: null },
    { schema: 1 }, { schema: 1, root: [] }, { schema: 1, root: 'root' }]) {
    assert.throws(() => savePreset('保留', preset({ workspace })), chineseError);
  }
  assert.throws(() => savePreset('保留', null), chineseError);
  assert.deepEqual(loadPreset('保留'), preset());
});

test('保存 JSON 快照，树内部语义留给引擎', () => {
  const data = preset({ workspace: { schema: 1, root: { type: 'group', id: 'a', tabs: [], active: 'missing' } } });
  const expected = structuredClone(data);
  savePreset('快照', data);
  data.workspace.root.active = 'changed';
  const loaded = loadPreset('快照');
  assert.deepEqual(loaded, expected);
  loaded.workspace.root.id = 'changed';
  assert.deepEqual(loadPreset('快照'), expected);
});

test('损坏或格式无效的条目仍可列出和删除', () => {
  savePreset('损坏', preset());
  const key = localStorage.key(0);
  savePreset('正常', preset());
  for (const raw of ['', '{bad', 'null', JSON.stringify(preset({ height: 0 })),
    JSON.stringify(preset({ workspace: { schema: 2, root: null } }))]) {
    localStorage.setItem(key, raw);
    assert.deepEqual(listPresets(), ['损坏', '正常']);
    assert.throws(() => loadPreset('损坏'), chineseError);
  }
  deletePreset('损坏');
  assert.equal(localStorage.getItem(key), null);
  assert.deepEqual(loadPreset('正常'), preset());
  assert.deepEqual(listPresets(), ['正常']);
});

test('序列化失败或序列化后格式无效，不覆盖已有预设', () => {
  savePreset('保留', preset());
  const root = {};
  root.self = root;
  assert.throws(() => savePreset('保留', preset({ workspace: { schema: 1, root } })), chineseError);
  const workspace = { schema: 1, root: null, toJSON: () => ({ schema: 1 }) };
  assert.throws(() => savePreset('保留', preset({ workspace })), chineseError);
  assert.deepEqual(loadPreset('保留'), preset());
});

test('存储访问及操作失败统一抛出中文 Error', () => {
  localStorage.setItem = () => { throw new DOMException('quota exceeded', 'QuotaExceededError'); };
  assert.throws(() => savePreset('正常', preset()), chineseError);

  const ops = [listPresets, () => savePreset('正常', preset()),
    () => loadPreset('正常'), () => deletePreset('正常')];
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    get() { throw new DOMException('access denied', 'SecurityError'); },
  });
  for (const op of ops) assert.throws(op, chineseError);
  delete globalThis.localStorage;
  for (const op of ops) assert.throws(op, chineseError);
});


test('可选字段独立保存，旧预设不补字段，显式空对象和空数组不丢失', () => {
  const key = 'moondock:preset:迁移';
  localStorage.setItem(key, JSON.stringify(preset()));
  assert.deepEqual(loadPreset('迁移'), preset());
  for (const fields of [{ priorities: {} }, { manual: [] }, {}]) {
    const data = preset(fields);
    savePreset('迁移', data);
    assert.deepEqual(JSON.parse(localStorage.getItem(key)), data);
    assert.deepEqual(loadPreset('迁移'), data);
  }
});

test('组名按原样往返，特殊键是普通自有属性，快照与调用方隔离', () => {
  const entries = [['__proto__', -2147483648], ['constructor', 2147483647],
    ['toString', 0], ['toJSON', -1], [' 编辑器 A ', 2]];
  const priorities = Object.assign(Object.create(null), Object.fromEntries(entries));
  const manual = entries.map(([id]) => id).reverse();
  const expected = preset({ priorities: Object.fromEntries(entries), manual: [...manual] });
  savePreset('策略', preset({ priorities, manual }));

  priorities.__proto__ = 10;
  manual.pop();
  const loaded = loadPreset('策略');
  assert.deepEqual(loaded, expected);
  assert.equal(Object.getPrototypeOf(loaded.priorities), Object.prototype);
  assert.ok(Object.hasOwn(loaded.priorities, '__proto__'));
  loaded.priorities.constructor = 5;
  loaded.manual.pop();
  assert.deepEqual(loadPreset('策略'), expected);
});

test('拒绝无效的可选字段且不覆盖原始存储', () => {
  const original = preset({ priorities: { editor: 1 }, manual: ['terminal'] });
  savePreset('保留', original);
  const key = 'moondock:preset:保留';
  const raw = localStorage.getItem(key);
  const invalid = [
    ...[null, undefined, [], 'editor', 1, new Map([['editor', 1]]), new Date(0),
      { '': 1 }, { ' \t': 1 }, ...[-2147483649, 2147483648, 0.5, '1', NaN, Infinity,
        true, null, undefined].map((value) => ({ editor: value }))]
      .map((priorities) => ({ priorities })),
    ...[null, undefined, 'editor', {}, [1], [null], [undefined], [''], [' \t'], Array(1)]
      .map((manual) => ({ manual })),
  ];
  for (const fields of invalid) {
    assert.throws(() => savePreset('保留', preset(fields)), chineseError);
    assert.equal(localStorage.getItem(key), raw);
  }
  assert.deepEqual(loadPreset('保留'), original);
});

test('读取时拒绝损坏的可选字段，不修改存储', () => {
  const key = 'moondock:preset:损坏';
  for (const fields of [{ priorities: null }, { priorities: [] }, { priorities: { '': 1 } },
    { priorities: { editor: 2147483648 } }, { manual: {} }, { manual: [''] }, { manual: [null] }]) {
    const raw = JSON.stringify(preset(fields));
    localStorage.setItem(key, raw);
    assert.throws(() => loadPreset('损坏'), chineseError);
    assert.equal(localStorage.getItem(key), raw);
  }
});


test('尺寸、锁定和浮层字段可独立存取，缺省和显式为空保持区别', () => {
  const key = 'moondock:preset:工作区';
  for (const fields of [
    {}, { sizing: {} }, { locked: [] }, { overlays: {} },
    { sizing: { editor: {} } }, { locked: ['editor'] },
    { overlays: { editor: { mode: 'float', x: 0, y: 0, width: 1, height: 1 } } },
  ]) {
    const data = preset(fields);
    savePreset('工作区', data);
    assert.deepEqual(JSON.parse(localStorage.getItem(key)), data);
    assert.deepEqual(loadPreset('工作区'), data);
  }
});

test('三个字段保留特殊组 ID、六种尺寸项、浮层模式和整数边界', () => {
  const sizing = {
    ['__proto__']: { maxWidth: 2147483647, preferredHeight: 1, fixedHeight: 2 },
    constructor: { maxHeight: 3, preferredWidth: 4, fixedWidth: 5 },
  };
  const overlays = {
    ['__proto__']: { mode: 'rail', x: 0, y: 2147483647, width: 1, height: 2147483647 },
    constructor: { mode: 'float', x: 2147483647, y: 0, width: 2147483647, height: 1 },
  };
  const locked = ['constructor', '__proto__', ' 编辑器 '];
  const data = preset({ sizing, locked, overlays });
  const expected = JSON.parse(JSON.stringify(data));
  savePreset('工作区', data);
  sizing.__proto__.maxWidth = 1;
  overlays.constructor.height = 200;
  locked.pop();
  const loaded = loadPreset('工作区');
  assert.deepEqual(loaded, expected);
  for (const map of [loaded.sizing, loaded.overlays]) {
    assert.equal(Object.getPrototypeOf(map), Object.prototype);
    assert.ok(Object.hasOwn(map, '__proto__'));
  }
});

const goodOverlay = { mode: 'float', x: 0, y: 0, width: 120, height: 100 };
const invalidToolFields = [
  ...[null, [], 4, { '': {} }, { ' \t': {} }, { a: null }, { a: [] }, { a: { width: 1 } },
    ...[0, -1, 2147483648, 1.5, '2', null].map((maxWidth) => ({ a: { maxWidth } }))]
    .map((sizing) => ({ sizing })),
  ...[null, {}, 'editor', [''], [' \t'], [4], [null]].map((locked) => ({ locked })),
  ...[null, [], 4, { '': goodOverlay }, { ' \t': goodOverlay }, { a: null }, { a: [] },
    { a: { mode: 'rail' } },
    ...[{ mode: 'other' }, { x: -1 }, { y: -1 }, { x: 2147483648 }, { y: 0.5 },
      { width: 0 }, { height: -1 }, { width: 2147483648 }, { height: '100' }, { x: null }]
      .map((patch) => ({ a: { ...goodOverlay, ...patch } }))]
    .map((overlays) => ({ overlays })),
];

test('新字段校验失败不覆盖预设，读取坏数据也不修改存储', () => {
  const key = 'moondock:preset:保留';
  savePreset('保留', preset({ sizing: { a: { fixedHeight: 8 } }, locked: ['a'], overlays: { a: goodOverlay } }));
  const original = localStorage.getItem(key);
  for (const fields of [...invalidToolFields, { sizing: undefined }, { overlays: undefined }, { locked: Array(1) }]) {
    assert.throws(() => savePreset('保留', preset(fields)), chineseError);
    assert.equal(localStorage.getItem(key), original);
  }
  for (const fields of invalidToolFields) {
    const invalid = JSON.stringify(preset(fields));
    localStorage.setItem(key, invalid);
    assert.throws(() => loadPreset('保留'), chineseError);
    assert.equal(localStorage.getItem(key), invalid);
  }
});


test('标签元数据保持旧预设缺省，支持显式空对象和特殊键名的 JSON 快照', () => {
  const key = 'moondock:preset:元数据';
  for (const fields of [{}, { metadata: {} }]) {
    savePreset('元数据', preset(fields));
    assert.deepEqual(JSON.parse(localStorage.getItem(key)), preset(fields));
    assert.deepEqual(loadPreset('元数据'), preset(fields));
  }
  const metadata = {
    ['__proto__']: { title: '<em>字符串</em>', icon: '◆', dirty: true, pinned: true,
      closable: false, movable: false, splittable: false, data: { ['__proto__']: [3, false, null] } },
    constructor: { data: { toJSON: '不是函数' } },
  };
  const expected = JSON.parse(JSON.stringify(preset({ metadata })));
  savePreset('元数据', preset({ metadata }));
  metadata.__proto__.data.__proto__[0] = 9;
  const loaded = loadPreset('元数据');
  assert.deepEqual(loaded, expected);
  assert.ok(Object.hasOwn(loaded.metadata, '__proto__'));
  assert.equal(Object.getPrototypeOf(loaded.metadata), Object.prototype);
  assert.equal(Object.getPrototypeOf(loaded.metadata.__proto__.data), Object.prototype);
});

test('非法标签元数据和非 JSON 值不能覆盖有效预设或被加载', () => {
  const key = 'moondock:preset:保留';
  savePreset('保留', preset({ metadata: { a: { data: 3, pinned: true } } }));
  const raw = localStorage.getItem(key);
  const persisted = [null, [], { '': {} }, { a: null }, { a: { pinned: 1 } }, { a: { title: false } },
    { a: { newField: 'unknown' } }, { a: { ['__proto__']: true } }];
  const cycle = []; cycle.push(cycle);
  const runtime = [undefined, { a: { data: cycle } }, { a: { data: Infinity } }, { a: { data: Array(1) } },
    { a: { data: new Date(0) } }, { a: { data: { toJSON: () => null } } }, { a: { data: 7n } }];
  for (const metadata of [...persisted, ...runtime]) {
    assert.throws(() => savePreset('保留', preset({ metadata })), chineseError);
    assert.equal(localStorage.getItem(key), raw);
  }
  for (const metadata of persisted) {
    const bad = JSON.stringify(preset({ metadata }));
    localStorage.setItem(key, bad);
    assert.throws(() => loadPreset('保留'), chineseError);
    assert.equal(localStorage.getItem(key), bad);
  }
});
