import { AudioSynth } from '../audio/AudioSynth.ts';
import { PaAnnouncer } from '../audio/PaAnnouncer.ts';
import { calculateHandScore, GameEngine } from '../core/GameEngine.ts';
import { Persistence } from '../core/Persistence.ts';
import {
  CARD_PHASE_ONLY_ITEMS,
  ITEM_CATALOG,
  ROUND_MODIFIERS,
  type GameStateDTO,
} from '../core/Types.ts';
import { MultiplayerManager } from '../net/MultiplayerManager.ts';
import { BlackRoomScene3D } from '../scene/BlackRoomScene3D.ts';
import type { UserCameraPreference } from '../scene/CameraDirector.ts';

interface LogEntry {
  text: string;
  tone: 'info' | 'danger' | 'accent' | 'success' | 'warn';
}

interface TargetPromptState {
  shooterId: string;
  purpose: 'TURRET_FIRE' | 'HANDCUFFS' | 'ADRENALINE';
  validTargetIds: string[];
  canShootSelf: boolean;
}

const CAMERA_LABELS: Record<UserCameraPreference, string> = {
  SEATED_POV: 'CAM: 1ST',
  THIRD_PERSON: 'CAM: 3RD',
  ACTION_CAM: 'CAM: ACT',
  OVERHEAD: 'CAM: TOP',
};

export class HudController {
  private engine: GameEngine;
  private audio: AudioSynth;
  private pa: PaAnnouncer;
  private scene3d: BlackRoomScene3D;
  readonly multiplayer: MultiplayerManager;
  private unsubs: (() => void)[] = [];

  private crtEnabled = true;
  private seatCount = 4;
  private humanCount = 1;
  private startingHp = 3;
  private difficulty: 'HARD' | 'BRUTAL' = 'HARD';
  private playerSeed = 2026;
  private recentLogs: LogEntry[] = [];
  private hoverLine: string | null = null;
  private currentTargetPrompt: TargetPromptState | null = null;

  private screenFlash = document.getElementById('screen-flash')!;
  private hudRound = document.getElementById('hud-round')!;
  private hudShells = document.getElementById('hud-shells')!;
  private hudYou = document.getElementById('hud-you')!;
  private hudTactical = document.getElementById('hud-tactical')!;

  private btnPa = document.getElementById('btn-pa') as HTMLButtonElement;
  private btnCamera = document.getElementById('btn-camera') as HTMLButtonElement;
  private btnCrt = document.getElementById('btn-crt') as HTMLButtonElement;
  private btnMute = document.getElementById('btn-mute') as HTMLButtonElement;
  private btnExit = document.getElementById('btn-exit') as HTMLButtonElement;

  private eventStack = document.getElementById('event-stack')!;

  private talkDock = document.getElementById('talk-dock')!;
  private talkForm = document.getElementById('talk-form') as HTMLFormElement;
  private talkInput = document.getElementById('talk-input') as HTMLInputElement;

  private lobbyDock = document.getElementById('lobby-dock')!;
  private mpPanel = document.getElementById('mp-panel')!;
  private mpStatus = document.getElementById('mp-status')!;
  private mpCodeInput = document.getElementById('mp-code-input') as HTMLInputElement;
  private btnMpHost = document.getElementById('btn-mp-host') as HTMLButtonElement;
  private btnMpJoin = document.getElementById('btn-mp-join') as HTMLButtonElement;
  private btnMpLeave = document.getElementById('btn-mp-leave') as HTMLButtonElement;
  private btnMpToggle = document.getElementById('btn-mp-toggle') as HTMLButtonElement;

  private btnSeats = document.getElementById('btn-seats') as HTMLButtonElement;
  private btnHumans = document.getElementById('btn-humans') as HTMLButtonElement;
  private btnHp = document.getElementById('btn-hp') as HTMLButtonElement;
  private btnDiff = document.getElementById('btn-diff') as HTMLButtonElement;
  private btnReroll = document.getElementById('btn-reroll') as HTMLButtonElement;
  private btnDeal = document.getElementById('btn-deal') as HTMLButtonElement;
  private btnResume = document.getElementById('btn-resume') as HTMLButtonElement;

