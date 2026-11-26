const captureFps = require('./captureFps.cjs');
/* Run from app/ with Metro on 8085. Optional CHROME_PATH points to Chromium. */
const { chromium } = require('playwright-core');
const fs = require('node:fs');
const { PNG } = require('pngjs');
const path = require('node:path');
const out = path.resolve('../local_notes/pixel_test/shader-spike');
(async () => {
  const browser = await chromium.launch({
    executablePath: process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe',
    headless: true, args: ['--enable-unsafe-swiftshader', '--disable-background-timer-throttling']
  });
  try {
    const page = await browser.newPage({ viewport: { width: 640, height: 1000 }, deviceScaleFactor: 2 });
    const data = { version: browser.version(), scenes: [], probe: [], errors: [] };
    page.on('pageerror', e => { data.errors.push(e.message); console.error(e.message) });
    page.on('console', m => { const s = m.text(); if (s.includes('SPIKE_DRAG ')) data.drag = JSON.parse(s.split('SPIKE_DRAG ')[1]); if (s.includes('SPIKE_PROBE ')) data.probe = JSON.parse(s.split('SPIKE_PROBE ')[1]); if (m.type() === 'error') console.error(s.slice(0, 300)) });
    await page.goto('http://localhost:8085/dev', { waitUntil: 'domcontentloaded', timeout: 180000 });
    await page.getByText('Shader', { exact: true }).first().click({ timeout: 150000 });
    const scene = page.getByTestId('spike-scene');
    await scene.locator('canvas').first().waitFor({ timeout: 90000 });
    await page.waitForTimeout(1800);
    const control = name => page.getByRole('button', { name, exact: true });
    const shoot = async name => { await page.waitForTimeout(350); await scene.screenshot({ path: path.join(out, name + '.png') }) };
    await shoot('web-evening');
    await control('Smooth normals').click();
    await shoot('web-faceted');
    await control('Smooth normals').click();
    const slider = await page.getByTestId('sky-slider').boundingBox();
    await page.mouse.click(slider.x + 1, slider.y + slider.height / 2);
    await shoot('web-day-shafts');
    await control('Shafts').click(); await shoot('web-day-no-shafts'); await control('Shafts').click();
    await page.mouse.click(slider.x + slider.width - 1, slider.y + slider.height / 2);
    await shoot('web-night');
    const box = await scene.boundingBox();
    const move = async (x, y) => page.mouse.move(box.x + box.width * x / 106, box.y + box.height * y / 96);
    await control('Time next drag').click(); await page.getByText('Drag armed').waitFor();
    await move(52, 12); await page.mouse.down(); await move(67, 46); await page.mouse.up();
    await shoot('web-lamp-moved');
    await control('Specular').click(); await shoot('web-no-specular'); await control('Specular').click();
    await control('Shadows').click(); await shoot('web-no-shadows'); await control('Shadows').click();
    await control('Shader').click();
    await shoot('web-stage-b');
    await control('Shader').click();
    await move(86, 82); await page.mouse.down(); await page.mouse.up();
    await shoot('web-water'); await control('Water').click(); await shoot('web-no-water'); await control('Water').click();
    await move(52, 12); await page.mouse.down(); await page.mouse.up();
    await page.mouse.click(slider.x + slider.width * 0.67, slider.y + slider.height / 2);

    // Water animates between captures. Ignore its two bounding boxes when
    // checking unrelated switches so a ripple cannot produce a false pass.
    const reference = PNG.sync.read(await scene.screenshot());
    data.effectPixels = {};
    for (const effect of ['Normals', 'Point lights', 'Shadows', 'Occlusion', 'Specular', 'Water', 'Glass', 'Shafts', 'Bloom', 'Haze', 'Grade', 'Time of day']) {
      await control(effect).click(); await page.waitForTimeout(120);
      const altered = PNG.sync.read(await scene.screenshot());
      let changed = 0;
      for (let y = 0; y < reference.height; y++)for (let x = 0; x < reference.width; x++) {
        const bx = x * 106 / reference.width, by = y * 96 / reference.height;
        const wet = (bx >= 20 && bx < 34 && by >= 62 && by < 67) || (bx >= 72 && bx < 102 && by >= 86 && by < 94);
        if ((effect === 'Water') !== wet) continue;
        const i = 4 * (y * reference.width + x);
        if ([0, 1, 2].some(k => Math.abs(reference.data[i + k] - altered.data[i + k]) > 3)) changed++;
      }
      data.effectPixels[effect] = changed;
      if (!changed) throw Error('No visible response for ' + effect);
      await control(effect).click();
    }

    const gpu = await browser.newBrowserCDPSession();
    data.gpu = (await gpu.send('SystemInfo.getInfo')).gpu.devices;
    // Count new captured canvas frames delivered by Chrome's video compositor.
    for (const name of ['All', 'Shadows', 'Water', 'Shafts', 'Bloom', 'Half resolution']) {
      if (name !== 'All') await control(name).click();
      await page.waitForTimeout(1000);
      const m = await captureFps(scene.locator('canvas'));
      data.scenes.push({ mode: name, ...m }); console.log(name, m.fps);
      if (name !== 'All') await control(name).click();
    }
    await control('Measure lamp move').click();
    await page.getByText(/Move to verified pixel:/).waitFor({ timeout: 60000 });
    console.log(await page.getByText(/Move to verified pixel:/).textContent());
    fs.writeFileSync(path.join(out, 'chrome.json'), JSON.stringify(data, null, 2));
  } finally { await browser.close() }
})().catch(e => { console.error(e); process.exitCode = 1 });
