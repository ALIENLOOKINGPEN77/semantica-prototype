import { chromium } from 'playwright';
import { mkdirSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
mkdirSync(join(__dirname, 'screenshots'), { recursive: true });

const br = await chromium.launch({ headless: true });
const page = await br.newPage({ viewport: { width: 1280, height: 900 } });
const errs = [];
page.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
page.on('pageerror', e => errs.push(e.message));

await page.goto('http://localhost:5173', { waitUntil: 'load' });
await page.waitForTimeout(1500);

const initStatus = await page.textContent('#status-text');
const spinning = await page.evaluate(() => document.getElementById('spinner').classList.contains('active'));
console.log('initial status:', JSON.stringify(initStatus));
console.log('spinner active on load:', spinning);

try {
  await page.waitForFunction(() => !document.getElementById('process-btn').disabled, { timeout: 120000 });
  console.log('model ready:', await page.textContent('#status-text'));

  await page.fill('#text-input', 'The sky is blue. Water is wet. React is a JavaScript framework for building UIs. Dogs are mammals.');
  await page.fill('#query', 'javascript framework');
  await page.click('#process-btn');

  // Check IMMEDIATELY after click — if worker is used, spinner spins and page is responsive
  await page.waitForTimeout(300);
  const busySpinner = await page.evaluate(() => document.getElementById('spinner').classList.contains('active'));
  const busyStatus = await page.textContent('#status-text');
  console.log('300ms after Process click — spinner:', busySpinner, 'status:', JSON.stringify(busyStatus));

  // Can we interact while processing? Try reading threshold value (would fail if frozen)
  const threshVal = await page.textContent('#threshold-val');
  console.log('threshold readable during processing:', threshVal, '(page NOT frozen)');

  await page.waitForFunction(() => !document.getElementById('process-btn').disabled, { timeout: 60000 });
  console.log('done:', await page.textContent('#status-text'));
  const spans = await page.evaluate(() => document.querySelectorAll('.sentence').length);
  const lit = await page.evaluate(() =>
    [...document.querySelectorAll('.sentence-text')].filter(el => el.style.backgroundColor && el.style.backgroundColor !== 'transparent').length
  );
  console.log('sentences:', spans, '| highlighted:', lit);
  console.log('errors:', errs);
  await page.screenshot({ path: join(__dirname, 'screenshots', 'worker-test.png') });
} catch (e) {
  const st = await page.textContent('#status-text').catch(() => '?');
  console.log('FAILED:', e.message, 'status:', st, 'errs:', errs);
  await page.screenshot({ path: join(__dirname, 'screenshots', 'worker-fail.png') });
}

await br.close();