  private turnDock = document.getElementById('turn-dock')!;
  private itemRow = document.getElementById('item-row')!;
  private btnHit = document.getElementById('btn-hit') as HTMLButtonElement;
  private btnStand = document.getElementById('btn-stand') as HTMLButtonElement;

  private targetDock = document.getElementById('target-dock')!;

  constructor(engine: GameEngine, audio: AudioSynth, scene3d: BlackRoomScene3D) {
    this.engine = engine;
    this.audio = audio;
    this.pa = new PaAnnouncer(audio);
    this.scene3d = scene3d;

    this.multiplayer = new MultiplayerManager(engine, {
      onStatusChange: (status, role, roomCode, peers) => {
        this.mpStatus.textContent = status;
        this.btnMpLeave.classList.toggle('hidden', role === 'OFFLINE');
        if (roomCode) this.mpCodeInput.value = roomCode;
        if (role === 'HOST') {
          this.humanCount = Math.max(this.humanCount, Math.min(this.seatCount, peers.length));
          this.refreshLobbyDock();
        }
        if (role === 'GUEST') {
          this.scene3d.setLocalViewerId(this.multiplayer.getLocalPlayerId());
        } else {
          this.scene3d.setLocalViewerId('human');
        }
        this.pushLog(`NET: ${status}`, 'accent');
      },
      onRemoteState: (state) => {
        this.lobbyDock.classList.add('hidden');
        this.hudShells.classList.remove('hidden');
        this.hudYou.classList.remove('hidden');
        this.btnExit.classList.remove('hidden');
        this.talkDock.classList.remove('hidden');
        this.scene3d.setLocalViewerId(this.multiplayer.getLocalPlayerId());
        this.engine.restoreFromDTO(state);
      },
      onRemoteTalk: (playerId, text, mood) => {
        this.engine.playerSay(playerId, text, mood);
      },
    });

    this.bindControls();
    this.bindEngineEvents();
    // Fast non-blocking bot pacing barrier (capped at 650ms inside PaAnnouncer)
    this.engine.setStepBarrier(
      () => this.pa.waitForIdle(650),
      () => false,
    );
    this.refreshPaButton();
    this.refreshCameraButton();
    this.refreshLobbyDock();
    this.checkRoomHashOnLoad();
  }

  private checkRoomHashOnLoad(): void {
    const hash = window.location.hash || '';
    const m = hash.match(/room=([A-Za-z0-9-]+)/);
    if (m && m[1]) {
      this.mpCodeInput.value = m[1].toUpperCase();
      this.mpPanel.classList.remove('hidden');
    }
  }

  private getLocalActorId(): string {
    if (this.multiplayer.getRole() === 'GUEST') {
      return this.multiplayer.getLocalPlayerId();
    }
    return this.engine.getActiveHumanActorId() ?? 'human';
  }

  handleHitAction(): void {
    this.audio.resume();
    this.multiplayer.sendHit(this.getLocalActorId());
  }

  handleStandAction(): void {
    this.audio.resume();
    this.multiplayer.sendStand(this.getLocalActorId());
  }

  handleUseItemAction(itemIndex: number): void {
    this.audio.resume();
    this.multiplayer.sendUseItem(this.getLocalActorId(), itemIndex);
  }

  handleSelectTargetAction(targetId: string): void {
    this.audio.resume();
    this.multiplayer.sendSelectTarget(this.getLocalActorId(), targetId);
  }

  private refreshPaButton(): void {
    const mode = this.pa.getMode();
    this.btnPa.textContent = mode === 'OFF' ? 'PA: OFF' : `PA: ${mode}`;
    this.btnPa.classList.toggle('active', mode !== 'OFF');
    this.btnPa.classList.toggle('muted', mode === 'OFF');
  }

  private refreshCameraButton(): void {
    const pref = this.scene3d.cameraDirector.getPreference();
    this.btnCamera.textContent = CAMERA_LABELS[pref];
    this.btnCamera.classList.toggle('active', pref !== 'SEATED_POV');
  }

