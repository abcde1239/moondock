import { $, element } from './dom.js';

const FILE_LIMIT = 256 * 1024;

export function bindFiles({ importDialog, getState, dispatch, stopGesture }) {
  $('import-button').addEventListener('click', () => {
    stopGesture();
    $('import-form').reset();
    $('import-error').textContent = '';
    importDialog.showModal();
  });
  $('cancel-import').addEventListener('click', () => importDialog.close());
  $('import-file').addEventListener('change', async () => {
    const file = $('import-file').files[0];
    if (!file) return;
    try {
      if (file.size > FILE_LIMIT) throw new Error('JSON 文件不能超过 256 KiB。');
      const text = await file.text();
      if (importDialog.open && $('import-file').files[0] === file) {
        $('import-text').value = text;
        $('import-error').textContent = '';
      }
    } catch (error) {
      if (importDialog.open) $('import-error').textContent = error.message;
    }
  });
  $('import-form').addEventListener('submit', (event) => {
    event.preventDefault();
    try {
      const text = $('import-text').value;
      if (new Blob([text]).size > FILE_LIMIT) throw new Error('JSON 不能超过 256 KiB。');
      const workspace = JSON.parse(text.replace(/^\uFEFF/, ''));
      const { error } = dispatch({ type: 'import', workspace });
      if (error) throw new Error(error);
      importDialog.close();
    } catch (error) {
      $('import-error').textContent = error instanceof SyntaxError ? '无法解析 JSON。' : error.message;
    }
  });
  $('export-button').addEventListener('click', () => {
    const state = getState();
    if (!state.layout) return;
    const blob = new Blob([JSON.stringify(state.workspace, null, 2) + '\n'], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = element('a');
    link.href = url;
    link.download = 'moondock-workspace.json';
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
}
