import { parseMetadata } from './src/metadata.js';

const PREFIX = 'moondock:preset:';
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/u;
const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const isSize = (value) => Number.isInteger(value) && value >= 1 && value <= 2400;
const isInt32 = (value) => Number.isInteger(value) && value >= -2147483648 && value <= 2147483647;
const isGroupName = (value) => typeof value === 'string' && value.trim().length > 0;

function isRecord(value) {
  if (!isObject(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function normalizeName(name) {
  const trimmed = typeof name === 'string' ? name.trim() : '';
  return trimmed && !CONTROL.test(trimmed) ? trimmed : null;
}

function keyFor(name) {
  const normalized = normalizeName(name);
  if (normalized === null) {
    throw new Error('预设名称不能为空，也不能包含控制字符。');
  }
  return PREFIX + normalized;
}

const SIZING_KEYS = new Set([
  'maxWidth', 'maxHeight', 'preferredWidth', 'preferredHeight', 'fixedWidth', 'fixedHeight',
]);
const RECT_KEYS = ['x', 'y', 'width', 'height'];

function groupList(value, label) {
  if (!Array.isArray(value)) throw new Error(`预设${label}必须是组名数组。`);
  const groups = [];
  for (let index = 0; index < value.length; index++) {
    const group = Object.hasOwn(value, index) ? value[index] : undefined;
    if (!isGroupName(group)) throw new Error(`预设${label}必须使用非空组名。`);
    groups.push(group);
  }
  return groups;
}

function groupRecord(value, label, parse) {
  if (!isRecord(value)) throw new Error(`预设${label}必须是以组名为键的对象。`);
  // Define own properties, even for keys such as __proto__.
  return Object.fromEntries(Object.entries(value).map(([group, item]) => {
    if (!isGroupName(group)) throw new Error(`预设${label}必须使用非空组名。`);
    return [group, parse(item)];
  }));
}

function sizingFields(value) {
  if (!isRecord(value)) throw new Error('预设组尺寸约束必须是对象。');
  const entries = Object.entries(value);
  for (const [key, size] of entries) {
    if (!SIZING_KEYS.has(key) || !isInt32(size) || size <= 0) {
      throw new Error('预设组尺寸约束仅接受已知尺寸项及正的 32 位整数。');
    }
  }
  return Object.fromEntries(entries);
}

function overlayFields(value) {
  if (!isRecord(value) || !Object.hasOwn(value, 'mode')) {
    throw new Error('预设浮层必须是包含模式和矩形的对象。');
  }
  const { mode } = value;
  if (mode !== 'rail' && mode !== 'float') throw new Error('预设浮层模式必须是 rail 或 float。');
  const rect = { mode };
  for (const key of RECT_KEYS) {
    const coordinate = Object.hasOwn(value, key) ? value[key] : undefined;
    const min = key === 'x' || key === 'y' ? 0 : 1;
    if (!isInt32(coordinate) || coordinate < min) throw new Error('预设浮层矩形需要非负坐标和正尺寸（32 位整数）。');
    rect[key] = coordinate;
  }
  return rect;
}

function presetFields(value) {
  if (!isObject(value)) throw new Error('预设必须是对象。');
  const { workspace, width, height, preset } = value;
  if (!isSize(width) || !isSize(height)) {
    throw new Error('预设宽高必须是 1–2400 之间的整数。');
  }
  if (preset !== 'develop' && preset !== 'debug') {
    throw new Error('预设策略必须是 develop 或 debug。');
  }
  // Only check the persistence envelope; the engine owns validation of the tree.
  if (!isObject(workspace) || !Object.hasOwn(workspace, 'schema') || workspace.schema !== 1
      || !Object.hasOwn(workspace, 'root') || (workspace.root !== null && !isObject(workspace.root))) {
    throw new Error('预设工作区必须包含 schema: 1 和对象或空值 root。');
  }
  const data = { workspace, width, height, preset };
  if (Object.hasOwn(value, 'priorities')) {
    data.priorities = groupRecord(value.priorities, '优先级', (priority) => {
      if (!isInt32(priority)) throw new Error('预设优先级必须使用 32 位有符号整数。');
      return priority;
    });
  }
  if (Object.hasOwn(value, 'manual')) data.manual = groupList(value.manual, '手动折叠');
  if (Object.hasOwn(value, 'sizing')) data.sizing = groupRecord(value.sizing, '尺寸约束', sizingFields);
  if (Object.hasOwn(value, 'dividerLocks')) data.dividerLocks = groupList(value.dividerLocks, '分隔条锁定');
  if (Object.hasOwn(value, 'locked')) data.locked = groupList(value.locked, '锁定');
  if (Object.hasOwn(value, 'overlays')) data.overlays = groupRecord(value.overlays, '浮层', overlayFields);
  const metadata = Object.getOwnPropertyDescriptor(value, 'metadata');
  if (metadata) {
    if (!Object.hasOwn(metadata, 'value')) throw new Error('预设标签元数据必须使用普通数据属性。');
    data.metadata = parseMetadata(metadata.value);
  }
  return data;
}

function parsePreset(raw) {
  let value;
  try {
    value = JSON.parse(raw);
  } catch (cause) {
    throw new Error('预设内容已损坏，无法解析。', { cause });
  }
  return presetFields(value);
}

function withStorage(message, run) {
  try {
    return run(globalThis.localStorage);
  } catch (cause) {
    throw new Error(message, { cause });
  }
}

export function listPresets() {
  return withStorage('无法读取本地预设列表。', (storage) => {
    const names = [];
    for (let index = 0; index < storage.length; index++) {
      const key = storage.key(index);
      if (!key?.startsWith(PREFIX)) continue;
      const name = key.slice(PREFIX.length);
      // Only return names that map back to this exact key, even if the value is broken.
      if (normalizeName(name) === name) names.push(name);
    }
    return names.sort();
  });
}

export function savePreset(name, value) {
  const key = keyFor(name);
  const data = presetFields(value);
  let raw;
  try {
    raw = JSON.stringify(data);
  } catch (cause) {
    throw new Error('预设无法保存为 JSON。', { cause });
  }
  // A custom toJSON must not turn a valid input into an unreadable item.
  parsePreset(raw);
  withStorage('无法保存本地预设。', (storage) => storage.setItem(key, raw));
}

export function loadPreset(name) {
  const key = keyFor(name);
  const raw = withStorage('无法读取本地预设。', (storage) => storage.getItem(key));
  if (raw === null) throw new Error('本地预设不存在。');
  return parsePreset(raw);
}

export function deletePreset(name) {
  const key = keyFor(name);
  withStorage('无法删除本地预设。', (storage) => storage.removeItem(key));
}
