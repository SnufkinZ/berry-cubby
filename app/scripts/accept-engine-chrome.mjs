/** Run against an Expo web export: node scripts/accept-engine-chrome.mjs <export-directory> [mount-path]. */
import { chromium } from 'playwright-core';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import assert from 'node:assert/strict';

const root = resolve(process.argv[2] ?? 'dist');
const mount = (process.argv[3] ?? '/').replace(/\/+$/, '') + '/';
const served = new Set();
const mime = { '.html': 'text/html', '.js': 'application/javascript', '.mjs': 'application/javascript',
  '.wasm': 'application/wasm', '.ttf': 'font/ttf', '.json': 'application/json', '.png': 'image/png' };
const server = createServer(async (req, res) => {
  try {
    const path = new URL(req.url, 'http://localhost').pathname;
    if (!path.startsWith(mount)) throw new Error('Outside mount');
    const file = resolve(root, decodeURIComponent(path.slice(mount.length)) || 'index.html');
    if (!file.startsWith(root + sep)) throw new Error('Invalid path');
    const body = await readFile(file).catch(error => {
      if (req.headers.accept?.includes('text/html') && !extname(file)) return readFile(resolve(root, 'index.html'));
      throw error;
    });
    served.add(path);
    res.writeHead(200, { 'content-type': mime[extname(file)] || (req.headers.accept?.includes('text/html') ? 'text/html' : 'application/octet-stream'),
      'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'credentialless' }).end(body);
  } catch { res.writeHead(404).end(); }
});
server.listen(0, '127.0.0.1');
await once(server, 'listening');
let browser;
let page;
const warnings = [];
try {
  browser = await chromium.launch({ channel: 'chrome', headless: true });
  page = await browser.newPage({ locale: 'en-US' });
  page.setDefaultTimeout(15000);
  const errors = [];
  page.on('console', msg => {
    if (msg.type() === 'warning' || msg.type() === 'error') {
      warnings.push(msg.text());
      if (warnings.length > 12) warnings.shift();
    }
  });
  page.on('pageerror', e => errors.push(e.message));
  await page.goto('http://127.0.0.1:' + server.address().port + mount);
  const label = text => page.getByText(text, { exact: true }).first();
  const tap = text => label(text).click();
  const seen = text => label(text).waitFor({ state: 'visible' });
  if (process.argv.includes('--today')) {
    await tap('Add a task');
    await page.getByPlaceholder('e.g. Buy milk').fill('Persistent test task');
    await tap('Save');
    await seen('Persistent test task');
    await seen('1 thing left today. One at a time.');
    await page.reload();
    await tap('Persistent test task');
    await page.getByRole('checkbox').click();
    await tap('Back to the list');
    await seen('0 things left today. One at a time.');
    await page.reload();
    await seen('Persistent test task');
    await seen('0 things left today. One at a time.');
    if (process.argv.includes('--bulk')) {
      for (let index = 1; index <= 500; index++) {
        await tap('Add a task');
        const title = 'Task ' + index;
        await page.getByPlaceholder('e.g. Buy milk').fill(title);
        await tap('Save');
        await seen(title);
      }
      await page.reload();
      await seen('500 things left today. One at a time.');
      for (let batch = 0; batch < 25; batch++) {
        await tap('Next tasks');
        await seen(batch === 24 ? 'Persistent test task' : 'Task ' + (480 - batch * 20));
      }
      await tap('Persistent test task');
      await page.getByRole('checkbox', { checked: true }).waitFor();
      console.log('501 tasks reopened in Chrome; the oldest task remained accessible and completed');
    }
    assert.deepEqual(errors, []);
    console.log('Today task, completion and total survived reload in Chrome');
  } else {
  await tap('Rooms');
  await seen('serendipity');
  await tap('Test rollback');
  await page.getByText(/faults · engine_error/).waitFor();
  const cards = [['serendipity','finding something good by chance'], ['meticulous','very careful about small details'],
    ['resilient','able to recover quickly'], ['candid','honest and direct']];
  for (const [i, [front, back]] of cards.entries()) {
    await tap(front); await seen(back); await tap(i === 1 ? 'Forgot' : 'Got it');
  }
  await seen('Round done! 1 word comes back next round.');
  await tap('Next round'); await tap('meticulous'); await seen(cards[1][1]); await tap('Got it');
  await seen('Round done! 0 words come back next round.');
  await tap('Next round'); await seen('serendipity');
  await tap('Test time limit'); await page.getByText(/faults · engine_timeout/).waitFor();
  await tap('serendipity'); await seen(cards[0][1]);
  await tap('Test memory limit'); await page.getByText(/faults · engine_memory/).waitFor();
  await seen('This room is paused.'); await tap('Retry'); await seen('Test rollback');
  await tap('Test stack limit'); await page.getByText(/faults · engine_stack/).waitFor();
  await tap(cards[0][1]); await seen('serendipity');
  assert.equal(await page.getByText(/engine_crash/).count(), 0);
  await tap('serendipity'); await tap('Got it'); await tap('meticulous');
  await seen(cards[1][1]); await seen('1 / 4');
  // Browsers provide no exit event when a dedicated Worker closes itself.
  const owner = page.workers().find(worker => worker.url().endsWith('/engine/worker.mjs'));
  assert.ok(owner);
  await owner.evaluate(() => { self.close(); });
  await tap('Test rollback');
  await page.getByText(/flashcards · engine_crash/).waitFor();
  await page.waitForFunction(() => !document.body.innerText.includes('This room is paused.'));
  await seen(cards[1][1]); await seen('1 / 4');
  await tap('Got it'); await seen('resilient'); await seen('2 / 4');
  // Capture browser click dispatch to the DOM change, using the page's clock for both ends.
  const flipDomMs = [];
  for (let i = 0; i < 24; i++) {
    const [from, to] = i % 2 ? [cards[2][1], cards[2][0]] : cards[2];
    await page.evaluate(target => {
      window.flipSample = null;
      document.addEventListener('click', () => {
        const start = performance.now();
        const observer = new MutationObserver(() => {
          if (document.body.innerText.split('\n').includes(target)) {
            const elapsed = performance.now() - start;
            observer.disconnect();
            window.flipSample = elapsed;
          }
        });
        observer.observe(document.body, { subtree: true, childList: true, characterData: true });
      }, { capture: true, once: true });
    }, to);
    await tap(from);
    await seen(to);
    await page.waitForFunction(() => typeof window.flipSample === 'number');
    flipDomMs.push(await page.evaluate(() => window.flipSample));
  }
  assert.deepEqual(errors, []);
  for (const asset of ['worker.mjs','quickjs.wasm']) assert.ok(served.has(mount + 'engine/' + asset), asset);
  console.log(JSON.stringify({ browser: browser.version(), mount, cards: 4, forgotten: 'meticulous',
    practiced: true, restarted: true, neighborFlipped: true, faults: ['error','timeout','memory','stack'],
    retry: true, workerRestarted: true, pageErrors: errors, flipDomMs }));
  }
} catch (error) {
  console.error(warnings.join('\n'));
  console.error((await page?.locator('body').innerText())?.slice(-3200));
  throw error;
} finally { if (browser) await browser.close(); server.close(); }
