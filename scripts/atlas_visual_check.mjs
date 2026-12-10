#!/usr/bin/env node
/** Real frontend, synthetic transport only. NOT evidence of live auth or playback.
 * Install Playwright in a scratch directory, then run with PLAYWRIGHT_MODULE set
 * to its absolute index.mjs path if it is not on Node's normal resolution path.
 * CHROMIUM overrides the installed Playwright browser (fallback: /snap/bin/chromium).
 * Screenshots/report go to scratch. Run from the repository root:
 *   python3 -m unittest discover -s scripts -p 'test_atlas_design.py' -v
 *   PLAYWRIGHT_MODULE=/absolute/path/to/playwright/index.mjs node scripts/atlas_visual_check.mjs
 * Optional: ATLAS_VIEWPORTS=desktop,mobile; VISUAL_OUTPUT=/absolute/scratch/path.
 * ATLAS_MEDIA=video adds a real locally generated video to all visual room cases.
 * First run scripts/video_browser_check.mjs (which generates and verifies it),
 * or set VIDEO_FIXTURE to your own disposable H264/AAC MP4. No live downloader.
 * Local verified invocation (installed package/browser, no npm downloads):
 *   PLAYWRIGHT_MODULE=/root/.npm/_npx/e41f203b7505f1fb/node_modules/playwright/index.mjs \
 *     CHROMIUM=/root/.cache/ms-playwright/chromium-1255/chrome-linux64/chrome node scripts/atlas_visual_check.mjs
 * For a fresh host install Playwright in a disposable directory and its Chromium:
 *   npm install --prefix "$TMPDIR/atlas-browser" playwright
 *   "$TMPDIR/atlas-browser/node_modules/.bin/playwright" install chromium
 *   PLAYWRIGHT_MODULE="$TMPDIR/atlas-browser/node_modules/playwright/index.mjs" node scripts/atlas_visual_check.mjs
 * Snap Chromium may deny access to Hermes scratch; use the Playwright browser instead.
 * No production server, credentials, audio, microphone, or external network used.
 */
