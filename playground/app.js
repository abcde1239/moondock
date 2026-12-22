import { DIVIDER, loadClient } from './src/client.js';
import { createControls, readyStatus, setStatus } from './src/controls.js';
import { $, element } from './src/dom.js';
import { bindFiles } from './src/files.js';
import { groupName, tabName } from './src/fixtures.js';
import { bindInput } from './src/input.js';
import { createScene, panelContent, setRect } from './src/scene.js';
import { createSession } from './src/session.js';
import { createTabManagement } from './src/tab-management.js';
import { createEventLog, createWorkspaceTools } from './src/workspace-tools.js';
import { createOverlays } from './overlays.js';
import * as presets from './presets.js';

const surface = $('surface');
const scene = $('scene');
const preview = $('preview');
const importDialog = $('import-dialog');
const request = await loadClient();
const { getState, dispatch: submit, preview: previewRequest, subscribe } = createSession({ request, onChange: render });
const statusText = () => readyStatus(getState(), DIVIDER);

function dispatch(command) {
  if (command.type !== 'select') input.stopGesture();
  return submit(command);
}
function apply(command, hint) {
  const result = dispatch(command);
  if (result.error) setStatus(hint ? `${hint} · ${result.error}` : result.error, 'error');
  return result;
}
function changeOverlay(command) {
  const { error } = dispatch(command);
  if (!error) return true;
  const message = error.startsWith('该组已锁定') || error.startsWith('浮动或侧栏位置无效') ? error
    : `无法更改停靠模式，请放大视口或调整组尺寸与折叠策略。 · ${error}`;
  setStatus(message, 'error');
  controls.showGroupToolError(message);
  return false;
}

const overlaysUI = createOverlays({
  surface, panelContent, tabName, groupName, apply,
  activate: (id) => !apply({ type: 'activate', id }).error,
  update: (id, rect) => changeOverlay({ type: 'overlay', id, rect }),
});
const tabManagement = createTabManagement({ getState, apply, setStatus, revealTab: (id) => view.revealTab(id) });
const view = createScene({ surface, scene, overlaysUI, dispatch, apply, openTabManagement: tabManagement.open });
const workspaceTools = createWorkspaceTools({ getState, previewRequest, apply, setStatus, revealTab: view.revealTab });
createEventLog(subscribe);
const controls = createControls({ getState, dispatch, apply, focusTab: view.focusTab, choice: $('tab-choice'), changeOverlay, presets });
const input = bindInput({
  surface, scene, preview, importDialog, getState, apply, previewRequest,
  drawScene: (layout, motion) => view.renderScene(getState(), layout, motion),
  drawPreview: (rect) => setRect(preview, rect, getState()),
  focusTab: view.focusTab, setStatus, readyStatus: statusText,
});
bindFiles({ importDialog, getState, dispatch, stopGesture: input.stopGesture });

function render(state, type, previous) {
  if (type === 'overlay' && previous.layout === state.layout) {
    overlaysUI.render(state, state.maximizedGroup);
    controls.renderLayoutTools(state);
    setStatus(statusText());
    return;
  }
  if (type === 'select') {
    controls.renderMinimum(state);
    tabManagement.renderSelection(state);
    workspaceTools.renderSelection(state);
    view.renderTree(state);
    controls.renderLayoutTools(state);
    return;
  }
  if (type === 'maximize') {
    view.renderScene(state);
    controls.renderLayoutTools(state);
  } else {
    view.fitSurface(state);
    view.renderScene(state);
    controls.render(state);
    tabManagement.render(state);
    workspaceTools.render(state);
    view.renderTree(state);
  }
  setStatus(statusText());
}
new ResizeObserver(() => view.fitSurface(getState())).observe($('stage'));
$('engine-status').textContent = '引擎已加载';
$('engine-status').dataset.kind = 'ok';
for (const id of ['import-button', 'reset-button', 'presets', 'viewport-controls']) $(id).disabled = false;
if (apply({ type: 'initialize' }).error) {
  scene.replaceChildren(element('div', 'empty-board', '工作区未能初始化，请检查诊断或切换预设。'));
}
controls.refreshPresets();
