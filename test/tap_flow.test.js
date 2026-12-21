// E12x, the tap flow page. Run: node --test test/
// Drives meet/tap/index.html in Chromium with the Caerus server stubbed.
// The stub returns test/fixtures/meet_guides.json, the server's own publicGuides() output.
// Every word on screen is checked against the approved data file or the approved screen words.
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

const ROOT = path.join(__dirname, '..');
const SERVED = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures/meet_guides.json'), 'utf8'));
const APPROVED = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures/momentum_topics_approved_dec20_2026.json'), 'utf8')).guide;
const ENDPOINT = 'https://caerus-production.up.railway.app';
const CODE = 'k7rq2m';

// RED, approved Dec 20 (9:02 and 9:41 p.m.) and in the build prompt. Character for character.
const W = {
  screen1: 'Where are you in your GLP-1 journey?',
  almost: 'Almost there',
  callYou: 'What should Coach Kaj call you?',
  placeholder: 'Your first name',
  nameMissing: 'Add your first name so Coach Kaj knows what to call you.',
  safety: 'Are you being treated for an eating disorder, or have you been in the last year?',
  textSoon: 'Coach Kaj will text you in a moment.',
};

// E13x. Screen 1's three choices, approved by Barth Dec 16, about 2:58 p.m.
const SCREEN_1 = [
  'Brand new, or starting my GLP-1 again',
  'Taking my GLP-1 and building habits that last',
  'In maintenance, coming off, or life after GLP-1',
];
// E13x. RED DRAFT, Dec 21, 2026, written to Barth's brief. Waiting on his approval.
const SOON = {
  heading: 'Coming soon',
  line: 'This guide is being built. Pick the first choice to start today, or text HI anytime.',
  back: 'Back',
};

