// Records the README/announcement demo.
//
// Two modes:
//   sample (default)  demo mode's made-up games.
//   real              REAL_USER=<lichess name> FEATURE_GAME=<game id>
//                     Your real games, fetched from Lichess when you record.
//                     Before the page sees them, your name becomes "you", and
//                     other people's names, all dates and your rating become
//                     placeholders, which are also blurred. Bot and Stockfish
//                     names stay. The draw is steered to FEATURE_GAME. Keep
//                     REAL_USER and FEATURE_GAME out of the repo: a game ID
//                     leads straight to your profile.
//
//   LICHESS_CLIP=<dir>  (real mode, optional) After the draw, click "Open on
//                     Lichess" and play a Lichess tab built from stills of the
//                     game page (already masked), then come back and mark the
//                     game reviewed. Lichess blocks automated browsers, so the
//                     stills are taken from a normal browser beforehand. The
//                     dir holds top.png (before the click), running.png (the
//                     page after the click, as tall as a scroll of `scroll`
//                     px), done.png (finished analysis, at that scroll) and
//                     meta.json: { width, height, scroll, button: [x, y],
//                     rest: [x, y] } in still pixels.
//
// Needs Playwright and ffmpeg on PATH. Playwright is not a dependency of this
// app; point NODE_PATH at any node_modules folder that has it, e.g.
//   npx -y playwright install chromium   (once)
//   NODE_PATH=/path/to/node_modules node scripts/record-demo.js
//
// Writes docs/demo.mp4 (1920x1080) and docs/demo.gif (960 px wide).

