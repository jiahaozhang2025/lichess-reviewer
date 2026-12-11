// Records the README/announcement demo from demo mode (sample games only).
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

const CURSOR_SCRIPT = `
(() => {
  // The app smooth-scrolls after a sync; the demo does its own scrolling.
  Element.prototype.scrollIntoView = function () {};
  // Same draws on every run.
  let seed = ${Number(process.env.DEMO_SEED || 3)} >>> 0;
  Math.random = () => {
    seed = (seed + 0x6d2b79f5) >>> 0;
    let t = seed;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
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
  });
})();
`;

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
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const frameDir = fs.mkdtempSync(path.join(os.tmpdir(), 'review-demo-'));
  const server = await startServer();
  // Fall back to installed Edge or Chrome if Playwright's own browser is missing.
  const browser = await chromium.launch()
    .catch(() => chromium.launch({ channel: 'msedge' }))
    .catch(() => chromium.launch({ channel: 'chrome' }));
  const context = await browser.newContext({ viewport: VIEWPORT, deviceScaleFactor: SCALE });
  await context.addInitScript(CURSOR_SCRIPT);
  const page = await context.newPage();
  await page.goto(`http://127.0.0.1:${PORT}/`);
  await page.waitForFunction(() => window.__cursor);
  await page.waitForTimeout(400);

  // Capture every painted frame with its timestamp.
  const frames = [];
  const cdp = await context.newCDPSession(page);
  cdp.on('Page.screencastFrame', ({ data, metadata, sessionId }) => {
    const file = path.join(frameDir, `f${String(frames.length).padStart(5, '0')}.jpg`);
    fs.writeFileSync(file, Buffer.from(data, 'base64'));
    frames.push({ file, time: metadata.timestamp });
    cdp.send('Page.screencastFrameAck', { sessionId }).catch(() => {});
  });
  await cdp.send('Page.startScreencast', {
    format: 'jpeg', quality: 95,
    maxWidth: VIEWPORT.width * SCALE, maxHeight: VIEWPORT.height * SCALE,
  });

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

  // --- The demo -------------------------------------------------------------
  await wait(1300);
  await click('#username', { dx: -80 });
  await wait(250);
  await page.keyboard.type('demo', { delay: 140 });
  await wait(450);
  await click('#sync-button');
  await page.waitForSelector('#workspace:not(.hidden)');
  await wait(300);
  await scrollToShow('#workspace', 20, 1100);
  await wait(1500);

  await choose('#result-filter', 'loss');
  await wait(900);
  await choose('#speed-filter', 'blitz');
  await wait(1100);
  await click('#draw-button');
  await wait(500);
  await scrollToShow('.draw-panel', 16, 900);
  await wait(2600);

  await click('#another-button');
  await wait(2300);
  await click('#reviewed-button');
  await wait(1700);

  await scrollToShow('.history-panel', 20, 1200);
  await page.evaluate(() => window.__cursor.move(1180, 640));
  await wait(2800);
  // ---------------------------------------------------------------------------

  await cdp.send('Page.stopScreencast');
  await browser.close();
  server.kill();

  // Variable-rate frames -> concat list with real durations.
  const list = frames.map((frame, index) => {
    const next = frames[index + 1];
    const duration = next ? next.time - frame.time : 0.5;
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
