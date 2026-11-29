import * as THREE from 'three';
import { calculateHandScore } from '../core/GameEngine.ts';
import type { Card, PlayerState, Suit } from '../core/Types.ts';

const cardTextureCache = new Map<string, THREE.CanvasTexture>();

function suitGlyph(suit: Suit): string {
  switch (suit) {
    case 'S':
      return '♠';
    case 'H':
      return '♥';
    case 'D':
      return '♦';
    case 'C':
      return '♣';
    case 'J':
      return '🃏';
  }
}

export function createCardBackTexture(): THREE.CanvasTexture {
  const key = 'CARD_BACK';
  const existing = cardTextureCache.get(key);
  if (existing) return existing;

  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 360;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#0d0d12';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  ctx.strokeStyle = '#c89b3c';
  ctx.lineWidth = 8;
  ctx.strokeRect(12, 12, canvas.width - 24, canvas.height - 24);

  ctx.strokeStyle = '#991b1b';
  ctx.lineWidth = 3;
  ctx.strokeRect(24, 24, canvas.width - 48, canvas.height - 48);

  ctx.save();
  ctx.translate(canvas.width / 2, canvas.height / 2);
  ctx.strokeStyle = 'rgba(200, 155, 60, 0.75)';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(0, 0, 56, 0, Math.PI * 2);
  ctx.stroke();

  for (let i = 0; i < 6; i += 1) {
    const a = (i / 6) * Math.PI * 2;
    ctx.beginPath();
    ctx.arc(Math.cos(a) * 30, Math.sin(a) * 30, 11, 0, Math.PI * 2);
    ctx.fillStyle = i % 2 === 0 ? '#7f1d1d' : '#1f2937';
    ctx.fill();
    ctx.stroke();
  }

  ctx.fillStyle = '#c89b3c';
  ctx.font = 'bold 14px monospace';
  ctx.textAlign = 'center';
  ctx.fillText('BLACK ROOM', 0, -82);
  ctx.fillText('TURRET CIRCLE', 0, 94);
  ctx.restore();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  cardTextureCache.set(key, tex);
  return tex;
}

export function createCardFaceTexture(card: Card): THREE.CanvasTexture {
  const key = `${card.rank}_${card.suit}`;
  const existing = cardTextureCache.get(key);
  if (existing) return existing;

  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 360;
  const ctx = canvas.getContext('2d')!;

  if (card.rank === 'JOKER') {
    const grad = ctx.createLinearGradient(0, 0, 256, 360);
    grad.addColorStop(0, '#2e1065');
    grad.addColorStop(0.5, '#7e22ce');
    grad.addColorStop(1, '#1e1b4b');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    ctx.strokeStyle = '#facc15';
    ctx.lineWidth = 8;
    ctx.strokeRect(12, 12, canvas.width - 24, canvas.height - 24);

    ctx.fillStyle = '#fef08a';
    ctx.font = 'bold 28px monospace';
    ctx.textAlign = 'center';
    ctx.fillText('WILD JOKER', 128, 62);
    ctx.font = 'bold 96px serif';
    ctx.fillText('★', 128, 210);
    ctx.font = 'bold 28px monospace';
    ctx.fillText('INSTANT 21', 128, 315);

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    cardTextureCache.set(key, tex);
    return tex;
  }

  const isRed = card.suit === 'H' || card.suit === 'D';
  const ink = isRed ? '#b91c1c' : '#111827';
  const symbol = suitGlyph(card.suit);

  const grad = ctx.createLinearGradient(0, 0, 256, 360);
  grad.addColorStop(0, '#e8dfcd');
  grad.addColorStop(1, '#d4c8b0');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  ctx.strokeStyle = 'rgba(155, 118, 46, 0.65)';
  ctx.lineWidth = 5;
  ctx.strokeRect(10, 10, canvas.width - 20, canvas.height - 20);

  ctx.fillStyle = ink;
  ctx.font = 'bold 46px Georgia, serif';
  ctx.textAlign = 'left';
  ctx.fillText(card.rank, 22, 58);
  ctx.font = '38px serif';
  ctx.fillText(symbol, 24, 96);

  ctx.save();
  ctx.translate(canvas.width, canvas.height);
  ctx.rotate(Math.PI);
  ctx.font = 'bold 46px Georgia, serif';
  ctx.fillText(card.rank, 22, 58);
  ctx.font = '38px serif';
  ctx.fillText(symbol, 24, 96);
  ctx.restore();

  ctx.fillStyle = ink;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = 'bold 116px serif';
  ctx.fillText(symbol, canvas.width / 2, canvas.height / 2);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  cardTextureCache.set(key, tex);
  return tex;
}

