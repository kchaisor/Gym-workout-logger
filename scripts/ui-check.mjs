// Drives the built app in a phone-sized browser, starting from data saved by an
// older version. Run `npm run build && npm run preview`, then `npm run check:ui`.
import { mkdirSync, readFileSync } from 'node:fs';
import { chromium, devices } from 'playwright';

const baseUrl = process.env.PREVIEW_URL ?? 'http://127.0.0.1:4173/Gym-workout-logger/';
const shotDir = process.env.SHOT_DIR;
const oldState = JSON.parse(
  readFileSync(new URL('./fixtures/hybrid-demo-state.json', import.meta.url), 'utf8'),
);
if (shotDir) mkdirSync(shotDir, { recursive: true });

const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || undefined,
});
const context = await browser.newContext({ ...devices['iPhone 13'], serviceWorkers: 'block' });
const page = await context.newPage();
page.setDefaultTimeout(4000);
const pageErrors = [];
page.on('pageerror', (err) => pageErrors.push(String(err)));
page.on('dialog', (dialog) => dialog.accept());

function readState() {
  return page.evaluate(
    () =>
      new Promise((resolve, reject) => {
        const open = indexedDB.open('gym-workout-logger', 1);
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const get = open.result.transaction('kv').objectStore('kv').get('state');
          get.onsuccess = () => {
            open.result.close();
            resolve(get.result);
          };
        };
      }),
  );
}

async function load(state) {
  await page.goto(baseUrl);
  await page.waitForSelector('.tab-bar');
  await page.evaluate(
    (value) =>
      new Promise((resolve, reject) => {
        const open = indexedDB.open('gym-workout-logger', 1);
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const tx = open.result.transaction('kv', 'readwrite');
          tx.objectStore('kv').put(value, 'state');
          tx.oncomplete = () => {
            open.result.close();
            resolve();
          };
        };
      }),
    state,
  );
  await page.reload();
  await page.waitForSelector('.tab-bar');
}

let failed = 0;
async function check(name, run) {
  try {
    await run();
    console.log(`ok    ${name}`);
  } catch (err) {
    failed += 1;
    console.log(`FAIL  ${name}\n      ${String(err).split('\n').slice(0, 3).join('\n      ')}`);
  }
  if (shotDir) {
    await page.screenshot({ path: `${shotDir}/${name.replace(/\W+/g, '-').toLowerCase()}.png` });
  }
}

function equal(actual, expected, what) {
  const [a, b] = [JSON.stringify(actual), JSON.stringify(expected)];
  if (a !== b) throw new Error(`${what}: expected ${b}, got ${a}`);
}

/** Poll stored state until it matches, since writes finish after the tap. */
async function stored(pick, expected, what) {
  let actual;
  for (let i = 0; i < 20; i += 1) {
    actual = pick(await readState());
    if (JSON.stringify(actual) === JSON.stringify(expected)) return;
    await page.waitForTimeout(50);
  }
  equal(actual, expected, what);
}

const button = (name) => page.getByRole('button', { name, exact: true });
const openCard = page.locator('.exercise.open');
const field = (name) => openCard.locator('.set-panel.current').getByLabel(name, { exact: true });

async function dragLeft(locator, distance) {
  await locator.evaluate((el) => el.scrollIntoView({ block: 'center' }));
  const box = await locator.boundingBox();
  const x = box.x + box.width * 0.75;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x - distance, y, { steps: 10 });
  await page.mouse.up();
}

const total = oldState.setEntries.length;
const now = new Date();
const state = structuredClone(oldState);
const openWorkout = state.sessions.find((item) => !item.endedAt);
openWorkout.startedAt = new Date(now - 20 * 60_000).toISOString();
state.setEntries
  .filter((set) => set.sessionId === openWorkout.id)
  .forEach((set) => (set.createdAt = now.toISOString()));
state.logDraft.restTimer = null;
state.logDraft.stickyByExercise = {};
await load(state);

await check('Old data opens with every set intact', async () => {
  const after = await readState();
  equal(after.setEntries, state.setEntries, 'sets');
  equal(after.sessions, state.sessions, 'sessions');
  equal(after.programExercises, state.programExercises, 'exercises');
});

await check('Changing only the weight keeps the reps', async () => {
  const reps = await field('Reps').inputValue();
  await button('Weight, kg: 2.5 more').tap();
  equal(await field('Reps').inputValue(), reps, 'reps');
  if (Number(reps) < 1) throw new Error('reps are not loggable');
});

await check('A typed decimal weight is logged and starts the rest timer', async () => {
  await field('Weight, kg').fill('81,25');
  await openCard.getByRole('button', { name: /^Log set/ }).tap();
  await page.waitForSelector('.rest-dock');
  await stored((s) => s.setEntries.length, total + 1, 'set count');
  await stored((s) => s.setEntries.at(-1).weight, 81.25, 'weight');
});

await check('An unusable weight is refused', async () => {
  await openCard.getByRole('button', { name: 'Add set' }).tap();
  await field('Weight, kg').fill('');
  await openCard.getByRole('button', { name: /^Log set/ }).tap();
  await page.waitForSelector('.exercise.open .form-error');
  await stored((s) => s.setEntries.length, total + 1, 'set count');
});