  startMatch(): void {
    if (this.multiplayer.getRole() === 'GUEST') {
      this.pushLog('Waiting for Room Host to deal in...', 'warn');
      return;
    }
    this.audio.init();
    this.audio.resume();
    this.pa.warmEssentialClips();
    this.recentLogs = [];
    this.currentTargetPrompt = null;
    this.lobbyDock.classList.add('hidden');
    this.hudShells.classList.remove('hidden');
    this.hudYou.classList.remove('hidden');
    this.btnExit.classList.remove('hidden');
    this.talkDock.classList.remove('hidden');

    const activeHumans =
      this.multiplayer.getRole() === 'HOST'
        ? Math.max(this.humanCount, this.multiplayer.getConnectedHumanCount())
        : this.humanCount;

    this.engine.initGame({
      playerName: 'YOU',
      totalPlayers: Math.max(this.seatCount, activeHumans),
      humanPlayers: activeHumans,
      startingHp: this.startingHp,
      difficulty: this.difficulty,
      enableExtraRound: activeHumans === 1,
      playerSeed: this.playerSeed,
    });
  }

  setHoverHint(text: string | null): void {
    this.hoverLine = text;
    this.renderEventStack();
  }

  private pushLog(text: string, tone: LogEntry['tone'] = 'info'): void {
    this.recentLogs.unshift({ text, tone });
    if (this.recentLogs.length > 3) {
      this.recentLogs.length = 3;
    }
    this.renderEventStack();
  }

  private renderEventStack(): void {
    this.eventStack.innerHTML = '';
    if (this.hoverLine) {
      const hoverEl = document.createElement('div');
      hoverEl.className = 'event-line accent';
      hoverEl.textContent = this.hoverLine;
      this.eventStack.appendChild(hoverEl);
    }

    const limit = this.hoverLine ? 2 : 3;
    for (let i = 0; i < Math.min(limit, this.recentLogs.length); i += 1) {
      const entry = this.recentLogs[i];
      const div = document.createElement('div');
      div.className = `event-line ${entry.tone}${i > 0 || this.hoverLine ? ' older' : ''}`;
      div.textContent = entry.text;
      this.eventStack.appendChild(div);
    }
  }

  private refreshLobbyDock(): void {
    if (this.humanCount > this.seatCount) this.humanCount = this.seatCount;
    this.btnSeats.textContent = `SEATS: ${this.seatCount}`;
    this.btnHumans.textContent = this.humanCount > 1 ? `HUMANS: ${this.humanCount} (MP)` : 'HUMANS: 1';
    this.btnHp.textContent = `HP: ${this.startingHp}`;
    this.btnDiff.textContent = this.difficulty;
    this.btnResume.classList.toggle('hidden', !Persistence.hasSavedState());
  }

  private returnToTableLobby(): void {
    this.engine.clearTimers();
    this.engine.phase = 'LOBBY';
    this.currentTargetPrompt = null;
    this.pa.stopAll();
    this.audio.setPanicHeartbeat(false);
    this.turnDock.classList.add('hidden');
    this.targetDock.classList.add('hidden');
    this.talkDock.classList.add('hidden');
    this.hudShells.classList.add('hidden');
    this.hudYou.classList.add('hidden');
    this.hudTactical.classList.add('hidden');
    this.btnExit.classList.add('hidden');
    this.hudRound.textContent = 'BLACK ROOM v4';
    this.btnDeal.textContent = 'DEAL IN — ENTER THE CIRCLE';
    this.lobbyDock.classList.remove('hidden');
    this.recentLogs = [];
    this.pushLog('BLACK ROOM v4 — Hidden Hole Cards, Extra Combat, Overtime Boss & Multiplayer.', 'accent');
    this.refreshLobbyDock();
  }

  private speakFromPlayer(text: string): void {
    const cleaned = text.trim();
    if (!cleaned || this.engine.phase === 'LOBBY') return;
    this.audio.init();
    this.audio.resume();
    this.multiplayer.sendTalk(this.getLocalActorId(), cleaned, 'taunt');
  }

