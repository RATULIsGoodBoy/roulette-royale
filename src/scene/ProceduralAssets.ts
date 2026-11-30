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
      return '★';
  }
}

export function createConcreteWallTexture(): { map: THREE.CanvasTexture; bumpMap: THREE.CanvasTexture } {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#25282c';
  ctx.fillRect(0, 0, 512, 512);

  // Concrete slab seams & form bolt holes
  ctx.strokeStyle = 'rgba(0,0,0,0.55)';
  ctx.lineWidth = 4;
  for (let y = 0; y < 512; y += 128) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(512, y);
    ctx.stroke();
  }
  for (let x = 0; x < 512; x += 256) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, 512);
    ctx.stroke();
  }

  // Mottled concrete grime, moisture drips & surface pitting
  for (let i = 0; i < 9000; i += 1) {
    const x = Math.random() * 512;
    const y = Math.random() * 512;
    const v = 22 + Math.floor(Math.random() * 34);
    ctx.fillStyle = `rgba(${v},${v + 2},${v + 4},0.28)`;
    ctx.fillRect(x, y, 2 + Math.random() * 4, 2 + Math.random() * 4);
  }

  // Vertical damp water streaks
  for (let i = 0; i < 36; i += 1) {
    const x = Math.random() * 512;
    const g = ctx.createLinearGradient(x, 0, x, 260 + Math.random() * 252);
    g.addColorStop(0, 'rgba(8, 10, 12, 0.45)');
    g.addColorStop(1, 'rgba(8, 10, 12, 0)');
    ctx.fillStyle = g;
    ctx.fillRect(x, 0, 6 + Math.random() * 14, 512);
  }

  // Formwork tie holes
  ctx.fillStyle = '#0d0e11';
  for (let y = 64; y < 512; y += 128) {
    for (let x = 64; x < 512; x += 128) {
      ctx.beginPath();
      ctx.arc(x, y, 5, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  const map = new THREE.CanvasTexture(canvas);
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(4, 2);
  map.colorSpace = THREE.SRGBColorSpace;

  const bumpMap = new THREE.CanvasTexture(canvas);
  bumpMap.wrapS = THREE.RepeatWrapping;
  bumpMap.wrapT = THREE.RepeatWrapping;
  bumpMap.repeat.set(4, 2);
  return { map, bumpMap };
}

export function createBrushedSteelTexture(): { map: THREE.CanvasTexture; bumpMap: THREE.CanvasTexture } {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#363b42';
  ctx.fillRect(0, 0, 256, 256);

  // Fine machined brushed steel striations & edge wear
  for (let i = 0; i < 1600; i += 1) {
    const y = Math.random() * 256;
    const x = Math.random() * 256;
    const len = 18 + Math.random() * 90;
    const bright = Math.random() > 0.5 ? 92 : 24;
    ctx.fillStyle = `rgba(${bright},${bright + 4},${bright + 10},0.16)`;
    ctx.fillRect(x, y, len, 1);
  }

  // Subtle oil & carbon fouling blotches
  for (let i = 0; i < 60; i += 1) {
    const x = Math.random() * 256;
    const y = Math.random() * 256;
    const r = 6 + Math.random() * 18;
    const g = ctx.createRadialGradient(x, y, 1, x, y, r);
    g.addColorStop(0, 'rgba(12, 13, 16, 0.35)');
    g.addColorStop(1, 'rgba(12, 13, 16, 0)');
    ctx.fillStyle = g;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
  }

  const map = new THREE.CanvasTexture(canvas);
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.colorSpace = THREE.SRGBColorSpace;

  const bumpMap = new THREE.CanvasTexture(canvas);
  bumpMap.wrapS = THREE.RepeatWrapping;
  bumpMap.wrapT = THREE.RepeatWrapping;
  return { map, bumpMap };
}

export function createWoodGrainTexture(): { map: THREE.CanvasTexture; bumpMap: THREE.CanvasTexture } {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#2d1a12';
  ctx.fillRect(0, 0, 512, 512);

  for (let y = 0; y < 512; y += 2) {
    const wave = Math.sin(y * 0.06) * 8;
    const tone = Math.floor(24 + Math.sin(y * 0.14 + wave * 0.1) * 14);
    ctx.fillStyle = `rgba(${tone + 26}, ${tone + 8}, ${tone}, 0.45)`;
    ctx.fillRect(0, y, 512, 2);
  }

  // Scratches & table wear
  for (let i = 0; i < 250; i += 1) {
    ctx.strokeStyle = 'rgba(0,0,0,0.28)';
    ctx.lineWidth = 1;
    const x = Math.random() * 512;
    const y = Math.random() * 512;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + (Math.random() - 0.5) * 40, y + (Math.random() - 0.5) * 12);
    ctx.stroke();
  }

  const map = new THREE.CanvasTexture(canvas);
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.colorSpace = THREE.SRGBColorSpace;

  const bumpMap = new THREE.CanvasTexture(canvas);
  bumpMap.wrapS = THREE.RepeatWrapping;
  bumpMap.wrapT = THREE.RepeatWrapping;
  return { map, bumpMap };
}

export function createFloorGrateTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#111317';
  ctx.fillRect(0, 0, 256, 256);

  ctx.strokeStyle = '#1f242c';
  ctx.lineWidth = 4;
  for (let i = 0; i <= 256; i += 32) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i, 256);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, i);
    ctx.lineTo(256, i);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(10, 10);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function createCardBackTexture(): THREE.CanvasTexture {
  const key = 'CARD_BACK';
  const existing = cardTextureCache.get(key);
  if (existing) return existing;

  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 360;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#121012';
  ctx.fillRect(0, 0, 256, 360);

  ctx.strokeStyle = '#9a7b38';
  ctx.lineWidth = 8;
  ctx.strokeRect(12, 12, 232, 336);

  ctx.strokeStyle = '#7f1d1d';
  ctx.lineWidth = 3;
  ctx.strokeRect(24, 24, 208, 312);

  ctx.save();
  ctx.translate(128, 180);
  ctx.strokeStyle = 'rgba(180, 140, 62, 0.72)';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(0, 0, 52, 0, Math.PI * 2);
  ctx.stroke();

  for (let i = 0; i < 6; i += 1) {
    const a = (i / 6) * Math.PI * 2;
    ctx.beginPath();
    ctx.arc(Math.cos(a) * 28, Math.sin(a) * 28, 10, 0, Math.PI * 2);
    ctx.fillStyle = i % 2 === 0 ? '#691313' : '#1b2028';
    ctx.fill();
    ctx.stroke();
  }

  ctx.fillStyle = '#b48d3e';
  ctx.font = 'bold 14px monospace';
  ctx.textAlign = 'center';
  ctx.fillText('BLACK ROOM', 0, -80);
  ctx.fillText('SECTOR 09', 0, 92);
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
    grad.addColorStop(0, '#1f0b3a');
    grad.addColorStop(0.5, '#4c1d95');
    grad.addColorStop(1, '#13091f');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 256, 360);

    ctx.strokeStyle = '#ca8a04';
    ctx.lineWidth = 8;
    ctx.strokeRect(12, 12, 232, 336);

    ctx.fillStyle = '#fde047';
    ctx.font = 'bold 28px monospace';
    ctx.textAlign = 'center';
    ctx.fillText('WILD JOKER', 128, 62);
    ctx.font = 'bold 96px serif';
    ctx.fillText('★', 128, 205);
    ctx.font = 'bold 26px monospace';
    ctx.fillText('INSTANT 21', 128, 315);

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    cardTextureCache.set(key, tex);
    return tex;
  }

  const isRed = card.suit === 'H' || card.suit === 'D';
  const ink = isRed ? '#991b1b' : '#111317';
  const symbol = suitGlyph(card.suit);

  // Aged, slightly nicotine-tinted worn cardstock (never blows out under spotlight)
  const grad = ctx.createLinearGradient(0, 0, 256, 360);
  grad.addColorStop(0, '#d8ceb8');
  grad.addColorStop(1, '#bfb297');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 256, 360);

  // Subtle grime edge vignette on card
  ctx.strokeStyle = 'rgba(70, 52, 28, 0.45)';
  ctx.lineWidth = 6;
  ctx.strokeRect(8, 8, 240, 344);

  ctx.fillStyle = ink;
  ctx.font = 'bold 48px Georgia, serif';
  ctx.textAlign = 'left';
  ctx.fillText(card.rank, 22, 58);
  ctx.font = '40px serif';
  ctx.fillText(symbol, 24, 98);

  ctx.save();
  ctx.translate(256, 360);
  ctx.rotate(Math.PI);
  ctx.font = 'bold 48px Georgia, serif';
  ctx.fillText(card.rank, 22, 58);
  ctx.font = '40px serif';
  ctx.fillText(symbol, 24, 98);
  ctx.restore();

  ctx.fillStyle = ink;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = 'bold 118px serif';
  ctx.fillText(symbol, 128, 180);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  cardTextureCache.set(key, tex);
  return tex;
}

