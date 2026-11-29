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

  // Obsidian Noir card back
  ctx.fillStyle = '#0d0d12';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  // Outer crimson/gold frame
  ctx.strokeStyle = '#c89b3c';
  ctx.lineWidth = 8;
  ctx.strokeRect(12, 12, canvas.width - 24, canvas.height - 24);

  ctx.strokeStyle = '#991b1b';
  ctx.lineWidth = 3;
  ctx.strokeRect(24, 24, canvas.width - 48, canvas.height - 48);

  // Geometric revolver cylinder motif in center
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
  ctx.fillText('SYNDICATE', 0, 94);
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

  const isRed = card.suit === 'H' || card.suit === 'D';
  const ink = isRed ? '#b91c1c' : '#111827';
  const symbol = suitGlyph(card.suit);

  // Aged ivory luxury parchment card stock
  const grad = ctx.createLinearGradient(0, 0, 256, 360);
  grad.addColorStop(0, '#f5efe2');
  grad.addColorStop(1, '#dfd5c0');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  // Subtle gold inner border
  ctx.strokeStyle = 'rgba(180, 140, 60, 0.55)';
  ctx.lineWidth = 4;
  ctx.strokeRect(10, 10, canvas.width - 20, canvas.height - 20);

  // Top-left index
  ctx.fillStyle = ink;
  ctx.font = 'bold 42px Georgia, serif';
  ctx.textAlign = 'left';
  ctx.fillText(card.rank, 22, 56);
  ctx.font = '36px serif';
  ctx.fillText(symbol, 24, 92);

  // Bottom-right rotated index
  ctx.save();
  ctx.translate(canvas.width, canvas.height);
  ctx.rotate(Math.PI);
  ctx.font = 'bold 42px Georgia, serif';
  ctx.fillText(card.rank, 22, 56);
  ctx.font = '36px serif';
  ctx.fillText(symbol, 24, 92);
  ctx.restore();

  // Center emblem
  ctx.fillStyle = ink;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = 'bold 108px serif';
  ctx.fillText(symbol, canvas.width / 2, canvas.height / 2);

  // Watermark rank subtle
  ctx.fillStyle = isRed ? 'rgba(185, 28, 28, 0.12)' : 'rgba(17, 24, 39, 0.1)';
  ctx.font = 'bold 148px Georgia, serif';
  ctx.fillText(card.rank, canvas.width / 2, canvas.height / 2 + 4);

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

  // Rich underground dark emerald-charcoal casino felt
  const cx = canvas.width / 2;
  const cy = canvas.height / 2;
  const rad = ctx.createRadialGradient(cx, cy, 40, cx, cy, 512);
  rad.addColorStop(0, '#14332a');
  rad.addColorStop(0.55, '#0d221c');
  rad.addColorStop(1, '#06100d');
  ctx.fillStyle = rad;
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  // Subtle woven noise grain
  for (let i = 0; i < 16000; i += 1) {
    const x = Math.random() * canvas.width;
    const y = Math.random() * canvas.height;
    ctx.fillStyle = Math.random() > 0.5 ? 'rgba(255,255,255,0.018)' : 'rgba(0,0,0,0.035)';
    ctx.fillRect(x, y, 2, 2);
  }

  // Gold & crimson concentric circle markings
  ctx.strokeStyle = 'rgba(212, 175, 55, 0.42)';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.arc(cx, cy, 385, 0, Math.PI * 2);
  ctx.stroke();

  ctx.strokeStyle = 'rgba(212, 175, 55, 0.22)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(cx, cy, 365, 0, Math.PI * 2);
  ctx.stroke();

  // Center revolver kill-zone ring
  ctx.strokeStyle = 'rgba(220, 38, 38, 0.55)';
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.arc(cx, cy, 138, 0, Math.PI * 2);
  ctx.stroke();

  ctx.setLineDash([12, 10]);
  ctx.strokeStyle = 'rgba(212, 175, 55, 0.45)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(cx, cy, 158, 0, Math.PI * 2);
  ctx.stroke();
  ctx.setLineDash([]);

  // Radial divider ticks
  for (let i = 0; i < 6; i += 1) {
    const angle = (i / 6) * Math.PI * 2;
    ctx.strokeStyle = 'rgba(212, 175, 55, 0.18)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(angle) * 170, cy + Math.sin(angle) * 170);
    ctx.lineTo(cx + Math.cos(angle) * 380, cy + Math.sin(angle) * 380);
    ctx.stroke();
  }

  // Typography around center ring
  ctx.fillStyle = 'rgba(212, 175, 55, 0.55)';
  ctx.font = 'bold 26px "Courier New", monospace';
  ctx.textAlign = 'center';
  ctx.fillText('BLACK ROOM // DEBT COLLECTION', cx, cy - 185);

  ctx.fillStyle = 'rgba(220, 38, 38, 0.55)';
  ctx.font = 'bold 20px "Courier New", monospace';
  ctx.fillText('BLACKJACK TO 21 · SURVIVE THE CHAMBER', cx, cy + 205);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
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
  isTargetable: boolean,
  isHovered: boolean,
  timeSec: number,
): void {
  const { ctx, canvas, texture } = surface;
  const w = canvas.width;
  const h = canvas.height;

  // Background CRT phosphor dark tint
  ctx.fillStyle = player.eliminated ? '#120608' : '#050b10';
  ctx.fillRect(0, 0, w, h);

  // Border glow
  const borderColor = player.eliminated
    ? '#7f1d1d'
    : isHovered && isTargetable
      ? '#ff2e4c'
      : isTargetable
        ? '#f97316'
        : isActiveTurn
          ? '#38bdf8'
          : '#1e3a4c';

  ctx.strokeStyle = borderColor;
  ctx.lineWidth = isActiveTurn || isHovered ? 12 : 6;
  ctx.strokeRect(6, 6, w - 12, h - 12);

  // Header Alias
  ctx.fillStyle = player.eliminated ? '#ef4444' : player.accentColor;
  ctx.font = 'bold 28px "Courier New", monospace';
  ctx.textAlign = 'left';
  ctx.fillText(player.name.slice(0, 22), 26, 48);

  // Status badge
  const statusText = player.eliminated
    ? 'FLATLINED'
    : player.busted
      ? 'BUSTED'
      : player.stood
        ? 'STOOD'
        : isActiveTurn
          ? 'ACTING...'
          : player.handcuffed
            ? 'CUFFED'
            : 'WAITING';
  ctx.fillStyle =
    player.eliminated || player.busted
      ? '#ef4444'
      : isActiveTurn
        ? '#38bdf8'
        : player.stood
          ? '#22c55e'
          : '#94a3b8';
  ctx.font = 'bold 20px "Courier New", monospace';
  ctx.textAlign = 'right';
  ctx.fillText(statusText, w - 26, 48);

  // Score & HP readout
  const score = calculateHandScore(player.cards);
  ctx.textAlign = 'left';
  ctx.fillStyle = '#e2e8f0';
  ctx.font = 'bold 54px "Courier New", monospace';
  ctx.fillText(player.eliminated ? 'XX' : `${score.total}`, 26, 130);

  ctx.fillStyle = '#94a3b8';
  ctx.font = '18px "Courier New", monospace';
  ctx.fillText(score.isBlackjack ? 'BLACKJACK' : score.isSoft ? 'SOFT HAND' : 'HAND PTS', 26, 156);

  // HP pips on right
  ctx.textAlign = 'right';
  ctx.fillStyle = '#94a3b8';
  ctx.font = '18px "Courier New", monospace';
  ctx.fillText(`VITALS ${player.hp}/${player.maxHp}`, w - 26, 98);

  for (let i = 0; i < player.maxHp; i += 1) {
    const filled = i < player.hp && !player.eliminated;
    const pipX = w - 26 - (player.maxHp - i) * 34 + 8;
    ctx.fillStyle = filled ? (player.panic ? '#ef4444' : '#22c55e') : '#1f2937';
    ctx.fillRect(pipX, 110, 26, 22);
    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 2;
    ctx.strokeRect(pipX, 110, 26, 22);
  }

  // Flags row
  const flags: string[] = [];
  if (player.armor) flags.push('🛡 KEVLAR');
  if (player.sawed) flags.push('🪚 2X SAW');
  if (player.handcuffed) flags.push('⛓ CUFFED');
  if (player.panic && !player.eliminated) flags.push('⚠ PANIC');
  if (flags.length > 0) {
    ctx.textAlign = 'left';
    ctx.fillStyle = '#f59e0b';
    ctx.font = 'bold 18px "Courier New", monospace';
    ctx.fillText(flags.join('  '), 26, 194);
  }

  // Live ECG Heartbeat Waveform at bottom
  ctx.strokeStyle = player.eliminated ? '#7f1d1d' : player.panic ? '#ef4444' : '#22c55e';
  ctx.lineWidth = 3;
  ctx.beginPath();
  const baseY = 262;
  const freq = player.panic ? 6.5 : 3.2;
  for (let x = 22; x < w - 22; x += 4) {
    let y = baseY;
    if (!player.eliminated) {
      const phase = ((x * 0.045 + timeSec * freq) % (Math.PI * 2));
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
    ctx.fillStyle = isHovered ? 'rgba(239, 68, 68, 0.92)' : 'rgba(249, 115, 22, 0.85)';
    ctx.fillRect(26, 208, w - 52, 30);
    ctx.fillStyle = '#09090b';
    ctx.font = 'bold 20px "Courier New", monospace';
    ctx.textAlign = 'center';
    ctx.fillText(isHovered ? '[ CLICK TO LOCK & FIRE ]' : 'TARGET AVAILABLE', w / 2, 229);
  }

  // CRT scanlines
  ctx.fillStyle = 'rgba(0,0,0,0.22)';
  for (let y = 0; y < h; y += 6) {
    ctx.fillRect(0, y, w, 2);
  }

  texture.needsUpdate = true;
}