  private bindControls(): void {
    this.btnSeats.addEventListener('click', () => {
      this.seatCount = this.seatCount >= 6 ? 2 : this.seatCount + 1;
      this.refreshLobbyDock();
      this.scene3d.previewCharacterSeed(this.playerSeed, this.seatCount);
    });

    this.btnHumans.addEventListener('click', () => {
      this.humanCount = this.humanCount >= this.seatCount ? 1 : this.humanCount + 1;
      this.refreshLobbyDock();
      this.pushLog(
        this.humanCount > 1
          ? `LOCAL MULTIPLAYER: ${this.humanCount} human seats + ${this.seatCount - this.humanCount} AI bots.`
          : 'SOLO MODE: 1 human + Overtime Boss Extra Round enabled.',
        'accent',
      );
    });

    this.btnHp.addEventListener('click', () => {
      this.startingHp = this.startingHp >= 5 ? 2 : this.startingHp + 1;
      this.refreshLobbyDock();
    });

    this.btnDiff.addEventListener('click', () => {
      this.difficulty = this.difficulty === 'HARD' ? 'BRUTAL' : 'HARD';
      this.refreshLobbyDock();
      this.pushLog(
        this.difficulty === 'BRUTAL'
          ? 'BRUTAL DIFFICULTY: Extra live shells + ruthless AI targeting!'
          : 'HARD DIFFICULTY: Card-counting AI + Hidden Hole Cards.',
        this.difficulty === 'BRUTAL' ? 'danger' : 'accent',
      );
    });

    this.btnReroll.addEventListener('click', () => {
      this.playerSeed = Math.floor(Math.random() * 0x7fffffff);
      this.scene3d.previewCharacterSeed(this.playerSeed, this.seatCount);
      this.refreshCameraButton();
      this.pushLog('🎲 Procedurally generated new operative mask, headgear & voice! (3rd-Person preview)', 'accent');
    });

    this.btnMpToggle.addEventListener('click', () => {
      this.mpPanel.classList.toggle('hidden');
    });

    this.btnMpHost.addEventListener('click', () => {
      const code = this.multiplayer.hostRoom('YOU');
      this.mpCodeInput.value = code;
      this.pushLog(`ROOM ${code} OPEN — Share code or open another tab with #room=${code}!`, 'success');
    });

    this.btnMpJoin.addEventListener('click', () => {
      const code = this.mpCodeInput.value.trim();
      if (!this.multiplayer.joinRoom(code, 'OPERATIVE')) {
        this.pushLog('Enter a valid Room Code (e.g. BR-7X9K).', 'warn');
      }
    });

    this.btnMpLeave.addEventListener('click', () => {
      this.multiplayer.disconnect();
    });

    this.btnDeal.addEventListener('click', () => this.startMatch());

    this.btnResume.addEventListener('click', () => {
      const saved = Persistence.loadState();
      if (!saved) return;
      this.audio.init();
      this.audio.resume();
      this.pa.warmEssentialClips();
      this.recentLogs = [];
      this.currentTargetPrompt = null;
      this.lobbyDock.classList.add('hidden');
      this.hudShells.classList.remove('hidden');
      this.hudYou.classList.remove('hidden');
      this.btnExit.classList.remove('hidden');
      this.talkDock.classList.remove('hidden');
      this.engine.restoreFromDTO(saved);
    });

    this.btnHit.addEventListener('click', () => this.handleHitAction());
    this.btnStand.addEventListener('click', () => this.handleStandAction());

    // Quick-taunt chips & custom chat input
    const chips = this.talkDock.querySelectorAll<HTMLButtonElement>('.taunt-chip');
    chips.forEach((chip) => {
      chip.addEventListener('click', () => {
        const line = chip.dataset.taunt || chip.textContent || '';
        this.speakFromPlayer(line);
      });
    });

    this.talkForm.addEventListener('submit', (e) => {
      e.preventDefault();
      const text = this.talkInput.value.trim();
      if (!text) return;
      this.talkInput.value = '';
      this.talkInput.blur();
      this.speakFromPlayer(text);
    });

    this.btnPa.addEventListener('click', () => {
      this.audio.init();
      this.audio.resume();
      const mode = this.pa.cycleMode();
      this.refreshPaButton();
      this.pushLog(
        mode === 'OFF'
          ? 'PA ANNOUNCER: OFF'
          : mode === 'ALL'
            ? 'PA ANNOUNCER: ALL'
            : 'PA ANNOUNCER: MAJOR',
        'accent',
      );
    });

    this.btnCamera.addEventListener('click', () => {
      const mode = this.scene3d.cycleCameraMode();
      this.refreshCameraButton();
      this.pushLog(`CAMERA → ${CAMERA_LABELS[mode].replace('CAM: ', '')}`, 'accent');
    });

    this.btnCrt.addEventListener('click', () => {
      this.crtEnabled = !this.crtEnabled;
      this.scene3d.setCrtEnabled(this.crtEnabled);
      this.btnCrt.classList.toggle('active', this.crtEnabled);
    });

    this.btnMute.addEventListener('click', () => {
      const next = !this.audio.isMuted();
      this.audio.setMute(next);
      if (next) this.pa.stopAll();
      this.btnMute.classList.toggle('muted', next);
      this.btnMute.textContent = next ? 'MUTE' : 'SFX';
    });

    this.btnExit.addEventListener('click', () => this.returnToTableLobby());

    window.addEventListener('keydown', this.handleKeyDown);
  }