export function createTableFeltTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 1024;
  const ctx = canvas.getContext('2d')!;

  const cx = canvas.width / 2;
  const cy = canvas.height / 2;
  const rad = ctx.createRadialGradient(cx, cy, 40, cx, cy, 512);
  rad.addColorStop(0, '#16382e');
  rad.addColorStop(0.58, '#0e241d');
  rad.addColorStop(1, '#07120e');
  ctx.fillStyle = rad;
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  for (let i = 0; i < 14000; i += 1) {
    const x = Math.random() * canvas.width;
    const y = Math.random() * canvas.height;
    ctx.fillStyle = Math.random() > 0.5 ? 'rgba(255,255,255,0.016)' : 'rgba(0,0,0,0.032)';
    ctx.fillRect(x, y, 2, 2);
  }

  ctx.strokeStyle = 'rgba(212, 175, 55, 0.45)';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.arc(cx, cy, 390, 0, Math.PI * 2);
  ctx.stroke();

  ctx.strokeStyle = 'rgba(212, 175, 55, 0.22)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(cx, cy, 368, 0, Math.PI * 2);
  ctx.stroke();

  ctx.strokeStyle = 'rgba(239, 68, 68, 0.62)';
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.arc(cx, cy, 140, 0, Math.PI * 2);
  ctx.stroke();

  ctx.setLineDash([12, 10]);
  ctx.strokeStyle = 'rgba(212, 175, 55, 0.48)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(cx, cy, 160, 0, Math.PI * 2);
  ctx.stroke();
  ctx.setLineDash([]);

  for (let i = 0; i < 6; i += 1) {
    const angle = (i / 6) * Math.PI * 2;
    ctx.strokeStyle = 'rgba(212, 175, 55, 0.18)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(angle) * 172, cy + Math.sin(angle) * 172);
    ctx.lineTo(cx + Math.cos(angle) * 385, cy + Math.sin(angle) * 385);
    ctx.stroke();
  }

  ctx.fillStyle = 'rgba(212, 175, 55, 0.58)';
  ctx.font = 'bold 26px "Courier New", monospace';
  ctx.textAlign = 'center';
  ctx.fillText('BLACK ROOM // AUTOMATED TURRET CIRCLE', cx, cy - 186);

  ctx.fillStyle = 'rgba(239, 68, 68, 0.62)';
  ctx.font = 'bold 20px "Courier New", monospace';
  ctx.fillText('WIN THE HAND · COMMAND THE GUN · LAST SURVIVOR WINS', cx, cy + 206);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

export interface LabelSpriteSurface {
  sprite: THREE.Sprite;
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  texture: THREE.CanvasTexture;
}

export function createFloatingLabelSprite(
  title: string,
  subtitle: string,
  accentColor: string,
  scaleX = 1.15,
  scaleY = 0.42,
): LabelSpriteSurface {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 180;
  const ctx = canvas.getContext('2d')!;
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;

  const mat = new THREE.SpriteMaterial({
    map: texture,
    transparent: true,
    depthTest: false,
    depthWrite: false,
  });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(scaleX, scaleY, 1);
  sprite.renderOrder = 20;

  const surface: LabelSpriteSurface = { sprite, canvas, ctx, texture };
  updateFloatingLabel(surface, title, subtitle, accentColor);
  return surface;
}

export function updateFloatingLabel(
  surface: LabelSpriteSurface,
  title: string,
  subtitle: string,
  accentColor: string,
): void {
  const { ctx, canvas, texture } = surface;
  const w = canvas.width;
  const h = canvas.height;
  ctx.clearRect(0, 0, w, h);

  // Dark glass pill background
  ctx.fillStyle = 'rgba(7, 10, 16, 0.86)';
  ctx.beginPath();
  ctx.roundRect(14, 14, w - 28, h - 28, 22);
  ctx.fill();

  ctx.strokeStyle = accentColor;
  ctx.lineWidth = 6;
  ctx.beginPath();
  ctx.roundRect(14, 14, w - 28, h - 28, 22);
  ctx.stroke();

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = accentColor;
  ctx.font = 'bold 46px "Courier New", monospace';
  ctx.fillText(title, w / 2, subtitle ? h * 0.4 : h * 0.52);

  if (subtitle) {
    ctx.fillStyle = '#e2e8f0';
    ctx.font = 'bold 26px "Courier New", monospace';
    ctx.fillText(subtitle, w / 2, h * 0.72);
  }

  texture.needsUpdate = true;
}

export interface BotMonitorSurface {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  texture: THREE.CanvasTexture;
}

export function createBotMonitorSurface(): BotMonitorSurface {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 320;
  const ctx = canvas.getContext('2d')!;
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return { canvas, ctx, texture };
}

