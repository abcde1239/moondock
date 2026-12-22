// Run after playground/build.ps1. Timings include JS, DOM updates and forced
// style/layout, not compositor paint, loading, or a simulated frame rate.
import { chromium } from 'playwright-core';
import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';

const browser = await chromium.launch({ channel: process.env.MOONDOCK_BROWSER_CHANNEL || 'chrome' });
try {
  const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
  await page.route('**/*', async route => {
    const { pathname } = new URL(route.request().url());
    if (pathname === '/') return route.fulfill({ contentType: 'text/html',
      body: '<!doctype html><link rel="stylesheet" href="/dist/web/style.css"><div style="width:1500px;height:920px"></div>' });
    if (!/^\/(engine\.js|dist\/web\/[a-z-]+\.(css|js))$/.test(pathname)) return route.abort();
    const body = await readFile(new URL(`../../playground${pathname}`, import.meta.url));
    await route.fulfill({ body, contentType: pathname.endsWith('.css') ? 'text/css' : 'text/javascript' });
  });
  await page.goto('http://127.0.0.1/');
  for (const count of [16, 64, 128]) {
    const result = await page.evaluate(async count => {
      const { createDock } = await import('/dist/web/index.js');
      const { dispatch } = await import('/engine.js');
      const container = document.querySelector('div');
      const dock = createDock({ container, dispatch });
      dock.registerPanel('text', { mount(node, { id }) { node.textContent = id; } });
      const doc = dock.snapshot();
      function tree(start, n, horizontal) {
        if (n === 1) {
          const id = `tab-${start}`;
          doc.panels[id] = { component: 'text', title: id, data: null };
          return { type: 'group', id: `g${start}`, active: id, tabs: [{ id, width: 32, height: 24, closed: false }] };
        }
        const half = n / 2;
        return { type: 'split', id: `s${start + half}`, axis: horizontal ? 'horizontal' : 'vertical', ratio: 5000,
          first: tree(start, half, !horizontal), second: tree(start + half, half, !horizontal) };
      }
      doc.layout.root = tree(0, count, true);
      dock.restore(doc);
      const anchor = container.querySelector('.md-panel');
      const original = new Set(container.querySelectorAll('.md-divider'));
      function median(fn) {
        const samples = [];
        for (let i = 0; i < 14; i++) {
          const start = performance.now();
          fn(i);
          anchor.getBoundingClientRect();
          if (i >= 3) samples.push(performance.now() - start);
        }
        return +samples.sort((a, b) => a - b)[5].toFixed(2);
      }
      const resizeMs = median(i => dock.resize(1480 + i, 920));
      const themeMs = median(i => dock.execute({ type: 'theme', value: i % 2 ? 'dark' : 'light' }));
      const retained = [...container.querySelectorAll('.md-divider')].filter(d => original.has(d)).length;
      const panels = container.querySelectorAll('.md-panel').length;
      dock.dispose();
      return { panels, resizeMs, themeMs, retained };
    }, count);
    assert.equal(result.panels, count);
    console.log(result);
  }
} finally { await browser.close(); }