  private handleKeyDown = (e: KeyboardEvent): void => {
    const activeEl = document.activeElement;
    if (activeEl && (activeEl.tagName === 'INPUT' || activeEl.tagName === 'TEXTAREA')) {
      if (e.key === 'Escape') (activeEl as HTMLElement).blur();
      return;
    }

    const k = e.key.toLowerCase();
    if (k === 't' && this.engine.phase !== 'LOBBY') {
      e.preventDefault();
      this.talkInput.focus();
      return;
    }
    if (k === 'v') {
      this.btnPa.click();
      return;
    }
    if (k === 'c') {
      this.btnCamera.click();
      return;
    }
    if (k === 'm') {
      this.btnMute.click();
      return;
    }
    if (e.key === 'Escape') {
      this.engine.cancelTargetSelection();
      return;
    }

    if (this.engine.phase === 'LOBBY' || this.engine.phase === 'GAME_OVER') {
      if (k === ' ' || k === 'enter') {
        e.preventDefault();
        this.startMatch();
      }
      return;
    }

    if (k === ' ' || k === 'h') {
      e.preventDefault();
      this.handleHitAction();
    } else if (k === 's') {
      this.handleStandAction();
    } else if (k === '1' || k === '2' || k === '3' || k === '4') {
      this.handleUseItemAction(Number.parseInt(k, 10) - 1);
    }
  };

