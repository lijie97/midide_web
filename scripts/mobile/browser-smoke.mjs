import assert from 'node:assert/strict';
import {mkdir, writeFile} from 'node:fs/promises';
import {resolve, dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright-core';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const output = resolve(root, 'artifacts/browser');
await mkdir(output, {recursive: true});
const origin = process.env.MIDIDE_PREVIEW_URL ?? 'http://127.0.0.1:4173/';
const executablePath = process.env.MIDIDE_CHROME_PATH ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const browser = await chromium.launch({executablePath, headless: true});
const report = {browser: await browser.version(), origin, checkedAt: new Date().toISOString(), checks: [], requests: [], errors: [], limitations: ['Desktop Chromium touch emulation is not Android WebView or WKWebView.', 'WebAudio latency values are browser estimates, not measured acoustic touch-to-sound latency.']};
try {
  const context = await browser.newContext({viewport: {width: 844, height: 390}, isMobile: true, hasTouch: true, deviceScaleFactor: 1, serviceWorkers: 'block'});
  await context.route('**/*', route => {
    const url = route.request().url();
    report.requests.push(url);
    if (new URL(url).origin === new URL(origin).origin) return route.continue();
    report.errors.push(`Blocked external request: ${url}`);
    return route.abort();
  });
  const page = await context.newPage();
  page.on('pageerror', error => report.errors.push(error.message));
  await page.goto(new URL('?audit=1', origin).href);
  await page.locator('.prepare-button').tap();
  await page.waitForFunction(() => window.__midideAudit?.snapshot().status === 'ready', undefined, {timeout: 30000});
  const initial = await page.evaluate(() => window.__midideAudit.snapshot());
  assert.equal(initial.diagnostics.contextState, 'running');
  report.checks.push({name: 'Fresh context loads the pinned SF3 and both AudioWorklets with external requests blocked', passed: true, initial});

  const client = await context.newCDPSession(page);
  async function point(selector, id, white = false) {
    const box = await page.locator(selector).first().boundingBox();
    assert.ok(box, selector);
    return {id, x: box.x + box.width / 2, y: box.y + box.height * (white ? 0.87 : 0.5), radiusX: 3, radiusY: 3, force: 1};
  }
  async function activePitches() {
    return page.evaluate(() => window.__midideAudit.snapshot().diagnostics.activeNotes.map(n => n.midi).sort((a,b) => a-b));
  }
  const touches = await Promise.all([
    point('.chord-button', 1),
    point('.keyboard-section:nth-of-type(3) .piano-key.white', 2, true),
    point('.keyboard-section:nth-of-type(2) .piano-key.white', 3, true),
    point('.keyboard-section:nth-of-type(2) .piano-key.black', 4),
    point('.keyboard-section:nth-of-type(2) .piano-key.white[data-play-notes="64"]', 5, true),
  ]);
  await client.send('Input.dispatchTouchEvent', {type: 'touchStart', touchPoints: touches});
  await page.waitForFunction(() => window.__midideAudit.snapshot().diagnostics.outputPeak > 0.001);
  const sounding = await page.evaluate(() => window.__midideAudit.snapshot());
  assert.deepEqual(await activePitches(), [48, 52, 55, 60, 61, 64]);
  assert.ok(sounding.diagnostics.processedFrames > 0);
  assert.ok(sounding.diagnostics.outputPeak <= 0.980001);
  await page.screenshot({path: resolve(output, 'landscape-playing.png')});
  report.checks.push({name: 'Five simultaneous real touch contacts across chord and both keyboards produce actual nonzero audio', passed: true, sounding});

  const moved = {...touches[3], ...(await point('.keyboard-section:nth-of-type(2) .piano-key.white[data-play-notes="62"]', 4, true))};
  await client.send('Input.dispatchTouchEvent', {type: 'touchMove', touchPoints: touches.map((touch, index) => index === 3 ? moved : touch)});
  assert.deepEqual(await activePitches(), [48, 52, 55, 60, 62, 64]);
  await client.send('Input.dispatchTouchEvent', {type: 'touchEnd', touchPoints: []});
  assert.deepEqual(await activePitches(), []);
  report.checks.push({name: 'Glissando changes pitch and releasing all contacts leaves no owned notes', passed: true});

  await page.locator('.mode-field select').selectOption('aeolian');
  assert.deepEqual(await page.locator('.chord-degree').allTextContents(), ['Im', 'II°', 'III', 'IVm', 'Vm', 'VI']);
  await page.locator('.select-field select').first().selectOption('Eb');
  assert.equal(await page.locator('.chord-button strong').first().textContent(), 'E♭m');
  await page.locator('.volume-control input').fill('0.25');
  assert.equal(await page.locator('.volume-control output').textContent(), '25%');
  report.checks.push({name: 'Mode and root changes derive minor triads; the volume slider updates', passed: true});

  await page.reload();
  await page.waitForSelector('.prepare-button');
  assert.equal(await page.locator('.mode-field select').inputValue(), 'aeolian');
  assert.equal(await page.locator('.select-field select').first().inputValue(), 'Eb');
  assert.equal(await page.locator('.volume-control input').inputValue(), '0.25');
  assert.equal(await page.locator('.piano-key').first().isDisabled(), true);
  await page.locator('.prepare-button').tap();
  await page.waitForFunction(() => window.__midideAudit?.snapshot().status === 'ready');
  report.checks.push({name: 'A cold page reload preserves preferences without replaying held notes', passed: true});

  await page.locator('.mode-field select').selectOption('ionian');
  await page.locator('.select-field select').first().selectOption('C');
  await client.send('Input.dispatchTouchEvent', {type: 'touchStart', touchPoints: [await point('.chord-button', 1)]});
  assert.deepEqual(await activePitches(), [48, 52, 55]);
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('midide-native-lifecycle', {detail: {type: 'panic', reason: 'test-background'}})));
  assert.deepEqual(await activePitches(), []);
  await client.send('Input.dispatchTouchEvent', {type: 'touchEnd', touchPoints: []});
  assert.equal(await page.locator('.piano-key').first().isDisabled(), true);
  await page.locator('.prepare-button').tap();
  await page.waitForFunction(() => !document.querySelector('.piano-key').disabled);
  report.checks.push({name: 'Native lifecycle panic clears sustained notes and a gesture restores playing', passed: true});

  await page.screenshot({path: resolve(output, 'landscape-ready.png')});
  const landscapeLayout = await page.evaluate(() => ({width: innerWidth, height: innerHeight, contentWidth: document.documentElement.scrollWidth, contentHeight: document.documentElement.scrollHeight}));
  assert.ok(landscapeLayout.contentWidth <= landscapeLayout.width);
  report.checks.push({name: 'Landscape layout has no horizontal overflow', passed: true, layout: landscapeLayout});
  await page.setViewportSize({width: 844, height: 344});
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const compactLayout = await page.evaluate(() => ({width: innerWidth, height: innerHeight, contentWidth: document.documentElement.scrollWidth, contentHeight: document.documentElement.scrollHeight, keyboardBottoms: [...document.querySelectorAll('.piano')].map(node => node.getBoundingClientRect().bottom)}));
  assert.ok(compactLayout.contentWidth <= compactLayout.width);
  assert.ok(compactLayout.keyboardBottoms.every(bottom => bottom <= compactLayout.height));
  await page.screenshot({path: resolve(output, 'compact-landscape-ready.png')});
  report.checks.push({name: 'Both complete keyboards fit the compact landscape used by the phone shell', passed: true, layout: compactLayout});
  await page.locator('.select-field select').first().selectOption('D');
  const highlighted = await page.locator('.piano-key.in-scale').evaluateAll(keys => [...new Set(keys.map(key => Number(key.dataset.playNotes) % 12))].sort((a,b) => a-b));
  assert.deepEqual(highlighted, [1,2,4,6,7,9,11]);
  const colors = await page.evaluate(() => Object.fromEntries([60,62,61,63].map(midi => [midi, getComputedStyle(document.querySelector(`.piano-key[data-play-notes="${midi}"]`)).backgroundImage])));
  assert.notEqual(colors[60], colors[62]);
  assert.notEqual(colors[61], colors[63]);
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await page.screenshot({path: resolve(output, 'compact-D-major.png')});
  report.checks.push({name: 'D major highlights exactly D E F-sharp G A B C-sharp, with distinct colors for both white and black scale keys', passed: true, highlighted});
  await page.locator('.select-field select').first().selectOption('C');
  await page.setViewportSize({width: 390, height: 844});
  await page.screenshot({path: resolve(output, 'portrait-ready.png'), fullPage: true});
  const portraitLayout = await page.evaluate(() => ({width: innerWidth, height: innerHeight, contentWidth: document.documentElement.scrollWidth, contentHeight: document.documentElement.scrollHeight}));
  assert.ok(portraitLayout.contentWidth <= portraitLayout.width);
  report.checks.push({name: 'Portrait layout has no horizontal overflow', passed: true, layout: portraitLayout});
  assert.deepEqual(report.errors, []);
  report.final = await page.evaluate(() => window.__midideAudit.snapshot());
  report.passed = true;
  await context.close();
} catch (error) {
  report.passed = false;
  report.failure = String(error.stack ?? error);
  throw error;
} finally {
  await writeFile(resolve(output, 'report.json'), JSON.stringify(report, null, 2) + '\n');
  await browser.close();
  console.log(`Browser report: ${resolve(output, 'report.json')}`);
}
