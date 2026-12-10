#!/usr/bin/env node
/** Real local A/V playback through the production app and createPlayback.
 * Only Telegram/WebSocket/API transport is synthetic; HTMLMediaElement.play,
 * metadata, decoding, seeking and clock are never mocked. No live credentials.
 * Requires ffmpeg, ffprobe, Playwright and Chromium. Run from repository root:
 * PLAYWRIGHT_MODULE=/root/.npm/_npx/e41f203b7505f1fb/node_modules/playwright/index.mjs \
 * CHROMIUM=/root/.cache/ms-playwright/chromium-1255/chrome-linux64/chrome \
 * node scripts/video_browser_check.mjs
 * VIDEO_OUTPUT selects a scratch output directory (never production assets).
 * VIDEO_VIEWPORT=mobile selects the focused 390x844 Now Playing preview.
 */
import assert from 'node:assert/strict';
import http from 'node:http';
import { execFileSync } from 'node:child_process';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../internal/webapp/static');
const output = process.env.VIDEO_OUTPUT || '/root/.hermes/cache/scratch/sylphira-video-regression';
await mkdir(output, { recursive: true });
const fixturePath = path.join(output, 'synthetic-av.mp4');
execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=24', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000', '-t', '30', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '96k', '-movflags', '+faststart', fixturePath], { timeout: 60000 });
const probe = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', fixturePath], { encoding: 'utf8' }));
assert(probe.streams.some(s => s.codec_type === 'video' && s.codec_name === 'h264'));
assert(probe.streams.some(s => s.codec_type === 'audio' && s.codec_name === 'aac'));
const audioFixturePath = path.join(output, 'synthetic-audio.m4a');
execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=660:sample_rate=48000', '-t', '30', '-c:a', 'aac', '-b:a', '96k', '-movflags', '+faststart', audioFixturePath], { timeout: 60000 });
const audioProbe = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_streams', '-of', 'json', audioFixturePath], { encoding: 'utf8' }));
assert.equal(audioProbe.streams.length, 1);
assert.equal(audioProbe.streams[0].codec_type, 'audio');
const media = await readFile(fixturePath);
const audioMedia = await readFile(audioFixturePath);
const requests = [];
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.ttf': 'font/ttf' };
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  requests.push({ path: url.pathname, range: req.headers.range || null });
  if (url.pathname.startsWith('/fixture/')) {
    if (url.pathname === '/fixture/broken.mp4') { res.writeHead(200, { 'Content-Type': 'video/mp4' }).end('not a media container'); return; }
    if (url.pathname === '/fixture/unsupported.m3u8') { res.writeHead(200, { 'Content-Type': 'application/vnd.apple.mpegurl' }).end('#EXTM3U\n'); return; }
    const bytes = url.pathname.endsWith('.m4a') ? audioMedia : media;
    const contentType = url.pathname.endsWith('.m4a') ? 'audio/mp4' : 'video/mp4';
    const range = /bytes=(\d+)-(\d*)/.exec(req.headers.range || '');
    if (range) {
      const start = Number(range[1]), end = Math.min(Number(range[2] || bytes.length - 1), bytes.length - 1);
      if (start > end) { res.writeHead(416, { 'Content-Range': `bytes */${bytes.length}` }).end(); return; }
      res.writeHead(206, { 'Content-Type': contentType, 'Accept-Ranges': 'bytes', 'Content-Range': `bytes ${start}-${end}/${bytes.length}`, 'Content-Length': end - start + 1 }).end(bytes.subarray(start, end + 1));
    } else res.writeHead(200, { 'Content-Type': contentType, 'Accept-Ranges': 'bytes', 'Content-Length': bytes.length }).end(bytes);
    return;
  }
  try {
    const relative = url.pathname === '/room' ? 'room.html' : url.pathname.startsWith('/static/') ? decodeURIComponent(url.pathname.slice(8)) : '';
    if (!relative || relative.split('/').includes('..')) { res.writeHead(404).end(); return; }
    let body = await readFile(path.join(root, relative));
    if (relative.endsWith('.html')) body = body.toString().replaceAll('{{.BotName}}', 'Sylphira Music').replaceAll('{{.BotUsername}}', 'synthetic_fixture_bot').replace(/{{[^}]+}}/g, '');
    res.writeHead(200, { 'Content-Type': types[path.extname(relative)] || 'application/octet-stream' }).end(body);
  } catch { res.writeHead(404).end(); }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || chromium.executablePath(), headless: true, args: ['--no-sandbox'] });