  private renderTargetDock(): void {
    const prompt = this.currentTargetPrompt;
    if (!prompt || this.engine.phase !== 'TARGET_SELECT') {
      this.targetDock.classList.add('hidden');
      return;
    }

    const { shooterId, purpose, validTargetIds, canShootSelf } = prompt;
    const localActorId = this.getLocalActorId();
    if (this.multiplayer.getRole() === 'GUEST' && shooterId !== localActorId) {
      this.targetDock.classList.add('hidden');
      return;
    }

    const actor = this.engine.getPlayerById(shooterId) ?? this.engine.players[0];
    this.targetDock.innerHTML = '';

    if (purpose === 'TURRET_FIRE' && actor && actor.inventory.length > 0) {
      const itemRow = document.createElement('div');
      itemRow.className = 'dock-row item-row';
      const canUseMore = actor.itemsUsedThisTurn < 2;
      actor.inventory.forEach((itemId, idx) => {
        const meta = ITEM_CATALOG[itemId];
        const cardOnly = CARD_PHASE_ONLY_ITEMS.includes(itemId);
        const btn = document.createElement('button');
        btn.className = 'hw-btn item-btn';
        btn.style.borderColor = meta.color;
        btn.disabled = !canUseMore || cardOnly;
        btn.title = cardOnly
          ? `${meta.name} — Use during Card Draw turn`
          : `${meta.name}: ${meta.description}`;
        btn.textContent = `${meta.icon} ${meta.shortCode}`;
        btn.addEventListener('click', () => this.handleUseItemAction(idx));
        itemRow.appendChild(btn);
      });
      this.targetDock.appendChild(itemRow);
    }

    if (purpose === 'TURRET_FIRE' && canShootSelf) {
      const row1 = document.createElement('div');
      row1.className = 'dock-row';
      const selfBtn = document.createElement('button');
      selfBtn.className = 'hw-btn gold wide';
      selfBtn.textContent = '🎲 SHOOT SELF — BLANK GRANTS EXTRA SHOT (+1 DMG)';
      selfBtn.addEventListener('click', () => this.handleSelectTargetAction(shooterId));
      row1.appendChild(selfBtn);
      this.targetDock.appendChild(row1);
    }

    const row2 = document.createElement('div');
    row2.className = 'dock-row';
    for (const id of validTargetIds) {
      const p = this.engine.getPlayerById(id);
      if (!p || p.eliminated) continue;
      const shortName = p.name.split(' ')[0];
      const btn = document.createElement('button');
      if (purpose === 'HANDCUFFS') {
        const vis = this.engine.getVisibleHandScore(p, shooterId);
        btn.className = 'hw-btn accent big';
        btn.textContent = `⛓ CUFF: ${shortName} (${vis.hidden ? `?+${vis.total}` : vis.total} · ${p.hp}♥)`;
      } else if (purpose === 'ADRENALINE') {
        btn.className = 'hw-btn accent big';
        btn.textContent = `💉 STEAL: ${shortName} (${p.inventory.length} ITEMS)`;
      } else {
        const armorBadge = p.armor ? ' 🛡' : '';
        const magnetBadge = p.reverseMagnet ? ' 🧲' : '';
        btn.className = 'hw-btn danger big';
        btn.textContent = `🎯 FIRE: ${shortName} (${p.hp}♥${armorBadge}${magnetBadge})`;
      }
      btn.addEventListener('click', () => this.handleSelectTargetAction(id));
      row2.appendChild(btn);
    }

    if (purpose === 'HANDCUFFS' || purpose === 'ADRENALINE') {
      const cancel = document.createElement('button');
      cancel.className = 'hw-btn subtle';
      cancel.textContent = 'CANCEL';
      cancel.addEventListener('click', () => this.engine.cancelTargetSelection());
      row2.appendChild(cancel);
    }

    this.targetDock.appendChild(row2);
    this.targetDock.classList.remove('hidden');
  }

