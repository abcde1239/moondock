import assert from 'node:assert/strict';

export const byId = (page, id) => page.locator(`#${id}`);
export const panel = (page, id) => page.locator(`#scene .panel[data-group-id="${id}"]`);
export const tab = (page, id) => page.locator(`#scene .tab-select[data-id="${id}"]`);
export const folded = (page, id) => page.locator(`#fold-reasons [data-group-id="${id}"]`);
export const noError = (page) => byId(page, 'status').getAttribute('data-kind').then((kind) => assert.notEqual(kind, 'error'));

export async function ready(page) {
  await page.waitForFunction(() => !document.querySelector('#export-button')?.disabled &&
    !!document.querySelector('#scene .panel'));
}

export async function sourceTree(page) {
  const [download] = await Promise.all([page.waitForEvent('download'), byId(page, 'export-button').click()]);
  const bytes = [];
  for await (const chunk of await download.createReadStream()) bytes.push(chunk);
  const tree = JSON.parse(Buffer.concat(bytes));
  assert.equal(tree.schema, 1);
  return tree;
}

export function sourceGroup(node, id) {
  if (node?.type === 'split') return sourceGroup(node.first, id) ?? sourceGroup(node.second, id);
  return node?.type === 'group' && node.id === id ? node : undefined;
}

export async function openTabManagement(page) {
  const management = byId(page, 'tab-management');
  if (!await management.evaluate((element) => element.open)) await management.locator('summary').click();
}

export async function addTab(page, id, groupId) {
  if (groupId !== undefined) await byId(page, 'add-tab-group').selectOption(groupId);
  await byId(page, 'add-tab-id').fill(id);
  await byId(page, 'add-tab').click();
}

export async function tools(page, id) {
  await byId(page, 'policy-group').selectOption(id);
  const options = byId(page, 'group-tools');
  if (!await options.evaluate((element) => element.open)) await options.locator('summary').click();
}

export async function bounds(locator) {
  await locator.waitFor({ state: 'visible' });
  const box = await locator.boundingBox();
  assert.ok(box?.width > 0 && box?.height > 0, 'expected a nonempty browser rectangle');
  return box;
}

export const tabItem = (page, id) => page.locator(`#scene .tab-item[data-tab-id="${id}"]`);
export const contextMenu = (page) => page.locator('.tab-context-menu[role="menu"]');
export const contextAction = (page, action) => contextMenu(page).locator(`[data-action="${action}"]`);
export const eventRows = (page) => page.locator('#workspace-event-list li[data-event-type][data-action]');

export async function openDisclosure(page, id) {
  const section = byId(page, id);
  if (!await section.evaluate((details) => details.open)) await section.locator(':scope > summary').click();
}

export async function choose(page, fields) {
  for (const [id, value] of Object.entries(fields)) await byId(page, id).selectOption(value);
}

export async function openContext(page, id) {
  await tab(page, id).click({ button: 'right' });
  await contextMenu(page).waitFor({ state: 'visible' });
}
