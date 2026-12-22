export const DOCK_ZONES = Object.freeze(['left', 'right', 'top', 'bottom', 'center']);
const DEFAULTS = Object.freeze({
  title: '', icon: '', data: null, dirty: false, pinned: false,
  groupMovable: true, acceptsDrop: true, zones: DOCK_ZONES, blockedTargets: Object.freeze([]),
  closable: true, movable: true, splittable: true,
});
const DATA_DEPTH = 64;
const DATA_NODES = 65536;
const isRecord = (value) => value !== null && typeof value === 'object' &&
  [Object.prototype, null].includes(Object.getPrototypeOf(value));

function ownValue(value, key) {
  const field = Object.getOwnPropertyDescriptor(value, key);
  if (!field?.enumerable || !Object.hasOwn(field, 'value')) throw new Error('标签元数据必须使用普通数据属性。');
  return field.value;
}

export function cloneJSON(value, budget = { remaining: DATA_NODES }, depth = 0) {
  if (--budget.remaining < 0) throw new Error('标签元数据 data 的值太多。');
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value;
  if (typeof value === 'number' && Number.isFinite(value)) return value === 0 ? 0 : value;
  if (depth >= DATA_DEPTH) throw new Error('标签元数据 data 嵌套过深或包含循环。');
  if (Array.isArray(value)) {
    if (Object.getPrototypeOf(value) !== Array.prototype || value.length > budget.remaining ||
      Reflect.ownKeys(value).length !== value.length + 1) {
      throw new Error('标签元数据 data 必须是纯 JSON 值。');
    }
    return Object.freeze(Array.from({ length: value.length }, (_, i) => cloneJSON(ownValue(value, i), budget, depth + 1)));
  }
  if (!isRecord(value)) throw new Error('标签元数据 data 必须是纯 JSON 值。');
  return Object.freeze(Object.fromEntries(Reflect.ownKeys(value).map((key) => {
    if (typeof key !== 'string') throw new Error('标签元数据 data 的键必须是字符串。');
    return [key, cloneJSON(ownValue(value, key), budget, depth + 1)];
  })));
}

function parseTabMeta(value) {
  if (!isRecord(value)) throw new Error('标签元数据必须是对象。');
  return Object.fromEntries(Reflect.ownKeys(value).map((key) => {
    if (!Object.hasOwn(DEFAULTS, key)) throw new Error('标签元数据包含未知字段。');
    const field = ownValue(value, key);
    if (key === 'data') return [key, cloneJSON(field)];
    if (key === 'zones' || key === 'blockedTargets') {
      const values = cloneJSON(field);
      if (!Array.isArray(values) || values.some(v => typeof v !== 'string' || !v.length ||
        (key === 'zones' && !DOCK_ZONES.includes(v)))) throw new Error('停靠策略无效。');
      return [key, Object.freeze([...new Set(values)])];
    }
    if (typeof field !== typeof DEFAULTS[key]) throw new Error(`标签元数据 ${key} 的类型无效。`);
    return [key, field];
  }));
}

export function parseMetadata(value) {
  if (!isRecord(value)) throw new Error('标签元数据表必须是对象。');
  return Object.fromEntries(Reflect.ownKeys(value).map((id) => {
    if (typeof id !== 'string' || !id.length) throw new Error('标签元数据必须使用非空标签 ID。');
    return [id, parseTabMeta(ownValue(value, id))];
  }));
}

export function tabMeta(state, id) {
  return { ...DEFAULTS, ...(state.metadata && Object.hasOwn(state.metadata, id) ? state.metadata[id] : undefined) };
}

export function sameJSON(left, right) {
  if (left === right) return true;
  if (!left || !right || typeof left !== 'object' || typeof right !== 'object' ||
    Array.isArray(left) !== Array.isArray(right)) return false;
  const keys = Object.keys(left);
  return keys.length === Object.keys(right).length &&
    keys.every((key) => Object.hasOwn(right, key) && sameJSON(left[key], right[key]));
}

export function updateMetadata(state, id, patch) {
  const current = tabMeta(state, id);
  const next = { ...current, ...parseTabMeta(patch) };
  if (sameJSON(current, next)) return state.metadata;
  const entries = new Map(Object.entries(state.metadata));
  if (sameJSON(next, DEFAULTS)) entries.delete(id);
  else entries.set(id, Object.freeze(next));
  return Object.freeze(Object.fromEntries(entries));
}

// Normalize persisted patches once and retain closed tabs until actually removed.
export function metadataFor(tabs, metadata = {}) {
  return Object.freeze(Object.fromEntries(Object.entries(metadata).filter(([id]) => tabs.has(id))
    .map(([id, patch]) => [id, Object.freeze({ ...DEFAULTS, ...patch })])
    .filter(([, fields]) => !sameJSON(fields, DEFAULTS))));
}