await check('Two quick taps log one set', async () => {
  await page.waitForTimeout(600);
  await field('Weight, kg').fill('80');
  await openCard.getByRole('button', { name: /^Log set/ }).evaluate((el) => {
    el.click();
    el.click();
  });
  await page.waitForTimeout(300);
  await stored((s) => s.setEntries.length, total + 2, 'set count');
});

await check('Editing a logged set can be cancelled or saved', async () => {
  const id = (await readState()).setEntries.at(-1).id;
  const pick = (s) => s.setEntries.find((set) => set.id === id).weight;
  const edit = openCard.getByRole('button', { name: /^Edit set/ }).last();
  const weight = openCard.locator('.set-panel:not(.current)').getByLabel('Weight, kg', { exact: true });
  await edit.tap();
  await weight.fill('99');
  await button('Cancel').tap();
  await stored(pick, 80, 'cancelled weight');
  await edit.tap();
  await weight.fill('82.5');
  await button('Save').tap();
  await stored(pick, 82.5, 'saved weight');
});

await check('Swipe shows Delete, and Undo restores the set', async () => {
  const before = (await readState()).setEntries.length;
  await dragLeft(openCard.locator('.set-swipe-row').first(), 60);
  await button('Delete set').first().tap();
  await stored((s) => s.setEntries.length, before - 1, 'after delete');
  await button('Undo').tap();
  await stored((s) => s.setEntries.length, before, 'after undo');
});

await check('A full swipe deletes', async () => {
  const before = (await readState()).setEntries.length;
  await dragLeft(openCard.locator('.set-swipe-row').first(), 260);
  await stored((s) => s.setEntries.length, before - 1, 'after full swipe');
  await button('Undo').tap();
  await stored((s) => s.setEntries.length, before, 'after undo');
});

await check('Rest timer can be extended, changed and skipped', async () => {
  const before = (await readState()).logDraft.restTimer.endsAtMs;
  await button('+30s').tap();
  await page.waitForTimeout(150);
  if ((await readState()).logDraft.restTimer.endsAtMs <= before) throw new Error('not extended');
  await page.locator('.rest-main').tap();
  await button('5m').tap();
  await stored((s) => s.prefs.restSeconds, 300, 'rest preference');
  await button('Skip').tap();
  await page.waitForSelector('.rest-dock', { state: 'detached' });
});

await check('Switching tabs keeps the chosen day', async () => {
  const tab = page.getByRole('tab').last();
  await tab.tap();
  await button('History').tap();
  await button('Log').tap();
  equal(await tab.getAttribute('aria-selected'), 'true', 'selected');
  await page.getByRole('tab').first().tap();
});

await check('Finishing shows a summary and closes the workout', async () => {
  await button('Finish').tap();
  await page.waitForSelector('dialog[open] .stats');
  await button('Finish workout').tap();
  await stored((s) => s.sessions.filter((item) => !item.endedAt).length, 0, 'open workouts');
  await page.getByText('Workout saved to History').waitFor();
});

await check('A workout with no sets leaves nothing behind', async () => {
  const before = (await readState()).sessions.length;
  await button('Start workout').tap();
  await stored((s) => s.sessions.length, before + 1, 'started');
  await button('Finish').tap();
  await button('Discard workout').tap();
  await stored((s) => s.sessions.length, before, 'discarded');
});

await check('Removing an exercise keeps its name in History', async () => {
  const name = oldState.programExercises.find(
    (ex) => ex.id === oldState.setEntries[0].programExerciseId,
  ).name;
  await button('Program').tap();
  await button('Edit').tap();
  await button(`Remove ${name}`).tap();
  await stored((s) => s.programExercises.find((ex) => ex.name === name)?.retired, true, 'retired');
  await button('Lock and start logging').tap();
  await button('History').tap();
  await button('Lifts').tap();
  await page.locator('.list-item', { hasText: name }).tap();
  await page.waitForSelector('.chart .series');
});

await check('A past workout can be deleted', async () => {
  const before = await readState();
  await button('History').first().tap();
  await button('Workouts').tap();
  await page.locator('.list-item').first().tap();
  await button('Delete workout').tap();
  await stored((s) => s.sessions.length, before.sessions.length - 1, 'workouts');
  const after = await readState();
  const ids = new Set(after.sessions.map((item) => item.id));
  equal(after.setEntries.every((set) => ids.has(set.sessionId)), true, 'no orphaned sets');
});

await check('A backup downloads and restores', async () => {
  await button('Settings').tap();
  const [download] = await Promise.all([page.waitForEvent('download'), button('Download').tap()]);
  const before = await readState();
  await page.setInputFiles('input[type=file]', await download.path());
  await page.getByText('Restored from backup.').waitFor();
  const after = await readState();
  equal(after.setEntries, before.setEntries, 'sets');
  equal(after.programExercises, before.programExercises, 'exercises');
});

await check('No page is wider than the phone', async () => {
  await page.setViewportSize({ width: 320, height: 640 });
  for (const tab of ['Log', 'History', 'Program', 'Settings']) {
    await button(tab).tap();
    const over = await page.locator('.main').evaluate((el) => el.scrollWidth - el.clientWidth);
    if (over > 0) throw new Error(`${tab} overflows by ${over}px`);
  }
});

await check('No page errors', async () => equal(pageErrors, [], 'errors'));

await browser.close();
process.exitCode = failed ? 1 : 0;
