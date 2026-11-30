import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { chromium } from '/home/eyamim/.hermes/hermes-agent/node_modules/playwright/index.mjs';

const DIST_DIR = '/home/eyamim/Projects/black-room-v2/dist';
const OUT_DIR = '/home/eyamim/.gemini/antigravity-cli/brain/5e2f6019-71f9-4210-b4fc-9cdbb50eaacc';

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
  console.log(`[PLAYTEST v4.0] Serving dist at ${url}`);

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

    const desktopCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await desktopCtx.newPage();
    page.on('pageerror', (err) => errors.push(`DESKTOP PAGEERROR: ${err.message}`));
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(`DESKTOP CONSOLE_ERROR: ${msg.text()}`);
    });

    await page.goto(url, { waitUntil: 'networkidle' });
    await page.waitForTimeout(800);

    // 1. Verify Procedural Character Reroll switches to 3rd-Person preview!
    await page.click('#btn-reroll');
    await page.waitForTimeout(700);
    const camAfterReroll = await page.textContent('#btn-camera');
    console.log(`[PLAYTEST v4.0] Camera after CHAR REROLL: ${camAfterReroll}`);
    if (camAfterReroll !== 'CAM: 3RD') {
      errors.push(`Expected CAM: 3RD after reroll, got ${camAfterReroll}`);
    }
    await page.screenshot({ path: path.join(OUT_DIR, 'v40_01_lobby_3rd_person_char.png') });

    // 2. Verify Full 4-Mode Camera Cycle (3RD -> ACT -> TOP -> 1ST -> 3RD)
    await page.click('#btn-camera');
    const cAct = await page.textContent('#btn-camera');
    await page.click('#btn-camera');
    const cTop = await page.textContent('#btn-camera');
    await page.click('#btn-camera');
    const c1st = await page.textContent('#btn-camera');
    console.log(`[PLAYTEST v4.0] Camera cycle: ${camAfterReroll} -> ${cAct} -> ${cTop} -> ${c1st}`);
    if (cAct !== 'CAM: ACT' || cTop !== 'CAM: TOP' || c1st !== 'CAM: 1ST') {
      errors.push(`Camera cycle mismatch: ${cAct}, ${cTop}, ${c1st}`);
    }

    // 3. Verify Multiplayer Room Code Host UI
    await page.click('#btn-mp-toggle');
    await page.click('#btn-mp-host');
    const roomVal = await page.inputValue('#mp-code-input');
    console.log(`[PLAYTEST v4.0] Hosted P2P Room Code: ${roomVal}`);
    if (!roomVal.startsWith('BR-')) {
      errors.push(`Expected BR- room code, got ${roomVal}`);
    }
    await page.click('#btn-mp-leave');
    await page.click('#btn-mp-toggle');

    // 4. Start Match & Test Player Talking + 3rd Person Gameplay
    await page.click('#btn-deal');
    await page.waitForFunction(() => !document.getElementById('turn-dock')?.classList.contains('hidden'), {
      timeout: 15000,
    });
    await page.waitForTimeout(500);

    // Switch to 3rd person and speak a taunt!
    await page.click('#btn-camera');
    await page.click('.taunt-chip[data-taunt="IT\'S LIVE!"]');
    await page.waitForTimeout(700);
    await page.screenshot({ path: path.join(OUT_DIR, 'v40_02_gameplay_3rd_person_talk.png') });

    // Stand and observe bot turn with 3D speech bubble + Action Cam
    await page.click('#btn-camera');
    await page.click('#btn-stand');
    await page.waitForTimeout(1600);
    await page.screenshot({ path: path.join(OUT_DIR, 'v40_03_action_cam_bot_turn.png') });

    await desktopCtx.close();

    // 5. Mobile Portrait check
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
    await mPage.waitForTimeout(700);
    await mPage.click('#btn-deal');
    await mPage.waitForFunction(() => !document.getElementById('turn-dock')?.classList.contains('hidden'), {
      timeout: 15000,
    });
    await mPage.waitForTimeout(500);
    await mPage.screenshot({ path: path.join(OUT_DIR, 'v40_04_mobile_turn.png') });
    await mobileCtx.close();

    if (errors.length > 0) {
      console.error('[PLAYTEST v4.0] ERRORS:', errors);
      process.exitCode = 1;
    } else {
      console.log('[PLAYTEST v4.0] ZERO desktop or mobile errors!');
    }
  } finally {
    if (browser) await browser.close();
    server.close();
  }
}

runPlaytest().catch((err) => {
  console.error('[PLAYTEST v4.0] Fatal error:', err);
  process.exit(1);
});