export function createTableFeltTexture(): { map: THREE.CanvasTexture; bumpMap: THREE.CanvasTexture } {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 1024;
  const ctx = canvas.getContext('2d')!;

  const cx = 512;
  const cy = 512;
  const rad = ctx.createRadialGradient(cx, cy, 35, cx, cy, 512);
  rad.addColorStop(0, '#182b24');
  rad.addColorStop(0.55, '#101d18');
  rad.addColorStop(1, '#080e0c');
  ctx.fillStyle = rad;
  ctx.fillRect(0, 0, 1024, 1024);

  // Coarse wool felt fiber grain
  for (let i = 0; i < 24000; i += 1) {
    const x = Math.random() * 1024;
    const y = Math.random() * 1024;
    ctx.fillStyle = Math.random() > 0.5 ? 'rgba(255,255,255,0.022)' : 'rgba(0,0,0,0.05)';
    ctx.fillRect(x, y, 2, 2);
  }

  // Dark weathered oil & old crimson stain blotches near center
  for (let i = 0; i < 18; i += 1) {
    const a = Math.random() * Math.PI * 2;
    const dist = 120 + Math.random() * 260;
    const x = cx + Math.cos(a) * dist;
    const y = cy + Math.sin(a) * dist;
    const r = 24 + Math.random() * 64;
    const g = ctx.createRadialGradient(x, y, 2, x, y, r);
    g.addColorStop(0, i % 3 === 0 ? 'rgba(65, 10, 12, 0.24)' : 'rgba(5, 8, 7, 0.28)');
    g.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = g;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
  }

  // Subtle worn stenciled brass markings (not neon!)
  ctx.strokeStyle = 'rgba(176, 146, 78, 0.32)';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(cx, cy, 405, 0, Math.PI * 2);
  ctx.stroke();

  ctx.strokeStyle = 'rgba(145, 32, 32, 0.45)';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.arc(cx, cy, 148, 0, Math.PI * 2);
  ctx.stroke();

  ctx.setLineDash([10, 12]);
  ctx.strokeStyle = 'rgba(176, 146, 78, 0.28)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(cx, cy, 170, 0, Math.PI * 2);
  ctx.stroke();
  ctx.setLineDash([]);

  for (let i = 0; i < 6; i += 1) {
    const angle = (i / 6) * Math.PI * 2;
    ctx.strokeStyle = 'rgba(176, 146, 78, 0.14)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(angle) * 180, cy + Math.sin(angle) * 180);
    ctx.lineTo(cx + Math.cos(angle) * 398, cy + Math.sin(angle) * 398);
    ctx.stroke();
  }

  ctx.fillStyle = 'rgba(182, 152, 86, 0.36)';
  ctx.font = 'bold 22px "Courier New", monospace';
  ctx.textAlign = 'center';
  ctx.fillText('BLACK ROOM // SECTOR 09', cx, cy - 196);
  ctx.fillText('LAST SURVIVOR TAKES ALL', cx, cy + 214);

  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 8;

  const bumpMap = new THREE.CanvasTexture(canvas);
  return { map, bumpMap };
}

