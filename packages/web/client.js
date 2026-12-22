import { object, recordSize, rectValue, idValue } from './model.js';

export const DIVIDER = 6;

function wirePermissions(metadata) {
  const entries = Object.entries(metadata ?? {});
  if (entries.length === 0) return undefined;
  return Object.fromEntries(entries.map(([id, {
    zones, blockedTargets, groupMovable, acceptsDrop, closable = true, movable = true, splittable = true, pinned = false,
  }]) => [id, { zones, blockedTargets, groupMovable, acceptsDrop, closable, movable, splittable, pinned }]));
}

// Keep the JSON protocol at this boundary; tests can inject a synchronous transport.
export function createClient(dispatch, { immutableLayout = false } = {}) {
  // Only the SDK owns immutable workspace objects. Mutable playground fixtures
  // must be serialized afresh. Keep at most one encoded tree per controller.
  let lastTree, encoded;
  // Two successful projections per SDK instance. Key every non-tree input,
  // including previous hidden IDs: identical pixels can have different folds.
  const recent = [];
  function request(action, candidate) {
    try {
      const fields = {
        width: candidate.width, height: candidate.height,
        divider: candidate.divider ?? DIVIDER, priorities: candidate.priorities,
        manual: [...new Set([...candidate.manual, ...Object.keys(candidate.overlays)])],
        floating: Object.keys(candidate.overlays).filter(id => candidate.overlays[id].mode === 'float'),
        sizing: candidate.sizing, locked: candidate.locked, dividerLocks: candidate.dividerLocks, previous: candidate.hidden,
        permissions: wirePermissions(candidate.metadata), action,
      };
      let payload, key;
      const compact = immutableLayout && action.geometryOnly && (action.type === 'solve' || candidate.patchRatio);
      if (compact) {
        const header = JSON.stringify(fields);
        if (action.type === 'solve') {
          key = header;
          const hit = recent.find(entry => entry.tree === candidate.workspace && entry.key === key);
          if (hit) return hit.result;
        }
        if (lastTree !== candidate.workspace) {
          encoded = JSON.stringify(candidate.workspace);
          lastTree = candidate.workspace;
        }
        payload = `{"workspace":${encoded},${header.slice(1)}`;
      } else payload = JSON.stringify({ workspace: candidate.workspace, ...fields });
      const result = JSON.parse(dispatch(payload));
      if (!object(result)) throw new Error('引擎返回了无效响应。');
      if (typeof result.error === 'string') {
        const { error } = result;
        if ((action.type === 'preview' || action.type === 'dock') && /^\s*HiddenGroup(?:\s*\(|\s*$)/.test(error)) {
          return { error: `停靠后面板组不可见，请放大视口或调整折叠策略。 · ${error}` };
        }
        return { error: error || '引擎未能完成操作。', ...(result.reason === 'POLICY' ? { reason: 'POLICY' } : {}) };
      }
      if (compact && result.geometryOnly === true) {
        result.workspace = candidate.patchRatio ? candidate.patchRatio() : candidate.workspace;
      }
      if (!object(result.workspace) || !object(result.groups) || !object(result.dividers) ||
          !recordSize(result.required) || !recordSize(result.minimum) ||
          !object(result.restoration) || !Object.values(result.restoration).every(recordSize) ||
          !Array.isArray(result.hidden) || !result.hidden.every(idValue) ||
          !Object.values(result.groups).every(rectValue) || !Object.values(result.dividers).every(rectValue) ||
          (result.preview != null && !rectValue(result.preview))) {
        throw new Error('引擎响应与布局协议不匹配。');
      }
      if (key && result.geometryOnly === true) {
        recent.unshift({ tree: candidate.workspace, key, result });
        if (recent.length > 2) recent.pop();
      }
      return result;
    } catch (error) {
      return { error: error instanceof Error ? error.message : String(error) };
    }
  }
  return request;
}
