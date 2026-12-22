import { floatPlan } from './float-plan.js';
import { preset } from './fixtures.js';
import { metadataFor, sameJSON, tabMeta, updateMetadata } from './metadata.js';
import { diffEvents } from './events.js';
import {
  I32_MAX, I32_MIN, VIEWPORT_MAX, SIZING_FIELDS, int, idValue, hasOpenTabs, indexWorkspace, retainPolicy,
  groupLocked, tabLocked, overlayFor, ancestorLocks, snapshot, changed, visibleGroup, workspaceCandidate,
  selectedVisibleTab, displayedOpenTabs, moveTab, swapTargets, validOverlay,
} from './model.js';

const HISTORY_LIMIT = 50;
const solve = { type: 'solve' };
const bounded = (stack, entry) => [...stack.slice(1 - HISTORY_LIMIT), entry];
const failure = (error) => ({ error: error instanceof Error ? error.message : String(error) });
const ok = {};

function closeAllowed(state, id) {
  const { pinned, closable } = tabMeta(state, id);
  return !pinned && closable;
}

// The session alone owns committed state. Subscribers render the read-only snapshot;
// only dispatch can replace it, after the entire edit (including history) is ready.
export function createSession({ request, onChange = () => {} }) {
  const workspace = { schema: 1, root: null };
  const listeners = new Set();
  const pending = [];
  let delivering = false;

  function notify(before, after, action) {
    if (!listeners.size) return;
    const events = diffEvents(before, after, action);
    if (!events.length) return;
    pending.push({ events, state: after, subscribers: [...listeners] });
    if (delivering) return;
    delivering = true;
    try {
      while (pending.length) {
        const batch = pending.shift();
        for (const event of batch.events) {
          for (const listener of batch.subscribers) {
            if (!listeners.has(listener)) continue;
            try { listener(event, batch.state); } catch { /* The edit is already committed. */ }
          }
        }
      }
    } finally { delivering = false; }
  }
  let current = {
    state: Object.freeze({ ...preset('develop'), workspace, layout: null, selected: null, maximizedGroup: null, maximizedFloat: null,
      metadata: Object.freeze({}),
      index: indexWorkspace(workspace), lockedSplits: new Set(), canUndo: false, canRedo: false }),
    undo: [], redo: [],
  };

  function publish(next, undo, redo) {
    current = { state: Object.freeze({ ...next, canUndo: undo.length > 0, canRedo: redo.length > 0 }), undo, redo };
  }

  function commit(action, candidate = current.state, {
    selected = current.state.selected, preferActiveIn, record = current.state.layout !== null,
    exitMaximized = false, requireTreeChange = false, restore,
  } = {}) {
    const { state, undo, redo } = current;
    const result = request(action, candidate);
    if (result.error) return result;
    if (requireTreeChange && sameJSON(state.workspace, result.workspace)) return ok;
    const index = indexWorkspace(result.workspace);
    selected = index.groups.get(preferActiveIn)?.active ?? selected;
    if (!index.tabs.has(selected)) {
      const groups = [...index.groups.values()];
      // After removal, prefer the new visible projection over folded source groups.
      const visible = preferActiveIn === undefined ? undefined : groups.find(({ id, active }) =>
        visibleGroup(result, id) && index.tabs.get(active)?.item.closed === false)?.active;
      selected = visible ?? groups.find(({ active }) => index.tabs.has(active))?.active
        ?? index.tabs.keys().next().value ?? null;
    }
    // An edit can prune a group. Keep only policies that still have a source node.
    const policy = retainPolicy(index.groups, candidate);
    if (action.type === 'dockTo' && action.sourceKind === 'group') delete policy.overlays[action.id];
    const maximizedGroup = !exitMaximized && visibleGroup(result, state.maximizedGroup) ? state.maximizedGroup : null;
    const floatId = state.maximizedFloat;
    const maximizedFloat = !exitMaximized && floatId !== null && overlayFor(policy, floatId)?.mode === 'float' &&
      hasOpenTabs(index.groups.get(floatId)) ? floatId : null;
    const dividerLocks = (candidate.dividerLocks ?? []).filter(id => index.splits.has(id));
    const next = {
      ...snapshot(candidate), dividerLocks, ...policy, maximizedFloat, workspace: result.workspace, hidden: result.hidden, layout: result, index, selected,
      metadata: metadataFor(index.tabs, candidate.metadata),
      lockedSplits: new Set([...ancestorLocks(index, policy.locked), ...dividerLocks]), maximizedGroup,
    };
    if (restore === 'undo') publish(next, undo.slice(0, -1), bounded(redo, snapshot(state)));
    else if (restore === 'redo') publish(next, bounded(undo, snapshot(state)), redo.slice(0, -1));
    else if (record && changed(snapshot(state), snapshot(next))) publish(next, bounded(undo, snapshot(state)), []);
    else publish(next, undo, redo);
    return ok;
  }

  function updateOverlay(id, rect) {
    const { state } = current;
    if (!hasOpenTabs(state.index.groups.get(id)) || groupLocked(state, id)) {
      return failure('该组已锁定或没有开放标签，不能更改停靠模式。');
    }
    if (rect !== null && !validOverlay(rect)) return failure('浮动或侧栏位置无效，请使用有效的逻辑像素尺寸。');
    const previous = overlayFor(state, id);
    if (rect === null && previous === null) return ok;
    if (rect && previous && ['mode', 'x', 'y', 'width', 'height'].every((key) => rect[key] === previous[key])) return ok;
    const { mode, x, y, width, height } = rect ?? {};
    const overlays = { ...state.overlays, [id]: { mode, x, y, width, height } };
    if (rect === null) delete overlays[id];
    // Geometry-only edits leave the set of groups excluded from the solver unchanged.
    if (previous && rect && previous.mode === mode) {
      publish({ ...state, overlays }, bounded(current.undo, snapshot(state)), []);
      return ok;
    }
    const manual = rect === null ? state.manual : state.manual.filter((group) => group !== id);
    const hidden = Boolean(rect) !== Boolean(previous) ? [] : state.hidden;
    return commit(solve, { ...state, overlays, manual, hidden });
  }

  function execute(command) {
    const { state, undo, redo } = current;
    const { type, id } = command;
    switch (type) {
      case 'initialize':
        return state.layout ? ok : commit(solve, preset('develop'), { record: false, selected: 'main.mbt' });
      case 'select':
        if (state.index.tabs.has(id)) publish({ ...state, selected: id }, undo, redo);
        return ok;
      case 'maximizeFloat': {
        if (overlayFor(state, id)?.mode !== 'float' || !hasOpenTabs(state.index.groups.get(id))) return ok;
        publish({ ...state, maximizedGroup: null, maximizedFloat: state.maximizedFloat === id ? null : id }, undo, redo);
        return ok;
      }
      case 'maximize': {
        const entry = selectedVisibleTab(state);
        if (state.maximizedGroup === null && !entry) return ok;
        publish({ ...state, maximizedFloat: null, maximizedGroup: state.maximizedGroup === null ? entry.group.id : null }, undo, redo);
        return ok;
      }
      case 'undo':
      case 'redo': {
        const target = (type === 'undo' ? undo : redo).at(-1);
        return target ? commit(solve, target, { selected: target.selected, exitMaximized: true, restore: type }) : ok;
      }
      case 'viewport': {
        const { width, height } = command;
        if (!int(width, 1, VIEWPORT_MAX) || !int(height, 1, VIEWPORT_MAX)) return failure('请输入 1–2400 之间的整数尺寸。');
        return commit(solve, { ...state, width, height });
      }
      case 'builtin':
      case 'reset':
        return commit(solve, preset(type === 'reset' ? state.policyPreset : command.name), { exitMaximized: true, selected: 'main.mbt' });
      case 'import':
        return commit(solve, workspaceCandidate(command.workspace, state.width, state.height, state.policyPreset, state), { exitMaximized: true });
      case 'load': {
        const saved = command.saved;
        return commit(solve, workspaceCandidate(saved.workspace, saved.width, saved.height, saved.preset, saved), { exitMaximized: true });
      }
      case 'add': {
        const { group, width, height } = command;
        if (!idValue(group) || !idValue(id)) return failure('组和标签 ID 必须是非空字符串。');
        if (!int(width, 0, I32_MAX) || !int(height, 0, I32_MAX)) {
          return failure('标签最小宽高必须是非负的 32 位整数。');
        }
        if (groupLocked(state, group)) return failure('该组已锁定，不能添加标签。');
        const { groups, tabs, splits } = state.index;
        if (state.workspace.root !== null && !groups.has(group)) return failure('目标组不存在。');
        if (id === group || groups.has(id) || tabs.has(id) || splits.has(id)) return failure('标签 ID 已存在。');
        return commit({ type, group, id, width, height }, state, { selected: id, exitMaximized: true, record: true });
      }
      case 'remove': {
        if (!idValue(id)) return failure('标签 ID 必须是非空字符串。');
        const entry = state.index.tabs.get(id);
        if (!entry) return failure('标签不存在。');
        const group = entry.group.id;
        if (!closeAllowed(state, id)) return failure('已固定或不可关闭的标签不能移除。');
        if (groupLocked(state, group)) return failure('该组已锁定，不能移除标签。');
        return commit({ type, id }, state, { preferActiveIn: group, exitMaximized: true });
      }
      case 'metadata': {
        const entry = state.index.tabs.get(id);
        if (!entry) return failure('标签不存在。');
        if (groupLocked(state, entry.group.id)) return failure('该组已锁定，不能修改标签元数据。');
        const metadata = updateMetadata(state, id, command.patch);
        if (metadata !== state.metadata) publish({ ...state, metadata }, bounded(undo, snapshot(state)), []);
        return ok;
      }
      case 'floatDrop': {
        const plan = floatPlan(state, command);
        return commit(plan.action, plan.candidate, { selected: plan.selected, exitMaximized: true });
      }
      case 'dockTo':
        return commit(command, state, {
          selected: command.sourceKind === 'group' ? state.index.groups.get(id)?.active : id,
          exitMaximized: true, requireTreeChange: !(command.sourceKind === 'group' && overlayFor(state, id)),
        });
      case 'move':
      case 'splitTab':
      case 'splitGroup':
        return commit(command, state, { selected: id, exitMaximized: true, requireTreeChange: true });
      case 'merge':
        return commit(command, state, {
          selected: state.index.groups.get(command.source)?.active ?? state.selected,
          exitMaximized: true, requireTreeChange: true,
        });
      case 'toggleDividerLock': {
        if (!state.index.splits.has(id)) return failure('分隔条不存在。');
        const locks = new Set(state.dividerLocks);
        if (!locks.delete(id)) locks.add(id);
        return commit(solve, { ...state, dividerLocks: [...locks] });
      }
      case 'equalizeSubtree':
      case 'ratio':
      case 'equalize':
        return commit(command, state, { exitMaximized: true, requireTreeChange: true });
      case 'closeMany': {
        if (!Array.isArray(command.ids)) return failure('批量关闭需要标签 ID 数组。');
        const ids = [];
        for (let index = 0; index < command.ids.length; index++) {
          const tab = Object.hasOwn(command.ids, index) ? command.ids[index] : undefined;
          if (!idValue(tab)) return failure('标签 ID 必须是非空字符串。');
          if (!closeAllowed(state, tab)) return failure('批量关闭包含已固定或不可关闭的标签。');
          ids.push(tab);
        }
        const selected = state.index.tabs.get(state.selected);
        const group = ids.includes(state.selected) ? selected?.group.id : undefined;
        return commit({ type, ids }, state, {
          preferActiveIn: group, selected: group === undefined ? state.selected : null,
          exitMaximized: true, requireTreeChange: true,
        });
      }
      case 'activate':
      case 'reopen':
        return commit({ type, id }, state, { selected: id });
      case 'close':
        if (!idValue(id)) return failure('标签 ID 必须是非空字符串。');
        if (!closeAllowed(state, id)) return failure('已固定或不可关闭的标签不能关闭。');
        return tabLocked(state, id) ? ok : commit({ type, id }, state, { selected: id });
      case 'minimum': {
        const { selected } = state;
        const { width, height } = command;
        if (selected === null || tabLocked(state, selected) || !int(width, 0, I32_MAX) || !int(height, 0, I32_MAX)) return ok;
        return commit({ type, id: selected, width, height });
      }
      case 'cycle': {
        const entry = selectedVisibleTab(state, id);
        if (!entry || !Number.isInteger(command.offset)) return ok;
        const open = displayedOpenTabs(state, entry.group);
        const step = command.offset % open.length;
        const next = open[(open.indexOf(entry.item) + step + open.length) % open.length].id;
        if (next === entry.item.id) return ok;
        const result = commit({ type: 'activate', id: next }, state, { selected: next });
        return result.error ? result : { focusTab: next };
      }
      case 'reorder': {
        const action = moveTab(state, command.offset, id);
        return action ? commit(action, state, { selected: id ?? state.selected }) : ok;
      }
      case 'swap':
        return swapTargets(state).includes(command.target)
          ? commit({ type, first: selectedVisibleTab(state).group.id, second: command.target }) : ok;
      case 'drag':
        return state.lockedSplits.has(id) || !command.delta || state.maximizedGroup !== null ? ok : commit(command);
      case 'dock':
        return tabLocked(state, id) || state.maximizedGroup !== null ? ok : commit(command, state, { selected: id });
      case 'priority': {
        if (!hasOpenTabs(state.index.groups.get(id))) return ok;
        const priorities = new Map(Object.entries(state.priorities));
        const { value } = command;
        if (value === null) {
          if (!priorities.delete(id)) return ok;
        } else {
          if (!int(value, I32_MIN, I32_MAX) || priorities.get(id) === value) return ok;
          priorities.set(id, value);
        }
        // Explicit policy changes discard hysteresis and compete under the new priorities.
        return commit(solve, { ...state, priorities: Object.fromEntries(priorities), hidden: [] });
      }
      case 'manual': {
        if (!hasOpenTabs(state.index.groups.get(id)) || groupLocked(state, id)) return ok;
        const manual = new Set(state.manual);
        if (!manual.delete(id)) manual.add(id);
        const overlays = { ...state.overlays };
        delete overlays[id];
        return commit(solve, { ...state, manual: [...manual], overlays, hidden: [] });
      }
      case 'sizing': {
        if (!hasOpenTabs(state.index.groups.get(id)) || groupLocked(state, id)) return ok;
        const rule = Object.fromEntries(SIZING_FIELDS.filter(([key]) => Object.hasOwn(command.rule, key))
          .map(([key]) => [key, command.rule[key]]));
        if (!Object.values(rule).every((value) => int(value, 1, I32_MAX))) return failure('组尺寸必须是正整数。');
        const sizing = { ...state.sizing, [id]: rule };
        if (!Object.keys(rule).length) delete sizing[id];
        return commit(solve, { ...state, sizing });
      }
      case 'lock': {
        const group = state.index.groups.get(id);
        if (!group || (!groupLocked(state, id) && !hasOpenTabs(group))) return ok;
        const locked = new Set(state.locked);
        if (!locked.delete(id)) locked.add(id);
        return commit(solve, { ...state, locked: [...locked] });
      }
      case 'overlay':
        return updateOverlay(id, command.rect);
      case 'overlayMode': {
        const width = Math.min(state.width, 420), height = Math.min(state.height, 300);
        const rect = overlayFor(state, id) ?? {
          x: Math.floor((state.width - width) / 2), y: Math.floor((state.height - height) / 2), width, height,
        };
        return updateOverlay(id, { ...rect, mode: command.mode });
      }
      default:
        return failure(`未知工作区操作：${type}`);
    }
  }

  return {
    getState: () => current.state,
    subscribe(listener) {
      if (typeof listener !== 'function') throw new TypeError('事件订阅者必须是函数。');
      const subscription = (event, state) => listener(event, state);
      listeners.add(subscription);
      return () => { listeners.delete(subscription); };
    },
    dispatch(command) {
      const before = current;
      let result;
      try { result = execute(command); } catch (error) { return failure(error); }
      if (current !== before) {
        const after = current.state;
        onChange(after, command.type, before.state);
        notify(before.state, after, command.type);
      }
      return result;
    },
    preview(action) {
      // A speculative resize can use the real drag action without committing its source tree.
      if (action.type === 'previewFloat') {
        try {
          const plan = floatPlan(current.state, action);
          const result = request(plan.action, plan.candidate);
          return result.error ? result : { preview: plan.preview, zone: action.zone ?? 'center' };
        } catch (error) { return failure(error); }
      }
      if (!['preview', 'previewTo', 'drag'].includes(action.type)) return failure('不支持的预演操作。');
      try { return request(action, current.state); } catch (error) { return failure(error); }
    },
  };
}