  private bindEngineEvents(): void {
    this.unsubs.push(
      this.engine.events.on('STATE_UPDATED', ({ state }) => {
        this.syncHud(state);
      }),
    );

    this.unsubs.push(
      this.engine.events.on('ROUND_STARTED', () => {
        this.pa.announceRoundStart();
      }),
    );

    this.unsubs.push(
      this.engine.events.on('SHELL_BATCH_REVEALED', ({ liveCount, blankCount, isReload }) => {
        this.audio.playShellLoad();
        this.audio.playCylinderSpin();
        if (isReload) {
          this.pushLog(`AUTO-RELOAD: ${liveCount} LIVE · ${blankCount} BLANK`, 'accent');
        }
      }),
    );

    this.unsubs.push(
      this.engine.events.on('CARD_DEALT', () => {
        this.audio.playCardDeal();
      }),
    );

    this.unsubs.push(
      this.engine.events.on('PLAYER_BUSTED', ({ playerId }) => {
        this.pa.announceBust(playerId);
      }),
    );

    this.unsubs.push(
      this.engine.events.on('TURRET_WINNER_CROWNED', ({ winnerId }) => {
        this.pa.announceWinner(winnerId);
      }),
    );

    this.unsubs.push(
      this.engine.events.on('REVERSE_MAGNET_TRIGGERED', () => {
        this.audio.playInverterZap();
        this.pa.announceReverseMagnet();
      }),
    );

    this.unsubs.push(
      this.engine.events.on('ITEM_USED', ({ itemId }) => {
        if (itemId === 'SAW') this.audio.playSawMetal();
        else if (itemId === 'BEER') this.audio.playBeerRack();
        else if (itemId === 'INVERTER') this.audio.playInverterZap();
        else if (itemId === 'MAGNIFIER') this.audio.playMagnifierHum();
        else if (itemId === 'KEVLAR') this.audio.playShieldDeflect();
        else if (itemId === 'HANDCUFFS') this.audio.playHandcuffLock();
        else if (itemId === 'PANIC_BUTTON' || itemId === 'ADRENALINE') this.audio.playCylinderSpin();
        else this.audio.playHammerCock();

        this.pa.announceItemUsed(itemId);
      }),
    );

    this.unsubs.push(
      this.engine.events.on('TARGET_SELECT_REQUIRED', ({ shooterId, purpose, validTargetIds, canShootSelf }) => {
        this.currentTargetPrompt = { shooterId, purpose, validTargetIds, canShootSelf };
        this.renderTargetDock();

        this.pushLog(
          purpose === 'HANDCUFFS'
            ? '⛓ CHOOSE AN ENFORCER TO LOCK WITH SHOCK CUFFS.'
            : purpose === 'ADRENALINE'
              ? '💉 CHOOSE AN OPPONENT TO STEAL AN ITEM FROM.'
              : '🎯 YOU COMMAND THE TURRET — USE ITEMS OR FIRE!',
          'warn',
        );
      }),
    );

    this.unsubs.push(
      this.engine.events.on('REVOLVER_AIMING', ({ shooterId, targetId }) => {
        this.currentTargetPrompt = null;
        this.targetDock.classList.add('hidden');
        this.audio.playHammerCock();
        this.pa.announceAim(shooterId, targetId);
      }),
    );

    this.unsubs.push(
      this.engine.events.on('REVOLVER_FIRED', ({ shell, targetId, armorBlocked, sawedBonus, eliminated, isSelfShot }) => {
        if (shell === 'LIVE') {
          if (armorBlocked) {
            this.audio.playShieldDeflect();
            this.triggerScreenFlash('shield-block');
          } else {
            const hitViewer = targetId === this.getLocalActorId();
            this.audio.playLiveGunshot(sawedBonus, hitViewer);
            this.triggerScreenFlash(hitViewer ? 'hit-blood' : 'muzzle');
          }
        } else {
          this.audio.playBlankClick();
        }

        this.pa.announceShotOutcome(targetId, shell, armorBlocked, sawedBonus, isSelfShot, eliminated);
      }),
    );

    this.unsubs.push(
      this.engine.events.on('BOT_DIALOGUE', ({ playerId, text, mood }) => {
        const speaker = this.engine.getPlayerById(playerId);
        if (speaker?.appearance) {
          const words = text.trim().split(/\s+/).length;
          this.audio.playCharacterVoice(
            speaker.appearance.voicePitchHz,
            speaker.appearance.voiceWaveform,
            words,
            mood,
          );
        }
        this.pushLog(`${speaker ? speaker.name.split(' ')[0] : 'RIVAL'}: "${text}"`, speaker && !speaker.isBot ? 'accent' : 'info');
      }),
    );

    this.unsubs.push(
      this.engine.events.on('LOG_MESSAGE', ({ text, tone }) => {
        this.pushLog(text, tone);
      }),
    );

    this.unsubs.push(
      this.engine.events.on('GAME_OVER', ({ victory, reason, roundsSurvived }) => {
        this.currentTargetPrompt = null;
        this.audio.setPanicHeartbeat(false);
        this.turnDock.classList.add('hidden');
        this.targetDock.classList.add('hidden');
        this.talkDock.classList.add('hidden');
        if (victory) this.audio.playVictory();
        else this.audio.playDefeat();
        this.pa.announceGameOver(victory);

        this.pushLog(
          `${victory ? '🏆 VICTORY' : '💀 ELIMINATED'} (R${roundsSurvived}) — ${reason}`,
          victory ? 'success' : 'danger',
        );
        this.btnDeal.textContent = 'PLAY AGAIN';
        this.lobbyDock.classList.remove('hidden');
        this.refreshLobbyDock();
      }),
    );
  }

  private triggerScreenFlash(kind: 'muzzle' | 'hit-blood' | 'shield-block'): void {
    this.screenFlash.className = `screen-flash ${kind}`;
    setTimeout(() => {
      this.screenFlash.className = 'screen-flash';
    }, kind === 'shield-block' ? 280 : 160);
  }