import assert from 'node:assert/strict';
import http from 'node:http';
import { existsSync } from 'node:fs';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../internal/webapp/static');
const videoMode = process.env.ATLAS_MEDIA === 'video';
const videoFixture = process.env.VIDEO_FIXTURE || '/root/.hermes/cache/scratch/sylphira-video-regression/synthetic-av.mp4';
const videoBytes = videoMode ? await readFile(videoFixture) : null;
const output = process.env.VISUAL_OUTPUT || `/root/.hermes/cache/scratch/sylphira-atlas-${videoMode ? 'video-' : ''}visual`;
await mkdir(output, { recursive: true });
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' };
const server = http.createServer(async (req, res) => {
  try {
    const pathname = new URL(req.url, 'http://localhost').pathname;
    if (pathname === '/fixture/visual.mp4' && videoBytes) {
      res.writeHead(200, { 'Content-Type': 'video/mp4', 'Content-Length': videoBytes.length }).end(videoBytes); return;
    }
    const relative = pathname.startsWith('/static/') ? pathname.slice(8) : ({ '/room': 'room.html', '/': 'home.html', '/privacy': 'privacy.html' }[pathname]);
    if (!relative || relative.split('/').includes('..')) { res.writeHead(404).end(); return; }
    let body = await readFile(path.join(root, relative));
    if (relative.endsWith('.html')) body = body.toString().replaceAll('{{.BotName}}', 'Sylphira Music').replaceAll('{{.BotUsername}}', 'synthetic_fixture_bot').replace(/{{[^}]+}}/g, '');
    res.writeHead(200, { 'Content-Type': types[path.extname(relative)] || 'application/octet-stream' }).end(body);
  } catch { res.writeHead(404).end(); }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
const executablePath = process.env.CHROMIUM || (existsSync(chromium.executablePath()) ? chromium.executablePath() : '/snap/bin/chromium');
const browser = await chromium.launch({ executablePath, headless: true, args: ['--no-sandbox'] });
const results = [];
const failures = [];
const runs = [];
const selected = (process.env.ATLAS_VIEWPORTS || 'desktop,mobile,narrow,tablet').split(',');
async function fixture({ authenticated, admin, theme = 'light', video = false }) {
  // This code exists only in browser test contexts, never in production assets.
  localStorage.setItem('synctune:theme', JSON.stringify(theme));
  window.__fixtureCommands = [];
  window.__fixtureEmit = (event, data) => window.__fixtureSocket?.onmessage?.({ data: JSON.stringify({ event, data }) });
  if (authenticated) {
    const initData = new URLSearchParams({ user: JSON.stringify({ id: 4242, first_name: 'Synthetic', last_name: 'Listener', username: 'fixture_listener' }), start_param: '-1004242', hash: 'NOT-A-VALID-SIGNATURE-TEST-ONLY' }).toString();
    sessionStorage.setItem('synctune:room-session', JSON.stringify({ initData, roomId: '-1004242' }));
  }
  const track = id => ({ id, title: id === 'fixture-1' ? 'Rosewater at midnight' : 'Soft focus', artist: 'Synthetic Ensemble', duration: video ? 30 : 243, platform: 'youtube', url: `https://example.invalid/${id}`, thumbnail: '/static/assets/artwork.svg', ready: true, isVideo: video, ...(video ? { audioUrl: '/fixture/visual.mp4', videoUrl: '/fixture/visual.mp4' } : {}), user: 'Synthetic' });
  let roomSnapshot;
  const event = (socket, event, data, requestId) => { if (event === 'room_state') roomSnapshot = data; socket.onmessage?.({ data: JSON.stringify({ event, data, requestId }) }); };
  class FixtureSocket {
    static CONNECTING = 0; static OPEN = 1; static CLOSED = 3;
    readyState = 0;
    constructor(url) { window.__fixtureSocketURL = url; window.__fixtureSocket = this; setTimeout(() => { this.readyState = 1; this.onopen?.({}); }, 15); }
    close() { this.readyState = 3; }
    send(raw) {
      const command = JSON.parse(raw); window.__fixtureCommands.push(command);
      setTimeout(() => {
        if (command.type === 'join') {
          event(this, 'user_info', { userId: 4242, isAdmin: admin, isAuth: admin, canControl: admin, canPlay: admin, allowsWriteToPM: true });
          event(this, 'room_state', { revision: 1, roomId: '-1004242', track: track('fixture-1'), queue: [track('fixture-2')], listeners: [{ userId: 4242, firstName: 'Synthetic', lastName: 'Listener', isAdmin: admin }, { userId: 4243, firstName: 'Fixture', lastName: 'Guest' }], playback: { status: 'paused', position: video ? 2 : 72, serverTime: Date.now() }, chatEnabled: true, chatCooldown: 0, chatSettings: { restrictedPlay: false, adminMode: 'everyone', cmdDelete: false, autoDelete: false, autoDeleteMinutes: 2, language: 'en' }, autoplay: false, loop: 0, vc: { participants: [{ userId: 4243, firstName: 'Fixture', lastName: 'Guest', allowedToSpeak: true, isSelfMuted: true }], revision: 1 } });
          event(this, 'chat_history', { messages: [{ id: 'chat-1', userId: 4243, firstName: 'Fixture', text: 'Synthetic chat message for layout testing.', timestamp: Date.now() }] });
        } else if (command.type === 'get_chat_settings') event(this, 'room_state', { ...roomSnapshot, revision: roomSnapshot.revision + 1 }, command.requestId);
        else if (command.type === 'chat_message') event(this, 'chat_message', { id: 'sent-chat', userId: 4242, firstName: 'Synthetic', text: command.text, timestamp: Date.now() }, command.requestId);
        else if (command.type === 'get_playlists') event(this, 'user_playlists', { playlists: [{ id: 'fixture-playlist', name: 'Late night favorites', songs: [{ track_id: 'fixture-2', name: 'Soft focus', artist: 'Synthetic Ensemble', duration: 243, platform: 'youtube', url: 'https://example.invalid/fixture-2', thumbnail: '/static/assets/artwork.svg' }] }] }, command.requestId);
        else if (command.type === 'ping') event(this, 'pong', { clientTime: command.clientTime, serverTime: Date.now() });
        else if (command.type === 'mix') event(this, 'recommendations_results', { query: command.query, results: [track('fixture-2')] }, command.requestId);
        else event(this, 'ack', {}, command.requestId);
      }, 5);
    }
  }
  window.WebSocket = FixtureSocket;
}
async function checkPage(page, name) {
  await page.evaluate(() => document.fonts.ready);
  // Wait for finite UI transitions before capturing; a frame at the start of
  // player-reveal can show only the atmosphere even though controls exist.
  await page.evaluate(async () => {
    const finite = document.getAnimations().filter(a => Number.isFinite(a.effect?.getComputedTiming().endTime));
    await Promise.all(finite.map(a => a.finished.catch(() => {})));
  });
  if (name.endsWith('-player')) {
    assert.equal(await page.locator('#play-button').evaluate(n => {
      const r = n.getBoundingClientRect();
      const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
      return r.width > 0 && r.height > 0 && (top === n || n.contains(top));
    }), true, 'Expanded playback control must be visible and unobscured');
  }
  await page.screenshot({ path: path.join(output, `${name}.png`), fullPage: true });
  const metrics = await page.evaluate(() => ({
    width: innerWidth, scrollWidth: document.documentElement.scrollWidth,
    theme: document.documentElement.dataset.theme,
    family: getComputedStyle(document.body).fontFamily,
    loaded: [...document.fonts].some(face => face.family.replaceAll('"', '') === 'Inter' && face.status === 'loaded'),
    visibleHidden: [...document.querySelectorAll('[hidden]')].filter(n => n.getClientRects().length > 0 && getComputedStyle(n).visibility !== 'hidden').map(n => n.id || n.tagName)
  }));
  const issues = [];
  if (!/^['"]?Inter/.test(metrics.family)) issues.push('Inter is not the primary font');
  if (!metrics.loaded) issues.push('Bundled Inter did not actually load');
  if (metrics.visibleHidden.length) issues.push(`CSS exposes hidden elements: ${metrics.visibleHidden.join(',')}`);
  if (metrics.scrollWidth > metrics.width + 1) issues.push(`Horizontal overflow: ${metrics.scrollWidth} > ${metrics.width}`);
  results.push({ name, ...metrics, issues });
  for (const issue of issues) failures.push({ name, issue });
}
async function respondAPI(route, requests) {
  const req = route.request(), url = new URL(req.url());
  requests.push({ path: url.pathname, method: req.method(), authenticated: Boolean(req.headers()['x-telegram-init-data']), body: req.postData() });
  const song = { id: 'search-fixture', title: 'Synthetic search result', artist: 'Fixture Artist', channel: 'Fixture Artist', duration: 180, platform: 'youtube', thumbnail: '/static/assets/artwork.svg', url: 'https://example.invalid/track' };
  const collection = { id: 'fixture-album', title: 'Atlas fixture collection', artist: 'Fixture Artist', thumbnail: '/static/assets/artwork.svg', kind: 'album' };
  const artist = { id: 'fixture-artist', name: 'Fixture Artist', subscribers: '42 subscribers', thumbnail: '/static/assets/artwork.svg' };
  let data;
  switch (url.pathname) {
    case '/api/search': data = { results: [song] }; break;
    case '/api/music-discovery':
      assert.equal(req.method(), 'POST');
      assert(Array.isArray(req.postDataJSON().seeds));
      assert.equal(typeof req.postDataJSON().region, 'string');
      data = { home: [{ title: 'Made for your room', subtitle: 'Isolated fixture', items: [collection] }], trending: [song], charts: [collection], languages: [collection], artists: [artist], albums: [collection], playlists: [collection], mixes: [{ ...collection, kind: 'mix' }] }; break;
    case '/api/music-collection': assert.equal(url.searchParams.get('id'), collection.id); data = { results: [song] }; break;
    case '/api/music-artist': assert.equal(url.searchParams.get('id'), artist.id); data = { artist, description: 'Synthetic artist biography.', songs: [song], albums: [collection], singles: [] }; break;
    case '/api/lyrics': data = { lines: [], synced: false }; break;
    default: throw new Error(`Unmodelled API: ${url.pathname}`);
  }
  assert(req.headers()['x-telegram-init-data']?.includes('NOT-A-VALID-SIGNATURE-TEST-ONLY'), `${url.pathname}: real frontend must send session header`);
  await route.fulfill({ json: data });
}

try {
  for (const [label, viewport] of [['desktop', { width: 1440, height: 1000 }], ['mobile', { width: 390, height: 844 }], ['narrow', { width: 320, height: 740 }], ['tablet', { width: 768, height: 1024 }]]) {
    if (!selected.includes(label)) continue;
    for (const admin of [true, false]) for (const theme of ['light', 'dark']) {
      const prefix = `${label}-${admin ? 'admin' : 'listener'}-${theme}`;
      const context = await browser.newContext({ viewport, reducedMotion: 'reduce', colorScheme: theme });
      const errors = [], failed = [], requests = [], external = [];
      const page = await context.newPage();
      page.setDefaultTimeout(8000);
      page.on('pageerror', e => errors.push(e.message));
      page.on('console', msg => { if (msg.type() === 'error' && !msg.text().includes('net::ERR_FAILED')) errors.push(msg.text()); });
      page.on('response', response => { if (response.url().startsWith(origin) && response.status() >= 400) failed.push(response.url()); });
      await context.route('**/*', async route => {
        const url = route.request().url();
        if (!url.startsWith(origin + '/')) { external.push(url); await route.fulfill({ status: 200, body: '', contentType: 'text/javascript' }); return; }
        if (new URL(url).pathname.startsWith('/api/')) {
          try { await respondAPI(route, requests); }
          catch (error) { errors.push(error.message); await route.fulfill({ status: 500, json: { error: error.message } }); }
          return;
        }
        await route.continue();
      });
      await page.addInitScript(fixture, { authenticated: true, admin, theme, video: videoMode });
      try {
        await page.goto(`${origin}/room`);
        await page.waitForFunction(() => document.getElementById('session-notice').dataset.state === 'listening');
        await checkPage(page, `${prefix}-entry`);
        await page.locator('#session-primary').click();
        await page.locator('#app').waitFor({ state: 'visible' });
        await page.locator('#home-discovery-shelves .music-shelf-card').first().waitFor();
        assert.equal(await page.locator('#home-track-title').textContent(), 'Rosewater at midnight');
        assert.equal(await page.locator('#play-button').isDisabled(), !admin);
        assert.equal(await page.locator('#room-admin-settings').evaluate(n => n.hidden), !admin);
        assert.equal(await page.locator('html').getAttribute('data-theme'), theme);
        await checkPage(page, `${prefix}-home`);
        await page.locator('#home-discovery-shelves').scrollIntoViewIfNeeded();
        await checkPage(page, `${prefix}-discovery`);
        await page.locator('#workspace').evaluate(n => n.scrollTop = 0);
        const mood = page.locator('.atlas-territory').first();
        const moodQuery = await mood.getAttribute('data-search-query');
        assert(moodQuery, 'Atlas mood tiles must declare a real music-search query');
        await mood.click();
        await page.waitForFunction(query => document.getElementById('search-input').value === query, moodQuery);
        await page.locator('#search-results').getByText('Synthetic search result').waitFor();
        await checkPage(page, `${prefix}-mood-search`);
        await page.locator('[data-nav="home"]:visible').first().click();
        await page.locator('#home-discovery-shelves [data-action="open-music-collection"]').first().click();
        await page.locator('#music-collection-tracks').getByText('Synthetic search result').waitFor();
        assert.equal(await page.locator('#music-collection-play').isDisabled(), !admin);
        await checkPage(page, `${prefix}-collection`);
        await page.locator('[data-nav="home"]:visible').first().click();
        await page.locator('#home-artists-items button').first().click();
        await page.locator('#artist-description').getByText('Synthetic artist biography.').waitFor();
        assert.equal(await page.locator('#artist-play').isDisabled(), !admin);
        await checkPage(page, `${prefix}-artist`);
        await page.locator('[data-nav="home"]:visible').first().click();
        for (const view of ['library', ...(viewport.width < 1100 ? ['queue'] : []), 'profile']) {
          await page.locator(`[data-nav="${view}"]:visible`).first().click();
          if (view === 'library') await page.locator('#library-playlists').getByText('Late night favorites').waitFor();
          await checkPage(page, `${prefix}-${view}`);
          if (view === 'library') {
            await page.locator('#library-playlists [data-action="select-playlist"]').first().click();
            await page.locator('#playlist-tracks').getByText('Soft focus').waitFor();
            assert.equal(await page.locator('[data-action="play-playlist"]').isDisabled(), !admin);
            await checkPage(page, `${prefix}-playlist`);
          }
        }
        await page.locator('[data-nav="search"]:visible').first().click();
        await page.locator('#search-input').fill('Synthetic');
        await page.locator('#search-form').evaluate(form => form.requestSubmit());
        await page.locator('#search-results').getByText('Synthetic search result').waitFor();
        await checkPage(page, `${prefix}-search`);
        await page.locator('[data-nav="home"]:visible').first().click();
        for (const panel of ['chat', 'voice', 'listeners']) {
          await page.locator(`[data-action="open-${panel}"]:visible`).first().click();
          await page.locator(`#${panel}-panel`).waitFor({ state: 'visible' });
          if (panel === 'chat') {
            await page.locator('#chat-messages').getByText('Synthetic chat message for layout testing.').waitFor();
            await page.locator('#chat-input').fill('Atlas regression message');
            await page.locator('#chat-send').click();
            await page.locator('#chat-messages').getByText('Atlas regression message').waitFor();
          }
          await checkPage(page, `${prefix}-${panel}`);
          await page.locator(`[data-action="close-${panel}"]:visible`).first().click();
        }
        await page.locator('[data-action="expand-player"]:visible').first().click();
        assert.equal(await page.locator('#workspace').evaluate(n => n.inert), true);
        if (videoMode) {
          await page.waitForFunction(() => document.getElementById('music-audio').readyState >= 2 && document.getElementById('music-audio').videoWidth > 0);
          assert.equal(await page.locator('.player-video-stage').evaluate(n => n.hidden), false);
          assert.equal(await page.locator('#music-audio').evaluate(n => n.controls), false);
          await page.waitForFunction(() => !/loading video/i.test(document.getElementById('player-video-note').textContent));
        }
        await checkPage(page, `${prefix}-player`);
        if (videoMode) {
          const localToggle = page.locator('[data-action="toggle-video"]:visible');
          assert.equal(await localToggle.isDisabled(), false, 'Listeners may change their local display mode');
          await localToggle.click();
          assert.equal(await page.locator('.player-video-stage').evaluate(n => n.hidden), true);
          await checkPage(page, `${prefix}-player-audio-view`);
          await localToggle.click();
          assert.equal(await page.locator('.player-video-stage').evaluate(n => n.hidden), false);
        }
        const resumeBefore = await page.evaluate(() => window.__fixtureCommands.filter(c => c.type === 'resume').length);
        // Dispatch through the real delegated click handler: disabled controls must not send commands.
        await page.locator('#play-button').evaluate(n => n.dispatchEvent(new MouseEvent('click', { bubbles: true })));
        await page.waitForTimeout(20);
        const resumeAfter = await page.evaluate(() => window.__fixtureCommands.filter(c => c.type === 'resume').length);
        assert.equal(resumeAfter - resumeBefore, admin ? 1 : 0);
        await page.locator('[data-action="collapse-player"]:visible').first().click();
        assert.equal(await page.locator('#workspace').evaluate(n => n.inert), false);
        for (const section of ['account', 'playback', 'appearance', 'partner', 'room']) {
          await page.locator('[data-nav="profile"]:visible').first().click();
          await page.locator(`[data-action="open-settings"][data-section="${section}"]:visible`).first().click();
          await checkPage(page, `${prefix}-${section}`);
        }
        const commands = await page.evaluate(() => window.__fixtureCommands);
        const join = commands.find(c => c.type === 'join');
        assert.equal(join.roomId, '-1004242');
        assert(join.initData.includes('NOT-A-VALID-SIGNATURE-TEST-ONLY'));
        assert((await page.evaluate(() => window.__fixtureSocketURL)).endsWith('/ws?room=-1004242'));
        assert(requests.some(r => r.path === '/api/music-discovery'));
        assert(requests.some(r => r.path === '/api/search'));
        runs.push({ prefix, requests, commands, external });
      } catch (error) {
        failures.push({ name: prefix, issue: error.stack, media: await page.locator('#music-audio').evaluate(m => ({ src: m.currentSrc, currentTime: m.currentTime, readyState: m.readyState, paused: m.paused, seeking: m.seeking, videoWidth: m.videoWidth, error: m.error?.message, note: document.getElementById('player-video-note')?.textContent })).catch(() => null) });
        await page.screenshot({ path: path.join(output, `${prefix}-FAILURE.png`), fullPage: true }).catch(() => {});
      } finally {
        for (const error of errors) failures.push({ name: prefix, issue: `JS/transport error: ${error}` });
        for (const url of failed) failures.push({ name: prefix, issue: `Asset failed: ${url}` });
        await context.close();
      }
    }
    const context = await browser.newContext({ viewport });
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    await context.route('**/*', route => route.request().url().startsWith(origin + '/') ? route.continue() : route.fulfill({ status: 200, body: '' }));
    try {
      await page.goto(`${origin}/room`);
      await page.waitForFunction(() => document.getElementById('session-notice').dataset.state === 'blocked');
      assert.equal(await page.locator('#app').evaluate(n => n.hidden), true);
      await checkPage(page, `${label}-unauthenticated`);
      for (const [name, url] of [['landing', '/'], ['privacy', '/privacy']]) { await page.goto(`${origin}${url}`); await checkPage(page, `${label}-${name}`); }
    } catch (error) { failures.push({ name: `${label}-unauthenticated-public`, issue: error.stack }); }
    await context.close();
  }
} finally {
  await writeFile(path.join(output, 'report.json'), JSON.stringify({ warning: 'Synthetic fixtures only; not live authentication, streaming, Telegram or microphone/voice proof.', mediaMode: videoMode ? 'generated local video (paused layout test); native playback proof in video_browser_check.mjs' : 'no media (layout only)', results, runs, failures }, null, 2));
  console.log(`${failures.length ? 'FAIL' : 'PASS'}: ${results.length} screenshots/checkpoints; ${failures.length} issues; artifacts: ${output}`);
  for (const failure of failures) console.error(`${failure.name}: ${failure.issue}`);
  if (failures.length) process.exitCode = 1;
  await browser.close();
  await new Promise(resolve => server.close(resolve));
}