const viewport = process.env.VIDEO_VIEWPORT === 'mobile' ? { width: 390, height: 844 } : { width: 1440, height: 1000 };
const results = [];
let failed = false;
function installFixture({ admin, theme }) {
  localStorage.setItem('synctune:theme', JSON.stringify(theme));
  const initData = new URLSearchParams({ user: JSON.stringify({ id: 4242, first_name: 'Synthetic', last_name: 'Listener' }), start_param: '-1004242', hash: 'NOT-A-VALID-SIGNATURE-TEST-ONLY' }).toString();
  sessionStorage.setItem('synctune:room-session', JSON.stringify({ initData, roomId: '-1004242' }));
  window.__fixtureCommands = [];
  window.__fixtureTrack = (id, video = true, source = `/fixture/${id}.${video ? 'mp4' : 'm4a'}`) => ({ id, title: video ? 'Synthetic video · local A/V fixture' : 'Synthetic audio · same playback engine', artist: video ? 'Generated 440 Hz tone + test pattern' : 'Generated 660 Hz audio-only tone', duration: 30, platform: 'youtube', url: `https://example.invalid/${id}`, thumbnail: '/static/assets/artwork.svg', ready: true, isVideo: video, audioUrl: source, ...(video ? { videoUrl: source } : {}), user: 'Synthetic room (not Telegram)' });
  window.__fixtureRoom = { revision: 1, roomId: '-1004242', track: window.__fixtureTrack('video-1'), queue: [window.__fixtureTrack('video-2')], listeners: [{ userId: 4242, firstName: 'Synthetic', lastName: 'Listener', isAdmin: admin }], playback: { status: 'paused', position: 2, serverTime: Date.now() }, chatEnabled: true, chatCooldown: 0, chatSettings: { restrictedPlay: false, adminMode: 'everyone', cmdDelete: false, autoDelete: false, autoDeleteMinutes: 2, language: 'en' }, autoplay: false, loop: 0, vc: { participants: [], revision: 1 } };
  window.__fixtureEmit = (event, data, requestId) => window.__fixtureSocket?.onmessage?.({ data: JSON.stringify({ event, data, requestId }) });
  window.__fixtureUpdate = changes => {
    const room = window.__fixtureRoom;
    Object.assign(room, changes, { revision: room.revision + 1 });
    window.__fixtureEmit('room_state', room);
  };
  class FixtureSocket {
    static CONNECTING = 0; static OPEN = 1; static CLOSED = 3;
    readyState = 0;
    constructor() { window.__fixtureSocket = this; setTimeout(() => { this.readyState = 1; this.onopen?.({}); }, 10); }
    close() { this.readyState = 3; }
    send(raw) {
      const c = JSON.parse(raw); window.__fixtureCommands.push(c);
      setTimeout(() => {
        if (c.type === 'join') {
          window.__fixtureEmit('user_info', { userId: 4242, isAdmin: admin, isAuth: admin, canControl: admin, canPlay: admin, allowsWriteToPM: true });
          window.__fixtureEmit('room_state', window.__fixtureRoom);
          window.__fixtureEmit('chat_history', { messages: [] });
        } else if (c.type === 'ping') window.__fixtureEmit('pong', { clientTime: c.clientTime, serverTime: Date.now() });
        else if (['pause', 'resume', 'seek'].includes(c.type) && admin) {
          const pb = window.__fixtureRoom.playback;
          const position = pb.position + (pb.status === 'playing' ? Math.max(0, Date.now() - pb.serverTime) / 1000 : 0);
          window.__fixtureUpdate({ playback: { status: c.type === 'pause' ? 'paused' : c.type === 'resume' ? 'playing' : pb.status, position: c.type === 'seek' ? c.positionSeconds : position, serverTime: Date.now() } });
        } else if (c.type === 'get_playlists') window.__fixtureEmit('user_playlists', { playlists: [] }, c.requestId);
        else window.__fixtureEmit('ack', {}, c.requestId);
      }, 5);
    }
  }
  window.WebSocket = FixtureSocket;
}
async function mediaState(page) {
  return page.locator('#music-audio').evaluate(m => ({ tag: m.tagName, src: m.currentSrc, currentTime: m.currentTime, duration: m.duration, paused: m.paused, muted: m.muted, volume: m.volume, readyState: m.readyState, videoWidth: m.videoWidth, videoHeight: m.videoHeight, decodedFrames: m.getVideoPlaybackQuality?.().totalVideoFrames, error: m.error && { code: m.error.code, message: m.error.message }, nativePlay: HTMLMediaElement.prototype.play.toString().includes('[native code]'), musicEngines: [...document.querySelectorAll('audio,video')].filter(n => !n.closest('#voice-audios')).length, activeEngines: [...document.querySelectorAll('audio,video')].filter(n => !n.paused).length }));
}
async function settle(page) {
  await page.evaluate(async () => { await document.fonts.ready; await Promise.all(document.getAnimations().filter(a => Number.isFinite(a.effect?.getComputedTiming().endTime)).map(a => a.finished.catch(() => {}))); });
}
async function screenshot(page, name) {
  await settle(page);
  const player = page.locator('#player');
  if (await player.count()) await player.screenshot({ path: path.join(output, `${name}.png`) });
  else await page.screenshot({ path: path.join(output, `${name}.png`), fullPage: true });
}
try {
  for (const admin of [true, false]) {
    const context = await browser.newContext({ viewport, reducedMotion: 'reduce' });
    const page = await context.newPage();
    page.setDefaultTimeout(12000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await context.route('**/*', async route => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) { await route.fulfill({ status: 200, contentType: 'text/javascript', body: '' }); return; }
      if (url.pathname.startsWith('/api/')) {
        assert(route.request().headers()['x-telegram-init-data']?.includes('NOT-A-VALID-SIGNATURE-TEST-ONLY'));
        await route.fulfill({ json: url.pathname === '/api/music-discovery' ? { home: [], trending: [], charts: [], languages: [], artists: [], albums: [], playlists: [], mixes: [] } : { results: [], lines: [], synced: false } }); return;
      }
      await route.continue();
    });
    await page.addInitScript(installFixture, { admin, theme: 'light' });
    const run = { role: admin ? 'admin' : 'listener', checks: [], errors };
    results.push(run);
    try {
      await page.goto(`${origin}/room`);
      await page.waitForFunction(() => document.getElementById('session-notice').dataset.state === 'listening');
      await page.locator('#session-primary').click();
      await page.locator('#app').waitFor({ state: 'visible' });
      await page.locator('[data-action="expand-player"]:visible').first().click();
      await page.waitForFunction(() => document.getElementById('music-audio').readyState >= 2);
      let m = await mediaState(page);
      assert.equal(m.tag, 'VIDEO'); assert.equal(m.nativePlay, true); assert.equal(m.musicEngines, 1);
      assert.equal(m.videoWidth, 640); assert.equal(m.videoHeight, 360); assert(Math.abs(m.duration - 30) < .2);
      run.checks.push({ name: 'native loadedmetadata, H264 video and AAC audio fixture', media: m });
      assert.equal(await page.locator('#play-button').isDisabled(), !admin);
      assert.equal(await page.locator('#player-seek').isDisabled(), !admin);
      if (admin) await page.locator('#play-button').click();
      else await page.evaluate(() => window.__fixtureUpdate({ playback: { status: 'playing', position: 2, serverTime: Date.now() } }));
      await page.waitForFunction(() => !document.getElementById('music-audio').paused);
      const start = (await mediaState(page)).currentTime;
      await page.waitForTimeout(1100);
      m = await mediaState(page);
      assert(m.currentTime > start + .65, `real media time did not advance: ${start} -> ${m.currentTime}`);
      assert(m.decodedFrames > 0); assert.equal(m.activeEngines, 1);
      run.checks.push({ name: 'native play advances actual decoded media clock', start, media: m });
      await screenshot(page, `nowplaying-video-${run.role}-light`);
      const fullscreen = page.locator('#player-video-fullscreen');
      assert.equal(await fullscreen.isDisabled(), false);
      await fullscreen.click();
      await page.waitForFunction(() => document.fullscreenElement?.classList.contains('player-video-stage'));
      assert.equal(await page.locator('#music-audio').evaluate(n => n.controls), false, 'fullscreen must retain permissioned transport, never native controls');
      await fullscreen.click();
      await page.waitForFunction(() => !document.fullscreenElement);
      run.checks.push({ name: 'native fullscreen enters/exits without enabling unpermissioned controls' });
      // Exercise role permission handlers even if a disabled button receives an event.
      if (!admin) {
        const before = await page.evaluate(() => window.__fixtureCommands.filter(c => ['pause', 'resume', 'seek'].includes(c.type)).length);
        await page.locator('#play-button').evaluate(n => n.dispatchEvent(new MouseEvent('click', { bubbles: true })));
        await page.locator('#player-seek').evaluate(n => { n.value = '10'; n.dispatchEvent(new Event('change', { bubbles: true })); });
        await page.waitForTimeout(40);
        const after = await page.evaluate(() => window.__fixtureCommands.filter(c => ['pause', 'resume', 'seek'].includes(c.type)).length);
        assert.equal(after, before); run.checks.push({ name: 'listener cannot send room pause/resume/seek' });
      }
      if (admin) await page.locator('#play-button').click();
      else await page.evaluate(() => window.__fixtureUpdate({ playback: { status: 'paused', position: 5, serverTime: Date.now() } }));
      await page.waitForFunction(() => document.getElementById('music-audio').paused);
      const pausedTime = (await mediaState(page)).currentTime;
      await page.waitForTimeout(450);
      assert(Math.abs((await mediaState(page)).currentTime - pausedTime) < .1);
      run.checks.push({ name: 'room pause stops native media clock', pausedTime });
      if (admin) {
        await page.locator('#player-seek').evaluate(n => { n.value = '12'; n.dispatchEvent(new Event('change', { bubbles: true })); });
        await page.waitForFunction(() => window.__fixtureCommands.some(c => c.type === 'seek' && c.positionSeconds === 12));
      } else await page.evaluate(() => window.__fixtureUpdate({ playback: { status: 'paused', position: 12, serverTime: Date.now() } }));
      await page.waitForFunction(() => Math.abs(document.getElementById('music-audio').currentTime - 12) < .3);
      await page.waitForFunction(() => {
        const media = document.getElementById('music-audio');
        return media.readyState >= 2 && media.videoWidth > 0 && !/loading video/i.test(document.getElementById('player-video-note').textContent);
      });
      run.checks.push({ name: 'room seek applies to real loaded media and clears stale loading overlay', media: await mediaState(page) });
      // UI contract intentionally discovered from accessible actions, not CSS structure.
      const toggle = page.locator('[data-action="toggle-video"]:visible').first();
      assert.equal(await toggle.count(), 1, 'built-in local video/audio toggle is missing');
      if (admin) await page.locator('#play-button').click();
      else await page.evaluate(() => window.__fixtureUpdate({ playback: { status: 'playing', position: 12, serverTime: Date.now() } }));
      await page.waitForFunction(() => !document.getElementById('music-audio').paused);
      const beforeToggle = await page.evaluate(() => window.__fixtureCommands.length);
      const beforeToggleMedia = await mediaState(page);
      const sameSource = beforeToggleMedia.src;
      assert.equal(await toggle.getAttribute('aria-pressed'), 'true');
      await toggle.click();
      await page.waitForTimeout(450);
      m = await mediaState(page);
      assert.equal(m.src, sameSource); assert.equal(m.musicEngines, 1); assert.equal(m.activeEngines, 1); assert.equal(m.paused, false);
      assert(m.currentTime > beforeToggleMedia.currentTime + .2, 'local audio view must keep the same real A/V stream advancing');
      assert.equal(await toggle.getAttribute('aria-pressed'), 'false');
      assert.equal(await page.locator('.player-video-stage').evaluate(n => n.hidden), true);
      assert.equal(await page.evaluate(start => window.__fixtureCommands.slice(start).filter(c => !['ping'].includes(c.type)).length, beforeToggle), 0, 'local display preference must not change room playback');
      run.checks.push({ name: 'local audio/video toggle keeps one engine/source/time and sends no room command', media: m });
      await toggle.click();
      await page.evaluate(() => { const next = window.__fixtureTrack('video-2'); delete next.videoUrl; window.__fixtureUpdate({ track: next, queue: [], playback: { status: 'playing', position: 3, serverTime: Date.now() } }); });
      await page.waitForFunction(() => document.getElementById('music-audio').currentSrc.includes('video-2.mp4') && !document.getElementById('music-audio').paused);
      m = await mediaState(page); assert.equal(m.activeEngines, 1);
      run.checks.push({ name: 'server queue/source transition replaces engine source', media: m });
      await page.evaluate(() => window.__fixtureUpdate({ track: window.__fixtureTrack('audio-1', false), playback: { status: 'playing', position: 1, serverTime: Date.now() } }));
      await page.waitForFunction(() => document.getElementById('music-audio').currentSrc.includes('audio-1.m4a') && !document.getElementById('music-audio').paused);
      const audioStart = (await mediaState(page)).currentTime;
      await page.waitForTimeout(800);
      m = await mediaState(page);
      assert.equal(m.videoWidth, 0); assert.equal(m.activeEngines, 1);
      assert(m.currentTime > audioStart + .4, 'native AAC audio clock must advance');
      await screenshot(page, `nowplaying-audio-${run.role}-light`);
      run.checks.push({ name: 'audio-only contract works in same single playback engine', media: await mediaState(page) });
      const requestVideo = page.locator('#player-video-request');
      assert.equal(await requestVideo.isDisabled(), !admin);
      if (!admin) {
        const count = await page.evaluate(() => window.__fixtureCommands.filter(c => ['play', 'enqueue'].includes(c.type)).length);
        await requestVideo.evaluate(n => n.dispatchEvent(new MouseEvent('click', { bubbles: true })));
        await page.waitForTimeout(40);
        assert.equal(await page.evaluate(() => window.__fixtureCommands.filter(c => ['play', 'enqueue'].includes(c.type)).length), count);
        // Ordinary listeners can queue only when the server grants canPlay;
        // canControl remains false, so the same button must not replace playback.
        await page.evaluate(() => window.__fixtureEmit('user_info', { userId: 4242, isAdmin: false, isAuth: false, canControl: false, canPlay: true, allowsWriteToPM: true }));
        await page.waitForFunction(() => !document.getElementById('player-video-request').disabled);
      }
      await requestVideo.click();
      const expectedRequest = admin ? 'play' : 'enqueue';
      await page.waitForFunction(type => window.__fixtureCommands.some(c => c.type === type && c.track?.isVideo === true), expectedRequest);
      const videoCommand = await page.evaluate(type => window.__fixtureCommands.findLast(c => c.type === type), expectedRequest);
      assert.equal(videoCommand.force, admin); assert.equal(videoCommand.track.id, 'audio-1');
      run.checks.push({ name: 'built-in Play video / Queue video honors canPlay and canControl', command: videoCommand });
      // A failed optional video URL may recover to the distinct usable audio URL.
      await page.evaluate(() => window.__fixtureUpdate({ track: { ...window.__fixtureTrack('broken', true), audioUrl: '/fixture/fallback.m4a' }, playback: { status: 'playing', position: 1, serverTime: Date.now() } }));
      await page.waitForFunction(() => document.getElementById('music-audio').currentSrc.includes('fallback.m4a') && !document.getElementById('music-audio').paused);
      m = await mediaState(page); assert.equal(m.videoWidth, 0); assert.equal(m.activeEngines, 1);
      run.checks.push({ name: 'real failed video source falls back to distinct native AAC audio', media: m });
      // Corrupt bytes are a real decoder failure; no synthetic error dispatch.
      await page.evaluate(() => window.__fixtureUpdate({ track: window.__fixtureTrack('broken', true), playback: { status: 'playing', position: 0, serverTime: Date.now() } }));
      await page.waitForFunction(() => document.getElementById('music-audio').error !== null);
      await page.waitForFunction(async () => (await import('/static/js/core.js')).state.audioStatus.toLowerCase().includes('retry'));
      run.checks.push({ name: 'real corrupt MP4 decoder error exposes Retry', media: await mediaState(page) });
      // No HLS library is served: this is the real unsupported-device branch.
      await page.evaluate(() => { window.Hls = undefined; window.__fixtureUpdate({ track: window.__fixtureTrack('unsupported', true, '/fixture/unsupported.m3u8') }); });
      await page.waitForFunction(async () => /can.t play|unsupported|unavailable/i.test((await import('/static/js/core.js')).state.audioStatus));
      run.checks.push({ name: 'unsupported HLS gracefully reports unavailable device' });
      // Stale failed-source retry must not clobber the next valid queue item.
      await page.evaluate(() => window.__fixtureUpdate({ track: window.__fixtureTrack('recovered'), playback: { status: 'playing', position: 1, serverTime: Date.now() } }));
      await page.waitForFunction(() => document.getElementById('music-audio').currentSrc.includes('recovered.mp4') && !document.getElementById('music-audio').paused);
      await page.waitForTimeout(2100);
      m = await mediaState(page); assert(m.src.includes('recovered.mp4')); assert.equal(m.error, null); assert.equal(m.activeEngines, 1);
      run.checks.push({ name: 'valid source recovers after decoder/unsupported errors without stale retry', media: m });
      assert.deepEqual(errors, []);
      run.passed = true;
    } catch (error) {
      run.passed = false; run.failure = error.stack; failed = true;
      run.finalMedia = await mediaState(page).catch(() => null);
      await page.screenshot({ path: path.join(output, `failure-${run.role}.png`), fullPage: true }).catch(() => {});
    } finally { await context.close(); }
  }
} finally {
  await browser.close();
  await new Promise(resolve => server.close(resolve));
  await writeFile(path.join(output, 'report.json'), JSON.stringify({ scope: 'Production frontend and native Chromium decoding/playback. Synthetic room transport, generated local A/V only; not live Telegram/backend/voice verification.', fixture: { path: fixturePath, bytes: media.length, probe, audio: { path: audioFixturePath, bytes: audioMedia.length, probe: audioProbe } }, requests, results }, null, 2));
}
console.log(JSON.stringify({ output, passed: !failed, runs: results.map(r => ({ role: r.role, passed: r.passed, checks: r.checks.length, failure: r.failure })) }, null, 2));
if (failed) process.exitCode = 1;
