import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { chromium } from '/home/eyamim/.hermes/hermes-agent/node_modules/playwright/index.mjs';

const DIST_DIR = '/home/eyamim/Projects/black-room-v2/dist';
const OUT_DIR = '/home/eyamim/.gemini/antigravity-cli/brain/ca9b5e78-8579-40a5-8d72-89b4a91713be';

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.mp3': 'audio/mpeg',
};

function startStaticServer(rootDir) {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const reqPath = (req.url || '/').split('?')[0];
      const safePath = reqPath === '/' ? '/index.html' : reqPath;
      const fullPath = path.join(rootDir, safePath);
      if (!fullPath.startsWith(rootDir) || !fs.existsSync(fullPath)) {
        res.writeHead(404);
        res.end('Not Found');
        return;
      }
      const ext = path.extname(fullPath);
      res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
      fs.createReadStream(fullPath).pipe(res);
    });
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, url: `http://127.0.0.1:${addr.port}` });
    });
  });
}

async function runPlaytest() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const { server, url } = await startStaticServer(DIST_DIR);
  console.log(`[PLAYTEST v3.0] Serving dist at ${url}`);

  const errors = [];
  let browser;

  try {
    browser = await chromium.launch({
      executablePath: '/usr/bin/chromium',
      headless: true,
      env: {
        ...process.env,
        XDG_CONFIG_HOME: '/tmp/pw-cfg',
        XDG_CACHE_HOME: '/tmp/pw-cache',
      },
      args: [
        '--no-sandbox',
        '--disable-setuid-sandbox',
        '--ignore-gpu-blocklist',
        '--enable-webgl',
        '--use-gl=angle',
        '--use-angle=swiftshader',
        '--disable-dev-shm-usage',
        '--disable-crash-reporter',
      ],
    });

    // === 1. DESKTOP 1440x900 SEATED POV + OVERHEAD TOP VIEW ===
    const desktopCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await desktopCtx.newPage();
    page.on('pageerror', (err) => errors.push(`DESKTOP PAGEERROR: ${err.message}`));
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(`DESKTOP CONSOLE_ERROR: ${msg.text()}`);
    });

    await page.goto(url, { waitUntil: 'networkidle' });
    await page.waitForTimeout(900);
    await page.screenshot({ path: path.join(OUT_DIR, 'v31_01_desktop_seated.png') });
    console.log('[PLAYTEST v3.1] Captured v31_01_desktop_seated.png');

    // Verify PA toggle button cycles cleanly: PA: MAJOR -> PA: ALL -> PA: OFF -> PA: MAJOR
    const paInitial = await page.textContent('#btn-pa');
    await page.click('#btn-pa');
    const paSecond = await page.textContent('#btn-pa');
    await page.click('#btn-pa');
    const paThird = await page.textContent('#btn-pa');
    await page.click('#btn-pa');
    const paFourth = await page.textContent('#btn-pa');
    console.log(`[PLAYTEST v3.1] PA Toggle Cycle: ${paInitial} -> ${paSecond} -> ${paThird} -> ${paFourth}`);
    if (paInitial !== 'PA: MAJOR' || paSecond !== 'PA: ALL' || paThird !== 'PA: OFF' || paFourth !== 'PA: MAJOR') {
      errors.push(`PA toggle mismatch: ${paInitial} -> ${paSecond} -> ${paThird} -> ${paFourth}`);
    }

    await page.click('#btn-deal');
    await page.waitForFunction(() => !document.getElementById('turn-dock')?.classList.contains('hidden'), {
      timeout: 15000,
    });
    await page.waitForTimeout(700);
    await page.screenshot({ path: path.join(OUT_DIR, 'v31_02_desktop_player_turn.png') });
    console.log('[PLAYTEST v3.1] Captured v31_02_desktop_player_turn.png');

    // Toggle Overhead Top View (verify ZERO lamp blocking!)
    await page.click('#btn-camera');
    await page.waitForTimeout(1000);
    await page.screenshot({ path: path.join(OUT_DIR, 'v31_03_desktop_top_view.png') });
    console.log('[PLAYTEST v3.1] Captured v31_03_desktop_top_view.png');

    // Back to Seated POV & Stand to observe clean bot turn
    await page.click('#btn-camera');
    await page.waitForTimeout(700);
    await page.click('#btn-stand');
    await page.waitForTimeout(1400);
    await page.screenshot({ path: path.join(OUT_DIR, 'v31_04_desktop_bot_turn.png') });
    console.log('[PLAYTEST v3.1] Captured v31_04_desktop_bot_turn.png');

    await desktopCtx.close();

    // === 2. MOBILE PHONE PORTRAIT 390x844 ===
    const mobileCtx = await browser.newContext({
      viewport: { width: 390, height: 844 },
      isMobile: true,
      hasTouch: true,
    });
    const mPage = await mobileCtx.newPage();
    mPage.on('pageerror', (err) => errors.push(`MOBILE PAGEERROR: ${err.message}`));
    mPage.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(`MOBILE CONSOLE_ERROR: ${msg.text()}`);
    });

    await mPage.goto(url, { waitUntil: 'networkidle' });
    await mPage.waitForTimeout(900);
    await mPage.click('#btn-deal');
    await mPage.waitForFunction(() => !document.getElementById('turn-dock')?.classList.contains('hidden'), {
      timeout: 15000,
    });
    await mPage.waitForTimeout(700);
    await mPage.screenshot({ path: path.join(OUT_DIR, 'v31_05_mobile_player_turn.png') });
    console.log('[PLAYTEST v3.1] Captured v31_05_mobile_player_turn.png');

    await mobileCtx.close();

    if (errors.length > 0) {
      console.error('[PLAYTEST v3.0] ERRORS:', errors);
      process.exitCode = 1;
    } else {
      console.log('[PLAYTEST v3.0] ZERO desktop or mobile errors!');
    }
  } finally {
    if (browser) await browser.close();
    server.close();
  }
}

runPlaytest().catch((err) => {
  console.error('[PLAYTEST v3.0] Fatal error:', err);
  process.exit(1);
});