export interface RailPlaqueSurface {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  texture: THREE.CanvasTexture;
}

export function createRailPlaqueSurface(): RailPlaqueSurface {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 176;
  const ctx = canvas.getContext('2d')!;
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return { canvas, ctx, texture };
}

export function renderRailPlaque(
  surface: RailPlaqueSurface,
  player: PlayerState,
  isActiveTurn: boolean,
  isTurretController: boolean,
  isTargetable: boolean,
  isHovered: boolean,
  hideHoleCard = false,
): void {
  const { ctx, canvas, texture } = surface;
  const w = canvas.width;
  const h = canvas.height;

  // Gritty brushed dark iron recessed readout panel
  ctx.fillStyle = player.eliminated ? '#140808' : '#0b0d11';
  ctx.fillRect(0, 0, w, h);

  const border = player.eliminated
    ? '#5c1414'
    : isHovered && isTargetable
      ? '#ef4444'
      : isTargetable
        ? '#d97706'
        : isTurretController
          ? '#d4af37'
          : isActiveTurn
            ? '#38bdf8'
            : '#2d333d';

  ctx.strokeStyle = border;
  ctx.lineWidth = isActiveTurn || isTargetable || isTurretController ? 10 : 5;
  ctx.strokeRect(5, 5, w - 10, h - 10);

  // Corner steel rivets
  ctx.fillStyle = '#475569';
  for (const [rx, ry] of [
    [18, 18],
    [w - 18, 18],
    [18, h - 18],
    [w - 18, h - 18],
  ]) {
    ctx.beginPath();
    ctx.arc(rx, ry, 5, 0, Math.PI * 2);
    ctx.fill();
  }

  // Name
  ctx.fillStyle = player.eliminated ? '#991b1b' : '#d6d3cd';
  ctx.font = 'bold 26px "Courier New", monospace';
  ctx.textAlign = 'left';
  ctx.fillText(player.name.slice(0, 18), 32, 46);

  // Status right
  const status = player.eliminated
    ? 'DEAD'
    : isTurretController
      ? 'TURRET'
      : player.busted
        ? 'BUST'
        : player.stood
          ? 'HOLD'
          : isActiveTurn
            ? 'TURN'
            : '';
  ctx.textAlign = 'right';
  ctx.fillStyle =
    player.eliminated || player.busted
      ? '#ef4444'
      : isTurretController
        ? '#facc15'
        : isActiveTurn
          ? '#38bdf8'
          : '#84cc16';
  ctx.font = 'bold 24px "Courier New", monospace';
  ctx.fillText(status, w - 32, 46);

  // Nixie-Amber Score Readout (respects hidden Hole Card before Showdown!)
  const fullScore = calculateHandScore(player.cards);
  const maskHole = hideHoleCard && !player.eliminated && !player.busted && fullScore.total !== 21 && player.cards.length > 1;
  const visibleScore = maskHole ? calculateHandScore(player.cards.slice(1)).total : fullScore.total;
  ctx.textAlign = 'left';
  ctx.fillStyle = player.eliminated ? '#5c1414' : player.busted ? '#ef4444' : maskHole ? '#38bdf8' : '#f59e0b';
  ctx.font = maskHole ? 'bold 48px "Courier New", monospace' : 'bold 62px "Courier New", monospace';
  ctx.fillText(player.eliminated ? 'XX' : maskHole ? `?+${visibleScore}` : `${fullScore.total}`, 32, 128);

  // Physical LED HP Bars
  for (let i = 0; i < player.maxHp; i += 1) {
    const filled = i < player.hp && !player.eliminated;
    const pipX = w - 32 - (player.maxHp - i) * 44 + 8;
    ctx.fillStyle = filled ? (player.hp <= 1 ? '#dc2626' : '#22c55e') : '#1c2026';
    ctx.fillRect(pipX, 88, 34, 34);
    ctx.strokeStyle = '#3f4752';
    ctx.lineWidth = 3;
    ctx.strokeRect(pipX, 88, 34, 34);
  }

  // Active status tags
  const tags: string[] = [];
  if (player.armor) tags.push('ARMOR');
  if (player.reverseMagnet) tags.push('UNO-MAG');
  if (player.sawed) tags.push('2X');
  if (player.handcuffed) tags.push('CUFFED');
  if (isTargetable) tags.unshift('[TAP TO FIRE]');
  if (tags.length > 0) {
    ctx.textAlign = 'left';
    ctx.fillStyle = isTargetable ? '#ef4444' : '#cbd5e1';
    ctx.font = 'bold 18px "Courier New", monospace';
    ctx.fillText(tags.join(' · '), 140, 152);
  }

  texture.needsUpdate = true;
}

