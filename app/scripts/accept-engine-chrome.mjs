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
    const body = await readFile(file);
    served.add(path);
    res.writeHead(200, { 'content-type': mime[extname(file)] || 'application/octet-stream' }).end(body);
  } catch { res.writeHead(404).end(); }
});
server.listen(0, '127.0.0.1');
await once(server, 'listening');
let browser;
let page;
try {
  browser = await chromium.launch({ channel: 'chrome', headless: true });
  page = await browser.newPage({ locale: 'en-US' });
  page.setDefaultTimeout(15000);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto('http://127.0.0.1:' + server.address().port + mount);
  const label = text => page.getByText(text, { exact: true }).first();
  const tap = text => label(text).click();
  const seen = text => label(text).waitFor({ state: 'visible' });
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
} catch (error) {
  console.error((await page?.locator('body').innerText())?.slice(-3200));
  throw error;
} finally { if (browser) await browser.close(); server.close(); }