const { spawn, execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require('playwright');

const ROOT = path.join(__dirname, '..');
const OUT_DIR = path.join(ROOT, 'docs');
const PORT = 4190;
const VIEWPORT = { width: 1280, height: 720 };
const SCALE = 1.5;
const REAL_USER = process.env.REAL_USER || '';
const FEATURE_GAME = process.env.FEATURE_GAME || '';
const LICHESS_CLIP = process.env.LICHESS_CLIP || '';

// A stand-in Lichess tab: the stills stacked, revealed and scrolled on cue.
const lichessPage = () => `<!DOCTYPE html><html><head><style>
  html, body { margin: 0; height: 100%; overflow: hidden; background: #edebe9; }
  img { position: absolute; left: 0; top: 0; width: 100%; display: block; }
  #running, #done { opacity: 0; }
  #done { transition: opacity 350ms ease; }
</style></head><body>
  <img id="top" src="/__lichess/top.png"><img id="running" src="/__lichess/running.png"><img id="done" src="/__lichess/done.png">
</body></html>`;

function pageScript(redactNames) {
  return `
(() => {
  // The app smooth-scrolls after a sync; the demo does its own scrolling.
  Element.prototype.scrollIntoView = function () {};
  // Same draws on every run, unless the demo steers the next one.
  let seed = ${Number(process.env.DEMO_SEED || 3)} >>> 0;
  window.__forceRandom = null;
  Math.random = () => {
    if (window.__forceRandom !== null) {
      const value = window.__forceRandom;
      window.__forceRandom = null;
      return value;
    }
    seed = (seed + 0x6d2b79f5) >>> 0;
    let t = seed;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const redactNames = ${redactNames ? JSON.stringify(redactNames) : 'null'};
  addEventListener('DOMContentLoaded', () => {
    const cursor = document.createElement('div');
    cursor.id = 'demo-cursor';
    cursor.innerHTML = '<svg width="26" height="30" viewBox="0 0 26 30"><path d="M3 2 L3 24 L9 18.5 L13.2 27.5 L17 25.8 L12.9 17 L21 17 Z" fill="#17211c" stroke="#fff" stroke-width="2" stroke-linejoin="round"/></svg><span></span>';
    const style = document.createElement('style');
    style.textContent = \`
      html { scroll-behavior: auto !important; }
      #demo-cursor { position: fixed; left: 0; top: 0; z-index: 2147483647; pointer-events: none;
        transform: translate(640px, 520px); transition: transform 650ms cubic-bezier(.45,.05,.25,1);
        filter: drop-shadow(0 2px 3px rgba(0,0,0,.25)); }
      #demo-cursor svg { display: block; transition: transform 120ms ease; }
      #demo-cursor.down svg { transform: scale(.86); }
      #demo-cursor span { position: absolute; left: -15px; top: -14px; width: 36px; height: 36px; border-radius: 50%;
        background: rgba(45,106,79,.35); transform: scale(0); opacity: 0; }
      #demo-cursor.ping span { animation: demo-ping 450ms ease-out; }
      @keyframes demo-ping { from { transform: scale(.2); opacity: 1; } to { transform: scale(1.4); opacity: 0; } }
      .redact, .redact * { color: transparent !important; text-shadow: 0 0 8px rgba(23,33,28,.9) !important;
        text-decoration: none !important; }
      body.redacting #username { color: transparent !important; text-shadow: 0 0 8px rgba(23,33,28,.9); }
    \`;
    document.head.append(style);
    document.body.append(cursor);
    window.__cursor = {
      move(x, y) { cursor.style.transform = 'translate(' + (x - 4) + 'px,' + (y - 3) + 'px)'; },
      press() {
        cursor.classList.remove('ping'); void cursor.offsetWidth;
        cursor.classList.add('down', 'ping');
        setTimeout(() => cursor.classList.remove('down'), 160);
      },
    };

    if (!redactNames) return;
    // Blur placeholders the moment they render (observer callbacks run before paint).
    document.body.classList.add('redacting');
    const people = new Set(redactNames);
    const mark = (element, on) => element && element.classList.toggle('redact', Boolean(on));
    const redact = () => {
      const opponent = document.querySelector('#opponent-name');
      const human = opponent && people.has(opponent.textContent);
      mark(document.querySelector('#user-rating'), true);
      mark(document.querySelector('#game-date'), true);
      mark(opponent, human);
      mark(document.querySelector('#opponent-rating'), human);
      document.querySelectorAll('.history-row').forEach((row) => {
        const link = row.querySelector('a');
        mark(link, people.has(link.textContent.replace(/^vs /, '')));
        mark(row.children[2], true);
      });
    };
    redact();
    new MutationObserver(redact).observe(document.body, { subtree: true, childList: true, characterData: true });
  });
})();
`;
}

// Real games with everything identifying swapped out before the page sees it.
async function realProfile() {
  const { syncGames } = require('../server.js');
  // Lichess streams about 20 games a second, so REAL_CACHE=<file outside the
  // repo> keeps the raw sync between takes.
  const cache = process.env.REAL_CACHE;
  const games = cache && fs.existsSync(cache)
    ? JSON.parse(fs.readFileSync(cache, 'utf8'))
    : await syncGames(REAL_USER, 3000);
  if (cache && !fs.existsSync(cache)) fs.writeFileSync(cache, JSON.stringify(games));
  const self = REAL_USER.toLowerCase();
  const letters = 'abcdefghijklmnopqrstuvwxyz0123456789';
  const fakes = new Map();
  const fakeName = (name) => {
    if (!fakes.has(name)) {
      const length = 6 + Math.floor(Math.random() * 7);
      fakes.set(name, Array.from({ length }, () => letters[Math.floor(Math.random() * letters.length)]).join(''));
    }
    return fakes.get(name);
  };
  const keeps = (name, title) => title === 'BOT' || name === 'Anonymous' || name.startsWith('Stockfish level');
  const shift = -Math.round((200 + Math.random() * 200) * 24 * 60 * 60 * 1000);
  const placeholderRating = 1500;

  let saved = {};
  try {
    saved = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'review-data.json'), 'utf8')).profiles?.[self]?.tracking || {};
  } catch {}

  const sanitized = games.map((game) => {
    const copy = structuredClone(game);
    const botName = game.opponent.title === 'BOT' ? game.opponent.name : null;
    for (const side of ['white', 'black']) {
      const player = copy[side];
      if (player.name.toLowerCase() === self) {
        player.name = 'you';
        player.rating = placeholderRating;
      } else if (!keeps(player.name, player.name === botName ? 'BOT' : null)) {
        player.name = fakeName(player.name);
        player.rating = placeholderRating;
      }
    }
    if (!keeps(copy.opponent.name, copy.opponent.title)) {
      copy.opponent.name = fakeName(copy.opponent.name);
      copy.opponent.rating = placeholderRating;
    }
    copy.createdAt += shift;
    copy.lastMoveAt = (copy.lastMoveAt || game.createdAt) + shift;
    copy.url = 'https://lichess.org/';
    copy.tracking = saved[game.id] || {};
    return copy;
  });

  const leaked = JSON.stringify(sanitized).toLowerCase().includes(self);
  if (leaked) throw new Error('Sanitized data still contains the username.');
  if (FEATURE_GAME && !sanitized.some((game) => game.id === FEATURE_GAME)) {
    throw new Error('FEATURE_GAME is not among the synced games.');
  }
  return { games: sanitized, redactNames: [...fakes.values()] };
}