export function createMicroTagSprite(text: string, color: string): THREE.Sprite {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 72;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = 'rgba(10, 12, 15, 0.85)';
  ctx.fillRect(4, 4, 248, 64);
  ctx.strokeStyle = color;
  ctx.lineWidth = 4;
  ctx.strokeRect(4, 4, 248, 64);
  ctx.fillStyle = color;
  ctx.font = 'bold 30px "Courier New", monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, 128, 38);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(0.46, 0.13, 1);
  sprite.renderOrder = 15;
  return sprite;
}

export function createSpeechBubbleSprite(speakerName: string, text: string, accentColor: string): THREE.Sprite {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 176;
  const ctx = canvas.getContext('2d')!;

  ctx.clearRect(0, 0, canvas.width, canvas.height);

  // Comic-noir rounded panel with bottom pointer tail
  const x = 14;
  const y = 10;
  const w = 484;
  const h = 128;
  const r = 18;

  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(280, y + h);
  ctx.lineTo(256, y + h + 28);
  ctx.lineTo(232, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();

  ctx.fillStyle = 'rgba(10, 12, 17, 0.94)';
  ctx.fill();
  ctx.lineWidth = 5;
  ctx.strokeStyle = accentColor;
  ctx.stroke();

  // Speaker header badge
  ctx.fillStyle = accentColor;
  ctx.font = 'bold 20px "Courier New", monospace';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillText(speakerName.split(' ')[0].slice(0, 14).toUpperCase(), 34, 24);

  // Word-wrapped dialogue text (up to 2 crisp lines)
  ctx.fillStyle = '#f8fafc';
  ctx.font = 'bold 28px "Courier New", monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  const words = text.trim().split(/\s+/);
  const lines: string[] = [];
  let cur = '';
  for (const word of words) {
    const test = cur ? `${cur} ${word}` : word;
    if (test.length > 26 && cur) {
      lines.push(cur);
      cur = word;
      if (lines.length === 1) break;
    } else {
      cur = test;
    }
  }
  if (cur && lines.length < 2) lines.push(cur);
  if (lines.length === 1) {
    ctx.fillText(`"${lines[0]}"`, 256, 86);
  } else {
    ctx.font = 'bold 24px "Courier New", monospace';
    ctx.fillText(`"${lines[0]}`, 256, 70);
    ctx.fillText(`${lines[1]}"`, 256, 104);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(1.55, 0.54, 1);
  sprite.renderOrder = 25;
  return sprite;
}
