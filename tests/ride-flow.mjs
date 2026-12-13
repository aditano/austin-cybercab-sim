import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
const browser = await chromium.launch({ headless: true, args: ['--use-gl=angle', '--use-angle=swiftshader'] });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
page.setDefaultTimeout(60000);
const errors = [];
page.on('pageerror', error => errors.push(error.message));
await page.addInitScript(() => {
  window.__cybercabPause = true;
  sessionStorage.removeItem('cybercab-ride');
});
{
  const raw = process.env.SIM_URL || 'http://localhost:5173';
  const url = new URL(raw);
  if (!url.searchParams.has('webgpu')) url.searchParams.set('webgpu', '0');
  await page.goto(url.toString(), { waitUntil: 'domcontentloaded' });
}
await page.waitForFunction(() => typeof window.advanceTime === 'function');
await page.waitForTimeout(1500);
const state = () => page.evaluate(() => JSON.parse(window.render_game_to_text()));
const advance = ms => page.evaluate(ms => window.advanceTime(ms), ms);
const click = id => page.locator(id).click({ force: true, timeout: 15000 });
await page.selectOption('#destination', 'airport');
assert.equal(await page.locator('#destination').inputValue(), 'airport');
assert.equal(await page.locator('#request').isDisabled(), true, 'airport has no modeled route');
assert.match(await page.locator('.route-row').nth(1).innerText(), /Austin-Bergstrom/);
await page.selectOption('#destination', 'roundrock');
assert.equal(await page.locator('#request').isDisabled(), true, 'out-of-area destination should disable Confirm');
await page.selectOption('#destination', 'congress');
assert.equal(await page.locator('#request').isDisabled(), false);
await fs.mkdir('output/validation', { recursive: true });
await page.screenshot({ path: 'output/validation/01-request.png', timeout: 15000 }).catch(() => {});
await click('#request');
assert.equal((await state()).phase, 'dispatch');
const marker = page.locator('#phone-map [data-cab]');
const beforeApproach = await marker.getAttribute('cy');
await advance(1500);
assert.notEqual(await marker.getAttribute('cy'), beforeApproach);
assert.ok(await marker.evaluate(el => {
  const box = el.getBoundingClientRect();
  return !!document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)?.closest('.map');
}), 'the dispatch map is covered by the phone sheet');
await click('#cancel');
assert.equal((await state()).phase, 'explore');
await click('#request');
await advance(14000);
const picked = await state();
assert.equal(picked.phase, 'pickup');
assert.equal(picked.megalamp, 'Violet');
assert.equal(picked.geofence, true);
assert.ok(picked.cameraGap > 5.5 && picked.cameraGap < 18, `chase camera clipped the cab (${picked.cameraGap} m)`);
assert.ok(Math.abs(picked.vehicle[1] - 0.16) < 0.05, `cab not on the road (y=${picked.vehicle[1]})`);
assert.ok(picked.door > 0.45, `curb door did not open (${picked.door})`);
assert.equal(picked.lights.pickup, true);
assert.equal(picked.lights.hazard, true);
assert.equal(picked.lights.megalamp, true);
assert.equal(picked.lights.teal, 0);
await page.screenshot({ path: 'output/validation/02-pickup.png', timeout: 15000 }).catch(() => {});
await click('#enter');
await advance(2000);
assert.equal((await state()).phase, 'boarded');
await click('#temp-up');
assert.equal((await state()).temperature, 22);
await click('#temp-down');
assert.equal((await state()).temperature, 21);
await click('#music');
assert.equal(await page.locator('#start-ride').isDisabled(), true);
await click('#buckle');
assert.equal((await state()).belted, true);
await click('#buckle');
assert.equal((await state()).belted, true);
await advance(1500);
await click('#start-ride');
await advance(4000);
assert.equal((await state()).phase, 'ride');
const rollingFrom = (await state()).distance;
await advance(8000);
const rolling = await state();
assert.ok(rolling.distance > rollingFrom + 20, `ride did not get up to speed (${rolling.distance - rollingFrom} m)`);
assert.ok(Math.abs(rolling.wheelSpin) > 0.5, `wheels did not roll (${rolling.wheelSpin})`);
assert.ok(rolling.cameraGap > 5.5, `ride camera clipped the cab (${rolling.cameraGap} m)`);
await click('#pause');
await advance(2500);
const stopped = (await state()).distance;
await advance(2000);
assert.equal((await state()).distance, stopped);
await click('#pause');
await advance(4000);
assert.ok((await state()).distance > stopped);
await page.screenshot({ path: 'output/validation/03-cabin.png', timeout: 15000 }).catch(() => {});
await advance(180000);
assert.equal((await state()).phase, 'arrived');
assert.ok((await state()).door < 0.2, `arrival opened the door early (${(await state()).door})`);
await page.screenshot({ path: 'output/validation/04-arrived.png', timeout: 15000 }).catch(() => {});
await click('#exit-cabin');
assert.equal((await state()).phase, 'exited');
await click('#finish');
assert.equal((await state()).phase, 'complete');
await click('#restart');
assert.equal((await state()).phase, 'explore');
assert.ok((await state()).distance > 0);
await advance(2000);
const walkFrom = (await state()).position;
await page.keyboard.down('w');
await advance(700);
await page.keyboard.up('w');
const walkTo = (await state()).position;
const walked = Math.hypot(walkTo[0] - walkFrom[0], walkTo[2] - walkFrom[2]);
assert.ok(walked > 0.45, `WASD walk was dead (${walked.toFixed(2)} m)`);
await advance(2000);
const settledPosition = (await state()).position;
const settledWalk = Math.hypot(settledPosition[0] - walkFrom[0], settledPosition[2] - walkFrom[2]);
assert.ok(settledWalk <= 3.5, `WASD walk overshot after settling (${settledWalk.toFixed(2)} m)`);
console.log(`Settled walk: ${settledWalk.toFixed(2)} m in 700 ms`);
await page.keyboard.press('p');
assert.equal(await page.locator('#phone').isVisible(), false);
await page.keyboard.press('p');
assert.equal(await page.locator('#phone').isVisible(), true);
await page.setViewportSize({ width: 390, height: 844 });
await page.screenshot({ path: 'output/validation/05-mobile.png', timeout: 15000 }).catch(() => {});
const mobileLayout = await page.evaluate(() => {
  const button = document.querySelector('#request').getBoundingClientRect();
  return {
    scrollWidth: document.documentElement.scrollWidth,
    width: window.innerWidth,
    buttonTop: button.top,
    buttonBottom: button.bottom,
    height: window.innerHeight,
  };
});
assert.ok(mobileLayout.scrollWidth <= mobileLayout.width, `mobile layout overflows horizontally (${mobileLayout.scrollWidth}px)`);
assert.ok(mobileLayout.buttonTop >= 0 && mobileLayout.buttonBottom <= mobileLayout.height,
  `Confirm is off-screen on mobile (${mobileLayout.buttonTop}-${mobileLayout.buttonBottom}px)`);
assert.deepEqual(errors, []);
console.log('PASS: destination gating, request/cancel, pickup, board, climate, audio, start, pause/resume, arrival, exit, restart, phone, megalamp, geofence, settled walking bounds, responsive layout. No page errors.');
await Promise.race([
  browser.close(),
  new Promise((resolve) => setTimeout(resolve, 4000)),
]);
process.exit(0);
