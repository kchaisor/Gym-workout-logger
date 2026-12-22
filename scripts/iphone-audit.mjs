// Drives the built app in an iPhone-sized browser against a throwaway in-memory server.
// Run `npm run build` first, then: npm run audit:iphone -- [folder for screenshots]
// CHROMIUM_PATH points it at a browser other than the one Playwright downloads.
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, devices } from 'playwright';
import { createApp } from '../dist-server/server/app.js';
import { MemoryGymRepository } from '../dist-server/server/db/memoryRepository.js';

const path = (relative) => fileURLToPath(new URL(relative, import.meta.url));
const outDir = process.argv[2] ?? join(tmpdir(), 'gym-iphone-audit');
mkdirSync(outDir, { recursive: true });

const server = createApp({ repo: new MemoryGymRepository(), staticDir: path('../dist') });
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const origin = `http://127.0.0.1:${server.address().port}`;

async function call(method, route, body) {
  const response = await fetch(origin + route, { method, body: body && JSON.stringify(body) });
  const data = await response.json();
  assert.ok(response.ok, `${method} ${route}: ${data.error}`);
  return data;
}

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
const context = await browser.newContext({
  ...devices['iPhone 13'],
  viewport: { width: 390, height: 844 },
  serviceWorkers: 'block',
});
const page = await context.newPage();
page.setDefaultTimeout(5_000);
const problems = [];
page.on('pageerror', (error) => problems.push(`Page error: ${error.message}`));
page.on('console', (message) => {
  if (message.type() === 'error') problems.push(`Console: ${message.text()}`);
});
const touch = await context.newCDPSession(page);

const button = (name, exact = true) => page.getByRole('button', { name, exact });

/** Checks what is on screen for sideways scrolling and small touch targets. */
async function inspect(name) {
  await page.waitForTimeout(250);
  await page.screenshot({ path: join(outDir, `${name}.png`) });
  const found = await page.evaluate(() => {
    const issues = [];
    for (const element of [document.documentElement, ...document.querySelectorAll('.main, .sheet')]) {
      if (element.scrollWidth > element.clientWidth) {
        issues.push(`scrolls sideways: ${element.className || element.tagName}`);
      }
    }
    for (const element of document.querySelectorAll('button, a, input, textarea')) {
      // A label around a control is its real touch target.
      const box = (element.closest('label') ?? element).getBoundingClientRect();
      const label = element.getAttribute('aria-label') ?? element.textContent;
      if (box.width === 0) continue;
      if (box.width < 44 || box.height < 44) {
        issues.push(`${Math.round(box.width)}×${Math.round(box.height)} target: ${label}`);
      }
      if (box.right > window.innerWidth + 0.5) issues.push(`off the right edge: ${label}`);
    }
    return issues;
  });
  problems.push(...found.map((issue) => `${name}: ${issue}`));
}

/** A real finger: unlike the mouse, it is subject to the browser's own scroll handling. */
async function swipe(locator, dx, dy = 0) {
  await locator.scrollIntoViewIfNeeded();
  const box = await locator.boundingBox();
  const from = { x: box.x + box.width * 0.8, y: box.y + box.height / 2 };
  await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [from] });
  for (let i = 1; i <= 10; i += 1) {
    const point = { x: from.x + (dx * i) / 10, y: from.y + (dy * i) / 10 };
    await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [point] });
  }
  await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}

async function step(name, work) {
  try {
    await work();
    console.log(`ok    ${name}`);
  } catch (error) {
    problems.push(`${name}: ${error.message}`);
    console.log(`FAIL  ${name}`);
    await page.screenshot({ path: join(outDir, `failed-${problems.length}.png`) });
  }
}

const sets = page.locator('.sets .set-row');
const workoutRows = page.locator('.history');

