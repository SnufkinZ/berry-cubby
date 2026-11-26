/** Run against a development Metro server. A fresh Chrome context isolates this install. */
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';

const base = process.argv[2] ?? 'http://127.0.0.1:8187';
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const context = await browser.newContext({ locale: 'en-US' });
context.setDefaultTimeout(60000);
const errors = [];
context.on('weberror', (e) => errors.push(String(e.error())));
let page = await context.newPage();
const text = (t) => page.getByText(t, { exact: true }).last();
const tap = (t) => text(t).click();
async function gallery() {
  await page.goto(base + '/dev');
  // Cold launch puts Today below the deep link, remounting the gallery once.
  await page.waitForFunction(() => window.history.length > 1);
  const head = page.getByText(/^Head \d+ · Undo/);
  for (let i = 0; i < 8; i++) {
    await page.getByRole('button', { name: 'Room history', exact: true }).last().click();
    if (await head.isVisible()) return;
    try {
      await head.waitFor({ timeout: 1500 });
      return;
    } catch {}
  }
  throw Error('History panel did not open');
}
try {
  await gallery();
  await tap('Run device checks');
  const checks = page.getByText(/CHECKS COMPLETE|CHECKS FAILED/).last();
  await page.waitForFunction(
    () => /CHECKS COMPLETE|CHECKS FAILED/.test(document.body.innerText),
    {},
    { timeout: 120000 },
  );
  const result = await checks.innerText();
  assert.ok(result.endsWith('CHECKS COMPLETE'), result);
  for (const n of [1, 2, 3, 4, 5, 6, 8, 10, 11, 12])
    assert.match(result, new RegExp('PASS ' + n + '(?!\\d)'));
  console.log(result);
  await tap('Test typing on Today');
  const draft = page.getByRole('textbox').last(),
    title = 'History ' + Date.now();
  await draft.fill(title);
  await page.getByText(/^Reloaded v\d+/).waitFor();
  assert.equal(await draft.inputValue(), title);
  await tap('Save');
  await page.goto(base + '/room/today');
  await text(title).waitFor();
  assert.equal(await page.getByText(title, { exact: true }).count(), 1);
  console.log('PASS 7 · add sheet, reload, single task');
  await gallery();
  await tap('Apply sample');
  const edited = await page.getByText(/^Document SHA-256 /).innerText();
  const version = (await page.getByText(/^Head \d+ · Undo/).innerText()).match(/^Head (\d+)/)[1];
  await tap('Save layout');
  await text('Restore calm (v' + version + ')').waitFor();
  await tap('Undo');
  await page.getByText(/^Head \d+ · Undo \d+ · Redo \d+$/).waitFor();
  await page
    .getByText(/^Restore calm \(v\d+\)$/)
    .last()
    .waitFor();
  const fingerprint = await page.getByText(/^SHA-256 /).innerText();
  const undone = await page.getByText(/^Document SHA-256 /).innerText();
  assert.notEqual(edited, undone);
  await page.close();
  page = await context.newPage();
  await gallery();
  await text(fingerprint).waitFor();
  await tap('Redo');
  await text(edited).waitFor();
  await tap('Undo');
  await text(undone).waitFor();
  assert.deepEqual(errors, []);
  console.log('PASS 9 · ' + fingerprint);
} catch (e) {
  console.error((await page.locator('body').innerText()).slice(-3500));
  throw e;
} finally {
  await browser.close();
}
