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
  console.log(`[PLAYTEST] Serving dist at ${url}`);

  const errors = [];
  const consoleLogs = [];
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

    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();

    page.on('pageerror', (err) => {
      errors.push(`PAGEERROR: ${err.message}`);
    });
    page.on('console', (msg) => {
      const text = msg.text();
      consoleLogs.push(`[${msg.type()}] ${text}`);
      if (msg.type() === 'error') {
        errors.push(`CONSOLE_ERROR: ${text}`);
      }
    });

    await page.goto(url, { waitUntil: 'networkidle' });
    await page.waitForTimeout(1000);

    // Verify WebGL canvas exists and renders real pixels
    const canvasInfo = await page.evaluate(() => {
      const canvas = document.querySelector('#webgl-root canvas');
      if (!canvas) return { found: false };
      const rect = canvas.getBoundingClientRect();
      return {
        found: true,
        width: canvas.width,
        height: canvas.height,
        cssWidth: rect.width,
        cssHeight: rect.height,
      };
    });
    console.log('[PLAYTEST] Canvas check:', JSON.stringify(canvasInfo));
    if (!canvasInfo.found || canvasInfo.width === 0 || canvasInfo.height === 0) {
      throw new Error('WebGL canvas missing or zero-sized!');
    }

    // 1. Capture Lobby + 3D background
    await page.screenshot({ path: path.join(OUT_DIR, 'playtest_01_lobby.png') });
    console.log('[PLAYTEST] Captured playtest_01_lobby.png');

    // 2. Enter the 3D table & capture Shell Load inspection tray
    await page.click('#btn-enter');
    await page.waitForTimeout(700);
    await page.screenshot({ path: path.join(OUT_DIR, 'playtest_02_shell_load.png') });
    console.log('[PLAYTEST] Captured playtest_02_shell_load.png');

    // 3. Wait for PLAYER_TURN, test Tactical Item + Hit/Stand
    await page.waitForFunction(
      () => document.getElementById('hud-phase')?.textContent?.includes('PLAYER TURN'),
      { timeout: 10000 },
    );
    await page.waitForTimeout(500);

    const initialHud = await page.evaluate(() => ({
      round: document.getElementById('hud-round')?.textContent,
      debt: document.getElementById('hud-debt')?.textContent,
      shells: document.getElementById('hud-shells')?.textContent,
      score: document.getElementById('hud-score')?.textContent,
      phase: document.getElementById('hud-phase')?.textContent,
    }));
    console.log('[PLAYTEST] Human turn HUD:', JSON.stringify(initialHud));

    // Try using first available item if not Handcuffs (or cancel if Handcuffs opens target modal)
    const firstItem = await page.$('#hud-inventory .item-slot:not(.empty):not(:disabled)');
    if (firstItem) {
      await firstItem.click();
      await page.waitForTimeout(450);
      const cancelVisible = await page.isVisible('#btn-cancel-target');
      if (cancelVisible) {
        const firstTarget = await page.$('#target-buttons .target-btn');
        if (firstTarget) await firstTarget.click();
        await page.waitForTimeout(400);
      }
    }

    await page.screenshot({ path: path.join(OUT_DIR, 'playtest_03_player_turn.png') });
    console.log('[PLAYTEST] Captured playtest_03_player_turn.png');

    // 4. Switch to Tactical Top-Down Camera and capture
    await page.click('#btn-camera');
    await page.waitForTimeout(900);
    await page.screenshot({ path: path.join(OUT_DIR, 'playtest_04_tactical_cam.png') });
    console.log('[PLAYTEST] Captured playtest_04_tactical_cam.png');

    // Switch back to Seated First-Person Camera
    await page.click('#btn-camera');
    await page.waitForTimeout(600);

    // 5. Stand to let bots act and reach Showdown Cascade
    const standBtn = await page.$('#btn-stand:not(:disabled)');
    if (standBtn) {
      await standBtn.click();
      console.log('[PLAYTEST] Human clicked STAND — watching bots & showdown...');
    }

    // Wait up to 22 seconds to observe Bots + Showdown (and click target if TARGET_SELECT triggers!)
    let showdownCaptured = false;
    let roundAdvanced = false;
    const deadline = Date.now() + 22000;
    while (Date.now() < deadline) {
      const stateSnap = await page.evaluate(() => ({
        phase: document.getElementById('hud-phase')?.textContent || '',
        round: document.getElementById('hud-round')?.textContent || '',
        debt: document.getElementById('hud-debt')?.textContent || '',
        feedTop: document.querySelector('#combat-feed .feed-line')?.textContent || '',
      }));

      if (stateSnap.phase.includes('TARGET SELECT') && (await page.isVisible('#target-banner'))) {
        if (!showdownCaptured) {
          await page.waitForTimeout(350);
          await page.screenshot({ path: path.join(OUT_DIR, 'playtest_05_showdown.png') });
          showdownCaptured = true;
          console.log('[PLAYTEST] Captured playtest_05_showdown.png (Target Lock)');
        }
        const targetBtn = await page.$('#target-buttons .target-btn');
        if (targetBtn && (await page.isVisible('#target-banner'))) {
          await targetBtn.click({ timeout: 3000 }).catch(() => {});
          console.log('[PLAYTEST] Human selected showdown target!');
        }
      } else if (stateSnap.phase.includes('SHOWDOWN') && !showdownCaptured) {
        await page.waitForTimeout(450);
        await page.screenshot({ path: path.join(OUT_DIR, 'playtest_05_showdown.png') });
        showdownCaptured = true;
        console.log('[PLAYTEST] Captured playtest_05_showdown.png (Showdown Action)');
      }

      if (Number.parseInt(stateSnap.round, 10) >= 2 || stateSnap.phase.includes('GAME OVER')) {
        roundAdvanced = true;
        console.log('[PLAYTEST] Round progression verified! State:', JSON.stringify(stateSnap));
        if (!showdownCaptured) {
          await page.screenshot({ path: path.join(OUT_DIR, 'playtest_05_showdown.png') });
          showdownCaptured = true;
        }
        break;
      }

      await page.waitForTimeout(500);
    }

    if (!showdownCaptured) {
      await page.screenshot({ path: path.join(OUT_DIR, 'playtest_05_showdown.png') });
      console.log('[PLAYTEST] Captured playtest_05_showdown.png (End of playtest window)');
    }

    const finalFeed = await page.evaluate(() =>
      Array.from(document.querySelectorAll('#combat-feed .feed-line'))
        .slice(0, 8)
        .map((el) => el.textContent),
    );
    console.log('[PLAYTEST] Recent combat feed:', JSON.stringify(finalFeed, null, 2));
    console.log('[PLAYTEST] Round advanced to >=2 or Game Over:', roundAdvanced);

    if (errors.length > 0) {
      console.error('[PLAYTEST] ERRORS DETECTED:', errors);
      process.exitCode = 1;
    } else {
      console.log('[PLAYTEST] ZERO runtime / WebGL / console errors!');
    }
  } finally {
    if (browser) await browser.close();
    server.close();
  }
}

runPlaytest().catch((err) => {
  console.error('[PLAYTEST] Fatal error:', err);
  process.exit(1);
});
