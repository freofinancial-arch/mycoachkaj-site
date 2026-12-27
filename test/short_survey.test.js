// E22x, the short survey page. Run: node --test test/
// Drives survey/index.html in Chromium with the Caerus server stubbed. Every question and choice is checked against /join.
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

const ROOT = path.join(__dirname, '..');
const ENDPOINT = 'https://caerus-production.up.railway.app';
const CODE = 'abcde23456';
const JOIN = fs.readFileSync(path.join(ROOT, 'join/index.html'), 'utf8');
const NEW = ["I'm not taking it right now"];

let server, base, browser;
test.before(async () => {
  server = http.createServer((req, res) => {
    let f = path.join(ROOT, decodeURIComponent(new URL(req.url, 'http://x').pathname));
    if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, 'index.html');
    const ok = f.startsWith(ROOT) && fs.existsSync(f);
    res.writeHead(ok ? 200 : 404, { 'Content-Type': f.endsWith('.js') ? 'text/javascript' : 'text/html' });
    res.end(fs.readFileSync(ok ? f : path.join(ROOT, '404.html')));
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch();
});
test.after(async () => { await browser.close(); server.close(); });

async function open({ getStatus = 200, isOpen = true, postStatus = 200, link = `/survey/${CODE}` } = {}) {
  const page = await browser.newPage({ viewport: { width: 390, height: 780 } });
  const posts = [], errors = [], state = { postStatus };
  page.on('pageerror', e => errors.push(e.message));
  await page.route('https://fonts.googleapis.com/**', r => r.fulfill({ status: 200, body: '' }));
  await page.route(`${ENDPOINT}/survey/mine/**`, r => {
    const h = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Content-Type' };
    if (r.request().method() === 'POST') { posts.push(r.request().postDataJSON()); return r.fulfill({ status: state.postStatus, headers: h, json: { ok: true } }); }
    return r.fulfill({ status: getStatus, headers: h, json: { open: isOpen } });
  });
  await page.goto(base + link);
  return { page, posts, errors, state };
}
const step = (page, id) => page.waitForSelector(`[data-step="${id}"]`);
const tap = (page, label) => page.getByText(label, { exact: true }).click();
const cont = (page) => page.locator('#dockin .btn').click();

// Walks the survey to its last question. Returns the screens she saw.
async function walk(page, { med = 'Zepbound', duration = 'm4', until = null } = {}) {
  const seen = [];
  const on = async (id, act) => {
    if (seen.includes(until)) return;
    await step(page, id); seen.push(id);
    const words = await page.locator('h1, .opt, .hint, .list li').allTextContents();
    for (const w of words) assert.ok(JOIN.includes(w) || NEW.includes(w), `not approved on /join: ${w}`);
    if (id !== until) await act();
  };
  await on('medication', () => tap(page, med));
  await on('duration', async () => { await page.selectOption('select', duration); await cont(page); });
  if (med !== 'A pill' && duration !== 'not_now') await on('shot_day', () => tap(page, 'Thursday'));
  await on('side_effects', async () => { await tap(page, 'Nausea'); await cont(page); });
  await on('struggles', async () => { await tap(page, 'Feeling alone in this'); await cont(page); });
  await on('noise_freq', () => tap(page, 'Some days'));
  await on('noise_trig', async () => { await tap(page, 'Being tired'); await cont(page); });
  await on('wins', async () => { await tap(page, 'More energy'); await tap(page, 'Better sleep'); await cont(page); });
  await on('help', () => tap(page, 'A kind word first'));
  await on('checkin', () => tap(page, 'Morning, 8 to 11 a.m.'));
  await on('culture', () => cont(page));
  await on('about', async () => { await page.fill('textarea', 'I want this time to last.'); await cont(page); });
  await on('age', () => tap(page, '50 to 59'));
  await on('heard', async () => { await tap(page, 'Facebook'); await cont(page); });
  await on('tz', async () => {});
  return seen;
}

test('E22x: her link opens 15 questions in order, and her answers send once', async () => {
  const { page, posts, errors } = await open();
  assert.equal((await walk(page)).length, 15);
  assert.equal(posts.length, 0, 'something was sent before she finished');
  await tap(page, 'Pacific');
  await page.getByText("You're all set.").waitFor();
  assert.ok((await page.locator('.bar').boundingBox()).width > 300, 'the progress line does not cross the screen');
  assert.equal(posts.length, 1);
  assert.equal(posts[0].version, 'survey_short_v1_2026-12-27');
  assert.deepEqual(posts[0].answers, {
    medication: 'zepbound', duration: 'm4', shot_day: 'thu', side_effects: ['nausea'], struggles: ['alone'],
    food_noise_freq: 'some_days', food_noise_triggers: ['tired'], win_areas: ['energy', 'sleep'], hard_day_help: 'kind_word',
    checkin_time: 'morning', about_me: 'I want this time to last.', age_range: '50_59', heard_from: 'facebook', time_zone: 'pacific',
  });
  assert.deepEqual(errors, []);
  await page.close();
});

test('E22x: a pill, or not taking it right now, skips the shot day', async () => {
  for (const o of [{ med: 'A pill' }, { duration: 'not_now' }]) {
    const { page, posts } = await open();
    assert.ok(!(await walk(page, o)).includes('shot_day'));
    await tap(page, 'Eastern');
    await page.getByText("You're all set.").waitFor();
    assert.ok(!('shot_day' in posts[0].answers));
    await page.close();
  }
});

test('E22x: a failed send says so, keeps her answers, and sends again', async () => {
  const { page, posts, state } = await open({ postStatus: 503 });
  await walk(page);
  await tap(page, 'Central');
  await page.getByText('Something went wrong, and your answers did not send. Please try again.').waitFor();
  state.postStatus = 200;
  await cont(page);
  await page.getByText("You're all set.").waitFor();
  assert.deepEqual(posts[0].answers, posts[1].answers);
  await page.close();
});

test('E22x: the back arrow keeps what she picked', async () => {
  const { page } = await open();
  await tap(page, 'Wegovy'); await step(page, 'duration');
  await page.click('#back'); await step(page, 'medication');
  assert.equal(await page.locator('.opt[aria-checked="true"]').textContent(), 'Wegovy');
  await page.close();
});

test('E22x: under 18 ends kindly and sends only her age choice', async () => {
  const { page, posts } = await open();
  await walk(page, { until: 'age' });
  await tap(page, 'Under 18');
  await page.getByText('Thank you for your interest.').waitFor();
  await page.waitForTimeout(100);
  assert.deepEqual(posts.map(p => p.answers), [{ age_range: 'under_18' }]);
  await page.close();
});

test('E22x: a finished link shows the last screen; a wrong code or no code goes home', async () => {
  const done = await open({ isOpen: false });
  await done.page.getByText("You're all set.").waitFor();
  await done.page.close();
  for (const o of [{ getStatus: 404 }, { link: '/survey/' }, { link: '/survey/short' }]) {
    const { page } = await open(o);
    await page.waitForURL(base + '/');
    await page.close();
  }
});

test('E22x: the Which one box and the referral box show only when she picks them', async () => {
  const { page, posts } = await open();
  await step(page, 'medication');
  assert.equal(await page.locator('#f_medication_other').isVisible(), false);
  await tap(page, 'Other');
  assert.equal(await page.locator('#f_medication_other').isVisible(), true);
  await page.fill('#f_medication_other', 'Saxenda'); await cont(page); await step(page, 'duration');
  await page.click('#back'); await tap(page, 'Zepbound');
  await page.selectOption('select', 'm4'); await cont(page); await step(page, 'shot_day');
  assert.equal(posts.length, 0);
  await page.close();
  const two = await open();
  await walk(two.page, { until: 'heard' });
  assert.equal(await two.page.locator('#f_ref').isVisible(), false);
  await tap(two.page, 'Someone referred me');
  assert.equal(await two.page.locator('#f_ref').isVisible(), true);
  await two.page.close();
});