export function renderBotMonitor(
  surface: BotMonitorSurface,
  player: PlayerState,
  isActiveTurn: boolean,
  isTurretController: boolean,
  isTargetable: boolean,
  isHovered: boolean,
  timeSec: number,
): void {
  const { ctx, canvas, texture } = surface;
  const w = canvas.width;
  const h = canvas.height;

  ctx.fillStyle = player.eliminated ? '#120608' : '#050b10';
  ctx.fillRect(0, 0, w, h);

  const borderColor = player.eliminated
    ? '#7f1d1d'
    : isHovered && isTargetable
      ? '#ff2e4c'
      : isTargetable
        ? '#f97316'
        : isTurretController
          ? '#d4af37'
          : isActiveTurn
            ? '#38bdf8'
            : '#1e3a4c';

  ctx.strokeStyle = borderColor;
  ctx.lineWidth = isActiveTurn || isHovered || isTurretController ? 12 : 6;
  ctx.strokeRect(6, 6, w - 12, h - 12);

  ctx.fillStyle = player.eliminated ? '#ef4444' : player.accentColor;
  ctx.font = 'bold 28px "Courier New", monospace';
  ctx.textAlign = 'left';
  ctx.fillText(player.name.slice(0, 20), 26, 48);

  const statusText = player.eliminated
    ? 'FLATLINED'
    : isTurretController
      ? 'GUN CONTROL'
      : player.busted
        ? 'BUSTED'
        : player.stood
          ? 'STOOD'
          : isActiveTurn
            ? 'ACTING...'
            : player.handcuffed
              ? 'CUFFED'
              : 'READY';
  ctx.fillStyle =
    player.eliminated || player.busted
      ? '#ef4444'
      : isTurretController
        ? '#facc15'
        : isActiveTurn
          ? '#38bdf8'
          : player.stood
            ? '#22c55e'
            : '#94a3b8';
  ctx.font = 'bold 20px "Courier New", monospace';
  ctx.textAlign = 'right';
  ctx.fillText(statusText, w - 26, 48);

  const score = calculateHandScore(player.cards);
  ctx.textAlign = 'left';
  ctx.fillStyle = '#e2e8f0';
  ctx.font = 'bold 54px "Courier New", monospace';
  ctx.fillText(player.eliminated ? 'XX' : `${score.total}`, 26, 130);

  ctx.fillStyle = '#94a3b8';
  ctx.font = '18px "Courier New", monospace';
  ctx.fillText(
    score.hasJoker ? 'WILD JOKER' : score.isBlackjack ? 'BLACKJACK' : score.isSoft ? 'SOFT HAND' : 'HAND PTS',
    26,
    156,
  );

  ctx.textAlign = 'right';
  ctx.fillStyle = '#94a3b8';
  ctx.font = '18px "Courier New", monospace';
  ctx.fillText(`HP ${player.hp}/${player.maxHp}`, w - 26, 98);

  for (let i = 0; i < player.maxHp; i += 1) {
    const filled = i < player.hp && !player.eliminated;
    const pipX = w - 26 - (player.maxHp - i) * 34 + 8;
    ctx.fillStyle = filled ? (player.panic ? '#ef4444' : '#22c55e') : '#1f2937';
    ctx.fillRect(pipX, 110, 26, 22);
    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 2;
    ctx.strokeRect(pipX, 110, 26, 22);
  }

  const flags: string[] = [];
  if (player.armor) flags.push('🛡 ARMOR');
  if (player.reverseMagnet) flags.push('🧲 UNO-REV');
  if (player.sawed) flags.push('🪚 2X');
  if (player.handcuffed) flags.push('⛓ CUFFED');
  if (flags.length > 0) {
    ctx.textAlign = 'left';
    ctx.fillStyle = '#f59e0b';
    ctx.font = 'bold 18px "Courier New", monospace';
    ctx.fillText(flags.join(' '), 26, 194);
  }

  // ECG Waveform
  ctx.strokeStyle = player.eliminated ? '#7f1d1d' : player.panic ? '#ef4444' : '#22c55e';
  ctx.lineWidth = 3;
  ctx.beginPath();
  const baseY = 264;
  const freq = player.panic ? 6.8 : 3.2;
  for (let x = 22; x < w - 22; x += 4) {
    let y = baseY;
    if (!player.eliminated) {
      const phase = (x * 0.045 + timeSec * freq) % (Math.PI * 2);
      if (phase > 1.2 && phase < 1.55) {
        y = baseY - 36 * Math.sin(((phase - 1.2) / 0.35) * Math.PI);
      } else if (phase >= 1.55 && phase < 1.8) {
        y = baseY + 18 * Math.sin(((phase - 1.55) / 0.25) * Math.PI);
      }
    }
    if (x === 22) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.stroke();

  if (isTargetable) {
    ctx.fillStyle = isHovered ? 'rgba(239, 68, 68, 0.94)' : 'rgba(249, 115, 22, 0.88)';
    ctx.fillRect(24, 206, w - 48, 32);
    ctx.fillStyle = '#09090b';
    ctx.font = 'bold 20px "Courier New", monospace';
    ctx.textAlign = 'center';
    ctx.fillText(isHovered ? '[ TAP TO LOCK & FIRE ]' : 'TAP TO TARGET', w / 2, 228);
  }

  texture.needsUpdate = true;
}