try {
  await page.goto(origin);

  await step('empty start screen', async () => {
    await page.getByText('No training days yet').waitFor();
    await inspect('01-empty');
  });

  await step('import v1 history from a file, then again', async () => {
    await button('Import history').tap();
    const file = path('./fixtures/hybrid-demo-state.json');
    await page.locator('input[type=file]').setInputFiles(file);
    await page.getByText('Import finished').waitFor();
    await inspect('02-imported');
    await page.getByLabel('Or paste the backup').fill(readFileSync(file, 'utf8'));
    await button('Import pasted backup').tap();
    await page.getByText('Already imported').waitFor();
  });

  await step('add a target by hand', async () => {
    await button('+ Target').tap();
    await page.getByLabel('Exercise').fill('Overhead cable triceps extension');
    await page.getByLabel('Weight (kg)').fill('22,5');
    await page.getByLabel('Reps').fill('12');
    await page.getByLabel('RPE (optional)').fill('8');
    await inspect('03-target-form');
    await button('Save target').tap();
    await page.getByText('22.5 kg · 3 × 12 · RPE 8').waitFor();
    await page.locator('.main').evaluate((element) => element.scrollTo(0, 0));
    await inspect('04-settings');
  });

  await step('create a day and start it in one tap', async () => {
    // Imported history can include a workout still under way; close it first.
    for (const workout of (await call('GET', '/api/workouts')).workouts) {
      if (!workout.completed_at) await call('POST', `/api/workouts/${workout.id}/complete`);
    }
    await button('Program').tap();
    await button('+ New day').tap();
    await page.getByLabel('Name').fill('Arms');
    for (const name of ['Barbell curl', 'Overhead cable triceps extension']) {
      await button('+ Add exercise').tap();
      await page.getByLabel('Exercise name').fill(name);
      await inspect('05-picker');
      await page.locator('.pick').first().tap();
    }
    await button('Move Overhead cable triceps extension up').tap();
    await inspect('06-day-editor');
    await button('Save day').tap();
    await button('Start Arms').waitFor();
    await inspect('07-program');
    await button('Start Arms').tap();
    await page.getByRole('heading', { name: 'Arms' }).waitFor();
  });

  await step('target pre-fills the form, and Apply brings it back', async () => {
    const weight = page.getByLabel('Weight (kg)', { exact: true });
    await page.getByText('Liftwright target').waitFor();
    assert.equal(await weight.inputValue(), '22.5');
    assert.equal(await weight.getAttribute('inputmode'), 'decimal');
    await button('Weight (kg): 2.5 more').tap();
    assert.equal(await weight.inputValue(), '25');
    await button('Apply target for Overhead cable triceps extension').tap();
    assert.equal(await weight.inputValue(), '22.5');
    assert.equal(await page.getByLabel('Reps', { exact: true }).inputValue(), '12');
    await inspect('08-workout');
  });

  await step('logging sets starts the rest timer', async () => {
    await button('Log set 1').tap();
    await button('Log set 2').tap();
    await button('Log set 3').waitFor();
    assert.equal(await sets.count(), 2);
    await button('60s').tap();
    await button('Add 15 seconds').tap();
    assert.match(await page.locator('.rest-clock').innerText(), /^1:1\d$/);
    await inspect('09-resting');
    await button('Skip').tap();
    assert.equal(await page.locator('.rest-bar').count(), 0);
  });

  await step('partial swipe reveals Delete, and Undo restores the set', async () => {
    await swipe(sets.first(), -70);
    const reveal = page.locator('.swipe-delete');
    await reveal.waitFor();
    await inspect('10-swipe');
    await reveal.tap();
    await button('Undo').waitFor();
    await page.waitForFunction(() => document.querySelectorAll('.sets .set-row').length === 1);
    await inspect('11-undo');
    await button('Undo').tap();
    await page.waitForFunction(() => document.querySelectorAll('.sets .set-row').length === 2);
  });

  await step('full swipe and the plain button delete too', async () => {
    await swipe(sets.first(), -300);
    await page.waitForFunction(() => document.querySelectorAll('.sets .set-row').length === 1);
    await button('Undo').tap();
    await page.waitForFunction(() => document.querySelectorAll('.sets .set-row').length === 2);
    await button('Delete set 2').tap();
    await page.waitForFunction(() => document.querySelectorAll('.sets .set-row').length === 1);
    await button('Undo').tap();
    await page.waitForFunction(() => document.querySelectorAll('.sets .set-row').length === 2);
  });

  await step('a vertical drag scrolls instead of swiping', async () => {
    await swipe(sets.first(), -6, -120);
    assert.equal(await page.locator('.swipe-delete').count(), 0);
  });

  await step('edit a logged set', async () => {
    await button('Edit set 2: 22.5 kg × 12').tap();
    assert.equal(await button('Log set 3').count(), 0);
    await button('Reps: 1 less').tap();
    await inspect('12-edit-set');
    await button('Save set 2').tap();
    await button('Edit set 2: 22.5 kg × 11').waitFor();
  });

  await step('add an exercise on the fly; it survives a reload', async () => {
    await button('+ Add exercise').tap();
    await page.getByLabel('Exercise name').fill('Face pull');
    await button('Add “Face pull”').tap();
    await page.getByRole('heading', { name: 'Face pull' }).waitFor();
    await page.reload();
    await page.getByRole('heading', { name: 'Face pull' }).waitFor();
    assert.equal(await sets.count(), 2);
  });

  await step('a set that never got an answer is not cleared', async () => {
    const before = await page.getByLabel('Weight (kg)', { exact: true }).inputValue();
    const seen = problems.length;
    await page.route('**/sets', (route) => route.abort());
    await button('Log set 3').tap();
    await page.getByText('may not be saved').waitFor();
    assert.equal(await page.getByLabel('Weight (kg)', { exact: true }).inputValue(), before);
    await page.unroute('**/sets');
    // The browser logs the request this step broke on purpose.
    problems.splice(seen);
  });

  await step('finish, even with a double tap', async () => {
    const finish = button('Finish workout');
    await finish.scrollIntoViewIfNeeded();
    await finish.evaluate((element) => {
      element.click();
      element.click();
    });
    await page.getByText('Queued').waitFor();
    await inspect('13-summary');
    await button('Send now').tap();
    await page.getByText('not connected yet').waitFor();
    await button('Done').tap();
    await page.getByRole('heading', { name: 'Start a workout' }).waitFor();
    await inspect('14-start');
  });

  await step('history: expand, swipe to delete, undo', async () => {
    await button('Progress').tap();
    await workoutRows.first().waitFor();
    const count = await workoutRows.count();
    const gone = (n) =>
      page.waitForFunction((want) => document.querySelectorAll('.history').length === want, n);
    await workoutRows.first().getByRole('button').first().tap();
    await button('Delete workout').waitFor();
    await inspect('15-history');
    await button('Delete workout').tap();
    await gone(count - 1);
    await button('Undo').tap();
    await gone(count);
    await swipe(page.locator('.history-head').first(), -300);
    await gone(count - 1);
    await button('Undo').tap();
    await gone(count);
  });

  await step('records and exercise history', async () => {
    await button('Personal records').tap();
    await page.locator('.record-card').first().waitFor();
    await inspect('16-records');
    await page.locator('.record-card').first().tap();
    await page.locator('.session').first().waitFor();
    await inspect('17-exercise');
  });

  await step('sync panel lists the finished workout', async () => {
    await button('Settings').tap();
    await button('Dispatch / Retry now').tap();
    await page.getByText('Liftwright is not connected yet').waitFor();
    await page.locator('.rows .badge').first().waitFor();
    await inspect('18-sync');
  });
} finally {
  await browser.close();
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
}

console.log(`Screenshots in ${outDir}`);
if (problems.length > 0) {
  console.error(`\n${problems.length} problem(s):\n- ${[...new Set(problems)].join('\n- ')}`);
  process.exitCode = 1;
}
