const NORMAL = { width: 960, height: 490 };
const COMPACT = { width: 438, height: 320 };
// Groups absent from the policy are protected by the engine, including the editor.
const FOLD_POLICIES = {
  develop: { 'explorer-group': 45, 'terminal-group': 30, 'inspector-group': 10 },
  debug: { 'explorer-group': 10, 'terminal-group': 55, 'inspector-group': 75 },
};

const GROUP_NAMES = new Map([
  ['explorer-group', '资源管理器'], ['editor-group', '编辑区'], ['terminal-group', '终端区'], ['inspector-group', '检查器'],
]);
const TAB_INFO = new Map([
  ['files', ['资源管理器', '▤']], ['outline', ['符号大纲', '⌘']],
  ['main.mbt', ['main.mbt', '◈']], ['workspace.mbt', ['workspace.mbt', '◈']],
  ['terminal', ['终端', '›_']], ['problems', ['问题', '○']], ['inspector', ['检查器', '◎']],
]);
const ZONE_NAMES = new Map([
  ['center', '合并标签'], ['left', '左侧停靠'], ['right', '右侧停靠'],
  ['top', '上方停靠'], ['bottom', '下方停靠'],
]);
const tabName = (id) => TAB_INFO.get(id)?.[0] ?? id;
const groupName = (id) => GROUP_NAMES.get(id) ?? id;
const axisName = (axis) => axis === 'horizontal' ? '左右分割' : '上下分割';
const tab = (id, width, height) => ({ id, width, height, closed: false });
const group = (id, ...tabs) => ({ type: 'group', id, tabs, active: tabs[0].id });
const split = (id, axis, ratio, first, second) => ({ type: 'split', id, axis, ratio, first, second });

function preset(name) {
  const files = group('explorer-group', tab('files', 145, 110), tab('outline', 130, 100));
  const editor = group('editor-group', tab('main.mbt', 260, 165), tab('workspace.mbt', 260, 165));
  const terminal = group('terminal-group', tab('terminal', 190, 88), tab('problems', 150, 80));
  const inspect = group('inspector-group', tab('inspector', 155, 120));
  const debug = name === 'debug';
  const root = split('root-split', 'horizontal', 2050, files, debug
    ? split('main-split', 'horizontal', 6800, editor, split('tools-split', 'vertical', 5600, inspect, terminal))
    : split('main-split', 'horizontal', 7650, split('editor-split', 'vertical', 6800, editor, terminal), inspect));
  return {
    workspace: { schema: 1, root }, ...NORMAL, hidden: [], preset: name,
    policyPreset: name, priorities: FOLD_POLICIES[name], manual: [], sizing: {}, locked: [], overlays: {},
  };
}
const CODE = new Map([
  ['main.mbt', [
    [['// MoonDock · 工作区示例', 'token-comment']], [''],
    [['fn', 'token-keyword'], ' main {'],
    ['  let viewport = { width: ', ['960', 'token-literal'], ', height: ', ['490', 'token-literal'], ' }'],
    ['  let workspace = example_workspace()'], [''],
    [['  // 布局由引擎求解，界面仅呈现矩形。', 'token-comment']],
    ['  let result = workspace.solve(viewport, divider=6)'],
    ['  inspect(result)'], ['}'],
  ]],
  ['workspace.mbt', [
    [['// 一个标签组可以包含多个面板', 'token-comment']], [''],
    [['fn', 'token-keyword'], ' example_workspace() -> Workspace {'],
    ['  let editor = group(', ['"editor"', 'token-literal'], ')'],
    ['  let files = group(', ['"explorer"', 'token-literal'], ')'],
    ['  split_horizontal(files, editor)'], ['}'],
  ]],
]);

export { NORMAL, COMPACT, FOLD_POLICIES, TAB_INFO, ZONE_NAMES, tabName, groupName, axisName, preset, CODE };