let server, base, browser;
test.before(async () => {
  server = http.createServer((req, res) => {
    let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (p.endsWith('/')) p += 'index.html';
    let f = path.join(ROOT, p);
    if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, 'index.html');
    if (!f.startsWith(ROOT) || !fs.existsSync(f)) {
      res.writeHead(404, { 'Content-Type': 'text/html' });
      return res.end(fs.readFileSync(path.join(ROOT, '404.html')));
    }
    res.writeHead(200, { 'Content-Type': f.endsWith('.js') ? 'text/javascript' : 'text/html' });
    res.end(fs.readFileSync(f));
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch();
});
test.after(async () => { await browser.close(); server.close(); });

// Opens her link with the server stubbed. Returns the page and the posts it made.
async function open({ guides = SERVED, getStatus = 200, postStatus = 200, postBody = { ok: true, already: false }, link = `/meet/${CODE}` } = {}) {
  const page = await browser.newPage();
  const posts = [];
  await page.route('https://fonts.googleapis.com/**', r => r.fulfill({ status: 200, body: '' }));
  await page.route(`${ENDPOINT}/meet/**`, async (route) => {
    const req = route.request();
    if (req.method() === 'POST') {
      posts.push({ url: req.url(), body: JSON.parse(req.postData()) });
      return route.fulfill({ status: postStatus, contentType: 'application/json', body: JSON.stringify(postBody) });
    }
    return route.fulfill({ status: getStatus, contentType: 'application/json', body: JSON.stringify(getStatus === 200 ? guides : { error: 'unknown_code' }) });
  });
  await page.goto(base + link);
  return { page, posts };
}
const screen = (page, name) => page.waitForSelector(`[data-screen="${name}"]`);
const texts = (page, sel) => page.$$eval(sel, els => els.map(e => e.textContent));
async function tapExact(page, label) {
  const btns = await page.$$('.btn');
  for (const b of btns) if ((await b.$eval('.t', e => e.textContent)) === label) return b.click();
  throw new Error(`no button "${label}"`);
}

const water = () => {
  const group = APPROVED.groups.find(g => g.label === 'Caring for your body');
  return { group, topic: group.topics.find(t => t.id === 'g1_water') };
};

test('the served guides are the approved data, without the Kaj only lines', () => {
  const g = SERVED.guides[0];
  for (const k of ['id', 'name', 'subtitle', 'screen1_choice', 'screen2_question']) assert.strictEqual(g[k], APPROVED[k]);
  assert.strictEqual(g.groups.length, APPROVED.groups.length);
  g.groups.forEach((gr, i) => {
    const a = APPROVED.groups[i];
    assert.strictEqual(gr.label, a.label);
    gr.topics.forEach((t, j) => {
      const at = a.topics[j];
      for (const k of ['id', 'title', 'sentence', 'question']) assert.strictEqual(t[k], at[k]);
      assert.deepStrictEqual(t.we_will_cover, at.we_will_cover);
      assert.deepStrictEqual(t.answers, at.answers);
    });
  });
  assert.ok(!JSON.stringify(SERVED).includes('becoming'));
});

test('E13x: her link reaches Screen 1, and Screen 1 shows all three approved choices', async () => {
  assert.deepStrictEqual(SERVED.screen1.map(c => c.choice), SCREEN_1);
  const { page } = await open();
  await screen(page, 'guide');
  assert.strictEqual(new URL(page.url()).pathname, '/meet/tap/');
  assert.strictEqual(await page.textContent('h1'), W.screen1);
  assert.deepStrictEqual(await texts(page, '.btn .t'), SCREEN_1);
  assert.ok(await page.isVisible('#back'));
  await page.close();
});

test('E13x: the first choice opens Momentum\'s Screen 2', async () => {
  const { page } = await open();
  await screen(page, 'guide');
  await tapExact(page, SCREEN_1[0]);
  await screen(page, 'group');
  assert.strictEqual(await page.textContent('h1'), APPROVED.screen2_question);
  await page.close();
});

for (const i of [1, 2]) {
  test(`E13x: choice ${i + 1} opens "coming soon", word for word, and its plum Back returns to Screen 1, posting nothing`, async () => {
    const { page, posts } = await open();
    await screen(page, 'guide');
    await tapExact(page, SCREEN_1[i]);
    await screen(page, 'soon');
    assert.strictEqual(await page.textContent('h1'), SOON.heading);
    assert.strictEqual(await page.textContent('[data-screen="soon"] .sentence'), SOON.line);
    assert.deepStrictEqual(await texts(page, '[data-screen="soon"] .btn .t'), [SOON.back]);
    assert.ok(await page.$eval('#soon-back', b => b.classList.contains('primary')), 'Back is not the plum button');
    await page.mouse.move(0, 0);   // off the button, so :hover does not deepen it
    assert.strictEqual(await page.$eval('#soon-back', b => getComputedStyle(b).backgroundColor), 'rgb(134, 88, 122)');
    await page.click('#soon-back');
    await screen(page, 'guide');
    assert.deepStrictEqual(await texts(page, '.btn .t'), SCREEN_1);
    await tapExact(page, SCREEN_1[0]);
    await screen(page, 'group');
    assert.strictEqual(posts.length, 0);
    await page.close();
  });
}

test('E13x: a guide opens instead of "coming soon" when the server marks it ready, with no code change', async () => {
  const extra = JSON.parse(JSON.stringify(SERVED.guides[0]));
  extra.id = 'guide_2'; extra.screen1_choice = SCREEN_1[1]; extra.name = 'Transformation';
  const screen1 = SERVED.screen1.map(c => ({ ...c, ready: c.guide_id !== 'guide_3' }));
  const { page } = await open({ guides: { screen1, guides: [SERVED.guides[0], extra] } });
  await screen(page, 'guide');
  assert.deepStrictEqual(await texts(page, '.btn .t'), SCREEN_1);
  await tapExact(page, SCREEN_1[1]);
  await screen(page, 'group');
  assert.ok((await page.textContent('.crumb')).startsWith('Transformation'));
  await page.close();
});

test('E13x: a server that sends no Screen 1 list still offers the guides it sends', async () => {
  const { page } = await open({ guides: { guides: SERVED.guides } });
  await screen(page, 'guide');
  assert.deepStrictEqual(await texts(page, '.btn .t'), [SCREEN_1[0]]);
  await page.close();
});

test('plain /meet is untouched, and an unknown code goes to the survey', async () => {
  const meet = fs.readFileSync(path.join(ROOT, 'meet/index.html'), 'utf8');
  assert.match(meet, /url=\/join\/\?via=meet/);
  const { page } = await open({ getStatus: 404 });
  await page.waitForURL(/\/join\/\?via=meet/);
  await page.close();
});

test('an old or wrong personal code under /meet/ opens plain /meet, so she can still start', async () => {
  // A code the server no longer knows: the tap page sends her to plain /meet.
  const old = await open({ getStatus: 404, link: '/meet/zz22zz' });
  await old.page.waitForURL(/\/join\/\?via=meet$/);
  assert.strictEqual(old.posts.length, 0);
  await old.page.close();
  // A link with the code mangled, cut short or too long, or a deeper path.
  for (const link of ['/meet/k7-rq2', '/meet/k7', '/meet/k7rq2mk7rq2mk7', '/meet/k7rq2m/extra', '/meet/k7rq2m.']) {
    const { page } = await open({ link });
    await page.waitForURL(/\/join\/\?via=meet$/);
    await page.close();
  }
});

test('any other missing page goes to the home page', async () => {
  for (const link of ['/nope', '/meetx', '/join/old']) {
    const { page } = await open({ link });
    await page.waitForURL(u => new URL(u).pathname === '/');
    await page.close();
  }
});

test('every screen string matches, Screens 1 to 5, for every group and topic', async () => {
  const { page } = await open();
  await screen(page, 'guide');
  await tapExact(page, APPROVED.screen1_choice);
  await screen(page, 'group');
  assert.strictEqual(await page.textContent('.crumb'), 'Momentum \u00b7 Early Wins on Your GLP-1');
  assert.strictEqual(await page.textContent('h1'), 'Where do you want to start?');
  assert.deepStrictEqual(await texts(page, '.btn .t'), APPROVED.groups.map(g => g.label));
  for (const group of APPROVED.groups) {
    await tapExact(page, group.label);
    await screen(page, 'topics');
    assert.strictEqual(await page.textContent('.crumb'), 'Momentum \u00b7 Pick one');
    assert.strictEqual(await page.textContent('h1'), group.label);
    assert.deepStrictEqual(await texts(page, '.btn .t'), group.topics.map(t => t.title));
    for (const topic of group.topics) {
      await tapExact(page, topic.title);
      await screen(page, 'topic');
      assert.strictEqual(await page.textContent('.crumb'), `Momentum \u00b7 ${group.label}`);
      assert.strictEqual(await page.textContent('h1'), topic.title);
      assert.strictEqual(await page.textContent('.sentence'), topic.sentence);
      assert.strictEqual(await page.textContent('h2'), "What we'll cover");
      assert.deepStrictEqual(await texts(page, '.points li'), topic.we_will_cover);
      assert.deepStrictEqual(await texts(page, '.btn .t'), ['Start this topic']);
      await tapExact(page, 'Start this topic');
      await screen(page, 'question');
      assert.strictEqual(await page.textContent('h1'), topic.question);
      assert.deepStrictEqual(await texts(page, '.btn .t'), topic.answers);
      await page.click('#back'); await screen(page, 'topic');
      await page.click('#back'); await screen(page, 'topics');
    }
    await page.click('#back'); await screen(page, 'group');
  }
  await page.click('#back'); await screen(page, 'guide');
  await page.close();
});

async function toWaterQuestion(page) {
  const { group, topic } = water();
  await screen(page, 'guide');
  await tapExact(page, APPROVED.screen1_choice); await screen(page, 'group');
  await tapExact(page, group.label); await screen(page, 'topics');
  await tapExact(page, topic.title); await screen(page, 'topic');
  await tapExact(page, 'Start this topic'); await screen(page, 'question');
  return topic;
}

test('one tap on Screen 5 moves her to Screen 6, and Screen 6 reads as approved', async () => {
  const { page, posts } = await open();
  const topic = await toWaterQuestion(page);
  await tapExact(page, topic.answers[0]);
  await screen(page, 'name');
  assert.strictEqual(await page.textContent('h1'), W.almost);
  assert.strictEqual(await page.textContent('label[for=first]'), W.callYou);
  assert.strictEqual(await page.getAttribute('#first', 'placeholder'), W.placeholder);
  assert.deepStrictEqual(await texts(page, 'p.q'), [W.safety]);
  assert.deepStrictEqual(await texts(page, '.btn .t'), ['Yes.', 'No.']);
  assert.ok(!(await page.content()).toLowerCase().includes('pregnan'));
  assert.strictEqual(posts.length, 0);
  await page.close();
});

test('"No." with a name sends exactly once, then Screen 7 shows her name', async () => {
  const { page, posts } = await open();
  const topic = await toWaterQuestion(page);
  await tapExact(page, topic.answers[1]);
  await screen(page, 'name');
  await page.fill('#first', '  Barth ');
  // Two taps in the same instant: the second must not send again.
  await page.$$eval('.btn', bs => { const no = bs.find(b => b.textContent.startsWith('No.')); no.click(); no.click(); });
  await screen(page, 'done');
  assert.strictEqual(await page.textContent('h1'), "You're all set, Barth");
  assert.strictEqual(await page.textContent('.sentence'), W.textSoon);
  assert.strictEqual(posts.length, 1);
  assert.strictEqual(posts[0].url, `${ENDPOINT}/meet/${CODE}`);
  assert.deepStrictEqual(posts[0].body, { first_name: 'Barth', guide_id: 'guide_1', topic_id: 'g1_water', answer: topic.answers[1], own: false });
  await page.close();
});

test('"No." with an empty name sends nothing and shows the name line above the box', async () => {
  const { page, posts } = await open();
  const topic = await toWaterQuestion(page);
  await tapExact(page, topic.answers[0]);
  await screen(page, 'name');
  await page.fill('#first', '   ');
  await tapExact(page, 'No.');
  assert.strictEqual(await page.textContent('#name-missing'), W.nameMissing);
  assert.ok(await page.isVisible('#name-missing'));
  const order = await page.$eval('.field', f => [...f.children].map(c => c.id || c.tagName));
  assert.ok(order.indexOf('name-missing') < order.indexOf('first'));
  await page.waitForTimeout(150);
  assert.strictEqual(posts.length, 0);
  assert.ok(await page.$('[data-screen="name"]'));
  await page.close();
});

test('"Yes." ends on the approved eating disorder screen and saves nothing', async () => {
  const { page, posts } = await open();
  const topic = await toWaterQuestion(page);
  await tapExact(page, topic.answers[0]);
  await screen(page, 'name');
  await page.fill('#first', 'Ann');
  await tapExact(page, 'Yes.');
  await screen(page, 'ended');
  const join = fs.readFileSync(path.join(ROOT, 'join/index.html'), 'utf8');
  const approved = /eating_disorder:'(<h1>Thank you[\s\S]*?<\/div>)',/.exec(join)[1].replace(/'\+\s*'/g, '').replace("'+first+'", 'Ann');
  const shown = await page.$eval('[data-screen="ended"]', s => s.innerHTML);
  assert.ok(shown.replace(' tabindex="-1"', '').startsWith(approved), shown);
  await page.waitForTimeout(150);
  assert.strictEqual(posts.length, 0);
  await page.close();
});

test('"Something else" sends her own words', async () => {
  const { page, posts } = await open();
  const topic = await toWaterQuestion(page);
  assert.strictEqual(topic.answers[topic.answers.length - 1], 'Something else');
  await tapExact(page, 'Something else');
  await page.fill('.own textarea', 'I  forget to drink at work');
  await page.click('.own .go');
  await screen(page, 'name');
  await page.fill('#first', 'Barth');
  await tapExact(page, 'No.');
  await screen(page, 'done');
  assert.deepStrictEqual(posts[0].body, { first_name: 'Barth', guide_id: 'guide_1', topic_id: 'g1_water', answer: 'I forget to drink at work', own: true });
  await page.close();
});

test('a failed send shows the approved line under the buttons, and it clears when she taps again', async () => {
  const { page, posts } = await open({ postStatus: 503, postBody: { error: 'busy' } });
  const topic = await toWaterQuestion(page);
  await tapExact(page, topic.answers[0]);
  await screen(page, 'name');
  assert.ok(!(await page.isVisible('#send-failed')));
  await page.fill('#first', 'Barth');
  await tapExact(page, 'No.');
  await page.waitForSelector('#send-failed', { state: 'visible' });
  assert.strictEqual(await page.textContent('#send-failed'), "That didn't go through. Please try again.");
  const order = await page.$eval('[data-screen="name"]', s => [...s.children].map(c => c.id || c.className));
  assert.ok(order.indexOf('send-failed') > order.indexOf('opts'));
  assert.strictEqual(posts.length, 1);
  await page.route(`${ENDPOINT}/meet/**`, r => new Promise(() => {}));   // the next send hangs, so the line must clear on the tap itself
  await tapExact(page, 'No.');
  assert.ok(!(await page.isVisible('#send-failed')));
  await page.close();
});