async function routeApi(page, profile) {
  const byId = new Map(profile.games.map((game) => [game.id, game]));
  await page.route('**/api/state*', (route) => route.fulfill({ json: { games: [], lastSyncedAt: null, username: null } }));
  await page.route('**/api/sync', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1500));
    await route.fulfill({ json: { username: 'you', lastSyncedAt: Date.now(), games: profile.games } });
  });
  await page.route('**/api/games/*/tracking', async (route) => {
    const id = route.request().url().split('/api/games/')[1].split('/')[0];
    const { action } = route.request().postDataJSON();
    const game = byId.get(id);
    const tracking = { ...game.tracking };
    if (action === 'opened') tracking.openedAt = Date.now();
    if (action === 'reviewed') tracking.reviewedAt = Date.now();
    if (action === 'unreviewed') delete tracking.reviewedAt;
    game.tracking = tracking;
    await route.fulfill({ json: { tracking } });
  });
}

function startServer() {
  const server = spawn(process.execPath, [path.join(ROOT, 'server.js'), '--demo'], {
    env: { ...process.env, PORT: String(PORT), NO_OPEN: '1' },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  return new Promise((resolve, reject) => {
    server.stdout.on('data', (chunk) => {
      if (String(chunk).includes('running at')) resolve(server);
    });
    server.on('exit', (code) => reject(new Error(`Server exited (${code}).`)));
  });
}

async function main() {
  if (REAL_USER && !FEATURE_GAME) throw new Error('Real mode needs FEATURE_GAME.');
  if (LICHESS_CLIP && !REAL_USER) throw new Error('LICHESS_CLIP needs real mode.');
  const profile = REAL_USER ? await realProfile() : null;
  if (profile) console.log(`${profile.games.length} real games, ${profile.redactNames.length} people masked`);
  const clip = LICHESS_CLIP ? JSON.parse(fs.readFileSync(path.join(LICHESS_CLIP, 'meta.json'), 'utf8')) : null;

  fs.mkdirSync(OUT_DIR, { recursive: true });
  const frameDir = fs.mkdtempSync(path.join(os.tmpdir(), 'review-demo-'));
  const server = await startServer();
  // Fall back to installed Edge or Chrome if Playwright's own browser is missing.
  const browser = await chromium.launch()
    .catch(() => chromium.launch({ channel: 'msedge' }))
    .catch(() => chromium.launch({ channel: 'chrome' }));
  const context = await browser.newContext({ viewport: VIEWPORT, deviceScaleFactor: SCALE });
  await context.addInitScript(pageScript(profile?.redactNames));
  if (clip) {
    await context.route(/\/__lichess(\/|$)/, (route) => {
      const name = new URL(route.request().url()).pathname.replace(/^\/__lichess\/?/, '');
      if (!name) return route.fulfill({ contentType: 'text/html', body: lichessPage() });
      return route.fulfill({ path: path.join(LICHESS_CLIP, path.basename(name)) });
    });
  }
  const page = await context.newPage();
  if (profile) await routeApi(page, profile);
  await page.goto(`http://127.0.0.1:${PORT}/`);
  await page.waitForFunction(() => window.__cursor);
  await page.waitForTimeout(400);

  // Capture every painted frame with its timestamp. A frame lasts until the
  // next one; the last frame before a stop lasts until the stop.
  const frames = [];
  let cdp = null;
  const startCapture = async (target) => {
    const session = await context.newCDPSession(target);
    cdp = session;
    session.on('Page.screencastFrame', ({ data, metadata, sessionId }) => {
      const file = path.join(frameDir, `f${String(frames.length).padStart(5, '0')}.jpg`);
      fs.writeFileSync(file, Buffer.from(data, 'base64'));
      frames.push({ file, time: metadata.timestamp, arrived: Date.now() });
      session.send('Page.screencastFrameAck', { sessionId }).catch(() => {});
    });
    await session.send('Page.startScreencast', {
      format: 'jpeg', quality: 95,
      maxWidth: VIEWPORT.width * SCALE, maxHeight: VIEWPORT.height * SCALE,
    });
  };
  const stopCapture = async () => {
    await cdp.send('Page.stopScreencast');
    await cdp.detach().catch(() => {});
    const last = frames[frames.length - 1];
    if (last) last.duration = Math.max(0.04, (Date.now() - last.arrived) / 1000);
  };
  await startCapture(page);

  const wait = (ms) => page.waitForTimeout(ms);
  const scrollTo = async (top, ms = 900) => {
    await page.evaluate(([target, duration]) => new Promise((done) => {
      const start = scrollY;
      const max = document.documentElement.scrollHeight - innerHeight;
      const end = Math.max(0, Math.min(max, target));
      const t0 = performance.now();
      const step = (now) => {
        const p = Math.min(1, (now - t0) / duration);
        const eased = p < 0.5 ? 2 * p * p : 1 - (-2 * p + 2) ** 2 / 2;
        scrollTo(0, start + (end - start) * eased);
        if (p < 1) requestAnimationFrame(step); else done();
      };
      requestAnimationFrame(step);
    }), [top, ms]);
  };
  const scrollToShow = async (selector, offset = 24, ms) => {
    const top = await page.$eval(selector, (el) => el.getBoundingClientRect().top + scrollY);
    await scrollTo(top - offset, ms);
  };
  const moveTo = async (selector, { dx = 0, dy = 0, pause = 750 } = {}) => {
    const box = await page.locator(selector).boundingBox();
    await page.evaluate(([x, y]) => window.__cursor.move(x, y), [box.x + box.width / 2 + dx, box.y + box.height / 2 + dy]);
    await wait(pause);
  };
  const click = async (selector, options) => {
    await moveTo(selector, options);
    await page.evaluate(() => window.__cursor.press());
    await page.locator(selector).click();
  };
  const choose = async (selector, value) => {
    await moveTo(selector, { dx: 40 });
    await page.evaluate(() => window.__cursor.press());
    await page.selectOption(selector, value);
  };
  const steerNextDraw = (id) => page.evaluate((gameId) => {
    const pool = filteredGames();
    const index = pool.findIndex((game) => game.id === gameId);
    if (index < 0) throw new Error('Featured game is not in the filtered pool.');
    window.__forceRandom = (index + 0.5) / pool.length;
  }, id);

  // "Open on Lichess", the stand-in Lichess tab, then back to the app.
  const lichessTab = async () => {
    // Keep the click from opening a real tab; the app still records "opened".
    await page.evaluate(() => document.querySelector('#open-game')
      .addEventListener('click', (event) => event.preventDefault()));
    await click('#open-game', { pause: 900 });
    await wait(500);
    const from = await page.locator('#open-game').boundingBox();
    await stopCapture();

    const tab = await context.newPage();
    await tab.goto(`http://127.0.0.1:${PORT}/__lichess`);
    await tab.waitForFunction(() => window.__cursor
      && [...document.images].every((img) => img.complete && img.naturalWidth));
    const k = VIEWPORT.width / clip.width;
    const cursorTo = (x, y) => tab.evaluate(([cx, cy]) => window.__cursor.move(cx, cy), [x, y]);
    await cursorTo(from.x + from.width / 2, from.y + from.height / 2);
    await tab.waitForTimeout(700); // let the cursor settle before filming
    await startCapture(tab);
    await tab.waitForTimeout(1000);
    await cursorTo(clip.button[0] * k, clip.button[1] * k);
    await tab.waitForTimeout(850);
    await tab.evaluate(() => window.__cursor.press());
    await tab.waitForTimeout(160);
    await tab.evaluate(() => { document.querySelector('#running').style.opacity = '1'; });
    await tab.waitForTimeout(900);
    // Scroll down to the analysis panel while the cursor heads for the graph.
    await cursorTo(clip.rest[0] * k, clip.rest[1] * k);
    await tab.evaluate(([dy, ms]) => new Promise((done) => {
      const strip = document.querySelector('#running');
      const t0 = performance.now();
      const step = (now) => {
        const p = Math.min(1, (now - t0) / ms);
        const eased = p < 0.5 ? 2 * p * p : 1 - (-2 * p + 2) ** 2 / 2;
        strip.style.transform = `translateY(${-dy * eased}px)`;
        if (p < 1) requestAnimationFrame(step); else done();
      };
      requestAnimationFrame(step);
    }), [clip.scroll * k, 900]);
    await tab.waitForTimeout(1300);
    // The wait for the analysis is cut: straight to the finished graph.
    await tab.evaluate(() => { document.querySelector('#done').style.opacity = '1'; });
    await tab.waitForTimeout(3000);
    await stopCapture();
    await tab.close();

    await page.bringToFront();
    await startCapture(page);
    await wait(600);
  };

  // --- The demo -------------------------------------------------------------
  await wait(1300);
  await click('#username', { dx: -80 });
  await wait(250);
  await page.keyboard.type(profile ? 'xxxxxxx' : 'demo', { delay: 140 });
  await wait(450);
  if (profile) {
    await choose('#max-games', '3000');
    await wait(450);
  }
  await click('#sync-button');
  await page.waitForSelector('#workspace:not(.hidden)');
  await wait(300);
  await scrollToShow('#workspace', 20, 1100);
  await wait(1500);

  await choose('#result-filter', 'loss');
  await wait(900);
  await choose('#speed-filter', 'blitz');
  await wait(1100);
  if (profile) await steerNextDraw(FEATURE_GAME);
  await click('#draw-button');
  await wait(500);
  await scrollToShow('.draw-panel', 16, 900);
  await wait(profile ? 3400 : 2600);

  if (clip) {
    await lichessTab();
  } else if (profile) {
    await moveTo('#open-game', { pause: 1100 });
  } else {
    await click('#another-button');
    await wait(2300);
  }
  await click('#reviewed-button');
  await wait(1700);

  await scrollToShow('.history-panel', 20, 1200);
  await page.evaluate(() => window.__cursor.move(1180, 640));
  await wait(2800);
  // ---------------------------------------------------------------------------

  await stopCapture();
  await browser.close();
  server.kill();

  // Variable-rate frames -> concat list with real durations.
  const list = frames.map((frame, index) => {
    const next = frames[index + 1];
    const duration = frame.duration ?? (next ? next.time - frame.time : 0.5);
    return `file '${frame.file.replaceAll('\\', '/')}'\nduration ${duration.toFixed(4)}`;
  });
  list.push(`file '${frames[frames.length - 1].file.replaceAll('\\', '/')}'`);
  const listFile = path.join(frameDir, 'frames.txt');
  fs.writeFileSync(listFile, list.join('\n'));

  const mp4 = path.join(OUT_DIR, 'demo.mp4');
  const gif = path.join(OUT_DIR, 'demo.gif');
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', listFile,
    '-vf', 'fps=30,scale=1920:1080:flags=lanczos,format=yuv420p',
    '-c:v', 'libx264', '-preset', 'slow', '-crf', '18', '-movflags', '+faststart', '-threads', '4', mp4], { stdio: 'inherit' });
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', mp4,
    '-vf', 'fps=12,scale=960:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=128:stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle',
    '-threads', '4', gif], { stdio: 'inherit' });

  fs.rmSync(frameDir, { recursive: true, force: true });
  const size = (file) => `${(fs.statSync(file).size / 1e6).toFixed(1)} MB`;
  console.log(`${frames.length} frames -> ${mp4} (${size(mp4)}), ${gif} (${size(gif)})`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
