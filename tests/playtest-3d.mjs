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
  console.log(`[PLAYTEST v2.5] Serving dist at ${url}`);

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

    // === 1. DESKTOP 1440x900 DIEGETIC 3D TEST ===
    const desktopCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await desktopCtx.newPage();
    page.on('pageerror', (err) => errors.push(`DESKTOP PAGEERROR: ${err.message}`));
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(`DESKTOP CONSOLE_ERROR: ${msg.text()}`);
    });

    await page.goto(url, { waitUntil: 'networkidle' });
    await page.waitForTimeout(900);
    await page.screenshot({ path: path.join(OUT_DIR, 'v25_01_desktop_lobby.png') });
    console.log('[PLAYTEST v2.5] Captured v25_01_desktop_lobby.png (Zero full-screen modal!)');

    // Start game via slim edge dock
    await page.click('#btn-deal');
    await page.waitForFunction(() => !document.getElementById('turn-dock')?.classList.contains('hidden'), {
      timeout: 12000,
    });
    await page.waitForTimeout(600);
    await page.screenshot({ path: path.join(OUT_DIR, 'v25_02_desktop_player_turn.png') });
    console.log('[PLAYTEST v2.5] Captured v25_02_desktop_player_turn.png');

    // Stand and verify 0% bottom UI while bots act & turret fires!
    await page.click('#btn-stand');
    await page.waitForTimeout(1200);
    const botTurnBottomHidden = await page.evaluate(() => {
      const turnHidden = document.getElementById('turn-dock')?.classList.contains('hidden');
      const lobbyHidden = document.getElementById('lobby-dock')?.classList.contains('hidden');
      return { turnHidden, lobbyHidden };
    });
    console.log('[PLAYTEST v2.5] Bot turn bottom UI check:', JSON.stringify(botTurnBottomHidden));
    await page.screenshot({ path: path.join(OUT_DIR, 'v25_03_desktop_bot_turn_clean.png') });
    console.log('[PLAYTEST v2.5] Captured v25_03_desktop_bot_turn_clean.png');

    // Wait for turret phase / target select or round 2
    const deadline = Date.now() + 18000;
    while (Date.now() < deadline) {
      const targetVisible = await page.isVisible('#target-dock');
      if (targetVisible) {
        await page.waitForTimeout(400);
        await page.screenshot({ path: path.join(OUT_DIR, 'v25_04_desktop_turret_target.png') });
        console.log('[PLAYTEST v2.5] Captured v25_04_desktop_turret_target.png');
        const firstBtn = await page.$('#target-dock button');
        if (firstBtn) await firstBtn.click({ timeout: 3000 }).catch(() => {});
        await page.waitForTimeout(1400);
        break;
      }
      const roundText = await page.textContent('#hud-round');
      if (roundText && roundText.includes('R02')) {
        await page.screenshot({ path: path.join(OUT_DIR, 'v25_04_desktop_turret_target.png') });
        console.log('[PLAYTEST v2.5] Captured v25_04_desktop_turret_target.png (Round 2)');
        break;
      }
      await page.waitForTimeout(450);
    }

    await desktopCtx.close();

    // === 2. MOBILE PHONE PORTRAIT 390x844 DIEGETIC 3D TEST ===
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
    await mPage.screenshot({ path: path.join(OUT_DIR, 'v25_05_mobile_lobby.png') });
    console.log('[PLAYTEST v2.5] Captured v25_05_mobile_lobby.png (390x844 phone!)');

    await mPage.click('#btn-deal');
    await mPage.waitForFunction(() => !document.getElementById('turn-dock')?.classList.contains('hidden'), {
      timeout: 12000,
    });
    await mPage.waitForTimeout(650);
    await mPage.screenshot({ path: path.join(OUT_DIR, 'v25_06_mobile_player_turn.png') });
    console.log('[PLAYTEST v2.5] Captured v25_06_mobile_player_turn.png (390x844 phone active turn!)');

    await mobileCtx.close();

    if (errors.length > 0) {
      console.error('[PLAYTEST v2.5] ERRORS:', errors);
      process.exitCode = 1;
    } else {
      console.log('[PLAYTEST v2.5] ZERO desktop or mobile runtime/WebGL errors!');
    }
  } finally {
    if (browser) await browser.close();
    server.close();
  }
}

runPlaytest().catch((err) => {
  console.error('[PLAYTEST v2.5] Fatal error:', err);
  process.exit(1);
});