  private syncHud(state: GameStateDTO): void {
    if (state.phase === 'LOBBY') return;

    const overtimeTag = state.extraRoundTriggered ? '⚡OT ' : '';
    this.hudRound.textContent = `${overtimeTag}R${String(state.round).padStart(2, '0')} · ${ROUND_MODIFIERS[state.modifier].name.split(' ')[0]}`;
    const live = state.shells.filter((s) => s === 'LIVE').length;
    const blank = state.shells.length - live;
    this.hudShells.textContent = `${live} LIVE · ${blank} BLANK`;

    const viewerId = this.getLocalActorId();
    const viewer = state.players.find((p) => p.id === viewerId) ?? state.players[0];

    if (viewer) {
      const hs = calculateHandScore(viewer.cards);
      const hearts = '♥'.repeat(Math.max(0, viewer.hp)) + '♡'.repeat(Math.max(0, viewer.maxHp - viewer.hp));
      const statusIcons = `${viewer.armor ? ' · 🛡' : ''}${viewer.reverseMagnet ? ' · 🧲' : ''}${viewer.handcuffed ? ' · ⛓' : ''}`;
      const label = state.players.filter((p) => !p.isBot).length > 1 ? `${viewer.name.split(' ')[0]} ` : '';
      this.hudYou.textContent = `${label}HAND ${hs.total} · ${hearts}${statusIcons}`;
      this.audio.setPanicHeartbeat(!viewer.eliminated && viewer.hp <= 1 && state.phase !== 'GAME_OVER');

      const badges: string[] = [];
      if (viewer.knownCurrentShell) {
        badges.push(`🔍 CHAMBER: ${viewer.knownCurrentShell}`);
      }
      if (viewer.armor) {
        badges.push('🛡 ARMOR');
      }
      if (viewer.sawed) {
        badges.push('🪚 2X');
      }
      if (state.turretBonusDamage > 0 && state.turretControllerId === viewer.id) {
        badges.push(`⚡ +${state.turretBonusDamage} DMG`);
      }
      if (viewer.reverseMagnet) {
        badges.push('🧲 UNO');
      }
      if (state.shellDisguised && state.shellDisguisedById === viewer.id) {
        badges.push('🎨 DECOY');
      }
      if (badges.length > 0) {
        this.hudTactical.textContent = badges.join(' · ');
        this.hudTactical.classList.remove('hidden');
      } else {
        this.hudTactical.classList.add('hidden');
      }
    }

    const currentPlayer = state.players[state.currentTurnIndex];
    const isMyTurn =
      state.phase === 'PLAYER_TURN' &&
      Boolean(currentPlayer) &&
      !currentPlayer.isBot &&
      (this.multiplayer.getRole() !== 'GUEST' || currentPlayer.id === viewerId) &&
      !currentPlayer.eliminated &&
      !currentPlayer.stood &&
      !currentPlayer.busted;

    this.turnDock.classList.toggle('hidden', !isMyTurn);
    if (state.phase === 'TARGET_SELECT' && this.currentTargetPrompt) {
      this.renderTargetDock();
    } else if (state.phase !== 'TARGET_SELECT') {
      this.currentTargetPrompt = null;
      this.targetDock.classList.add('hidden');
    }

    if (isMyTurn && currentPlayer) {
      const hs = calculateHandScore(currentPlayer.cards);
      this.btnHit.disabled = false;
      this.btnStand.disabled = false;
      const prefix = state.players.filter((p) => !p.isBot).length > 1 ? `${currentPlayer.name.split(' ')[0]}: ` : '';
      this.btnHit.textContent = `${prefix}HIT (${hs.total})`;
      this.btnStand.textContent = 'STAND';

      this.itemRow.innerHTML = '';
      const canUseMore = currentPlayer.itemsUsedThisTurn < 2;
      currentPlayer.inventory.forEach((itemId, idx) => {
        const meta = ITEM_CATALOG[itemId];
        const btn = document.createElement('button');
        btn.className = 'hw-btn item-btn';
        btn.style.borderColor = meta.color;
        btn.disabled = !canUseMore;
        btn.title = `${meta.name}: ${meta.description}`;
        btn.textContent = `${meta.icon} ${meta.shortCode}`;
        btn.addEventListener('click', () => this.handleUseItemAction(idx));
        this.itemRow.appendChild(btn);
      });
    }
  }

  destroy(): void {
    window.removeEventListener('keydown', this.handleKeyDown);
    this.engine.setStepBarrier(null, null);
    this.multiplayer.destroy();
    this.pa.destroy();
    for (const unsub of this.unsubs) unsub();
  }
}
