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
import { BlackRoomScene3D } from '../scene/BlackRoomScene3D.ts';

interface LogEntry {
  text: string;
  tone: 'info' | 'danger' | 'accent' | 'success' | 'warn';
}

interface TargetPromptState {
  purpose: 'TURRET_FIRE' | 'HANDCUFFS';
  validTargetIds: string[];
  canShootSelf: boolean;
}

export class HudController {
  private engine: GameEngine;
  private audio: AudioSynth;
  private pa: PaAnnouncer;
  private scene3d: BlackRoomScene3D;
  private unsubs: (() => void)[] = [];

  private crtEnabled = true;
  private seatCount = 4;
  private startingHp = 3;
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

  private lobbyDock = document.getElementById('lobby-dock')!;
  private btnSeats = document.getElementById('btn-seats') as HTMLButtonElement;
  private btnHp = document.getElementById('btn-hp') as HTMLButtonElement;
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

    this.bindControls();
    this.bindEngineEvents();
    this.engine.setStepBarrier(
      () => this.pa.waitForIdle(),
      () => this.pa.isBusy(),
    );
    this.unsubs.push(
      this.pa.onBusyChange(() => {
        if (this.engine.phase !== 'LOBBY') {
          this.syncHud(this.engine.getSerializableState());
        }
      }),
    );
    this.refreshPaButton();
    this.refreshLobbyDock();
  }

  private refreshPaButton(): void {
    const mode = this.pa.getMode();
    this.btnPa.textContent = mode === 'OFF' ? 'PA: OFF' : `PA: ${mode}`;
    this.btnPa.classList.toggle('active', mode !== 'OFF');
    this.btnPa.classList.toggle('muted', mode === 'OFF');
  }

  startMatch(): void {
    this.audio.init();
    this.audio.resume();
    this.pa.warmEssentialClips();
    this.recentLogs = [];
    this.currentTargetPrompt = null;
    this.lobbyDock.classList.add('hidden');
    this.hudShells.classList.remove('hidden');
    this.hudYou.classList.remove('hidden');
    this.btnExit.classList.remove('hidden');
    this.engine.initGame({
      playerName: 'YOU',
      totalPlayers: this.seatCount,
      startingHp: this.startingHp,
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
    this.btnSeats.textContent = `SEATS: ${this.seatCount}`;
    this.btnHp.textContent = `HP: ${this.startingHp}`;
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
    this.hudShells.classList.add('hidden');
    this.hudYou.classList.add('hidden');
    this.hudTactical.classList.add('hidden');
    this.btnExit.classList.add('hidden');
    this.hudRound.textContent = 'BLACK ROOM';
    this.btnDeal.textContent = 'DEAL IN — ENTER THE CIRCLE';
    this.lobbyDock.classList.remove('hidden');
    this.recentLogs = [];
    this.pushLog('BLACK ROOM — Win the hand to command the turret. Last survivor wins.', 'accent');
    this.refreshLobbyDock();
  }

  private bindControls(): void {
    this.btnSeats.addEventListener('click', () => {
      this.seatCount = this.seatCount >= 6 ? 2 : this.seatCount + 1;
      this.refreshLobbyDock();
    });

    this.btnHp.addEventListener('click', () => {
      this.startingHp = this.startingHp >= 5 ? 2 : this.startingHp + 1;
      this.refreshLobbyDock();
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
      this.engine.restoreFromDTO(saved);
    });

    this.btnHit.addEventListener('click', () => {
      if (this.pa.isBusy()) return;
      this.audio.resume();
      this.engine.playerHit('human');
    });

    this.btnStand.addEventListener('click', () => {
      if (this.pa.isBusy()) return;
      this.audio.resume();
      this.engine.playerStand('human');
    });

    this.btnPa.addEventListener('click', () => {
      this.audio.init();
      this.audio.resume();
      const mode = this.pa.cycleMode();
      this.refreshPaButton();
      this.pushLog(
        mode === 'OFF'
          ? 'STATION PA ANNOUNCER: MUTED.'
          : mode === 'ALL'
            ? 'STATION PA ANNOUNCER: ALL EVENTS (FULL TERMINAL BROADCAST).'
            : 'STATION PA ANNOUNCER: MAJOR EVENTS (BUSTS, TURRET, ELIMINATIONS).',
        'accent',
      );
    });

    this.btnCamera.addEventListener('click', () => {
      const mode = this.scene3d.toggleCameraView();
      this.btnCamera.classList.toggle('active', mode === 'OVERHEAD');
      this.btnCamera.textContent = mode === 'OVERHEAD' ? 'TOP' : 'CAM';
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
    const k = e.key.toLowerCase();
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

    if (this.pa.isBusy()) {
      return;
    }

    if (k === ' ' || k === 'h') {
      e.preventDefault();
      this.engine.playerHit('human');
    } else if (k === 's') {
      this.engine.playerStand('human');
    } else if (k === '1' || k === '2' || k === '3' || k === '4') {
      this.engine.useItem('human', Number.parseInt(k, 10) - 1);
    }
  };

  private renderTargetDock(): void {
    const prompt = this.currentTargetPrompt;
    if (!prompt || this.engine.phase !== 'TARGET_SELECT') {
      this.targetDock.classList.add('hidden');
      return;
    }

    const { purpose, validTargetIds, canShootSelf } = prompt;
    const human = this.engine.players[0];
    const paBusy = this.pa.isBusy();
    this.targetDock.innerHTML = '';

    // Keep tactical turret/defense items usable right before pulling the trigger!
    if (purpose === 'TURRET_FIRE' && human && human.inventory.length > 0) {
      const itemRow = document.createElement('div');
      itemRow.className = 'dock-row item-row';
      const canUseMore = human.itemsUsedThisTurn < 2;
      human.inventory.forEach((itemId, idx) => {
        const meta = ITEM_CATALOG[itemId];
        const cardOnly = CARD_PHASE_ONLY_ITEMS.includes(itemId);
        const btn = document.createElement('button');
        btn.className = 'hw-btn item-btn';
        btn.style.borderColor = meta.color;
        btn.disabled = paBusy || !canUseMore || cardOnly;
        btn.title = paBusy
          ? 'Stand by — PA announcement in progress'
          : cardOnly
            ? `${meta.name} — Use during Card Draw turn`
            : `${meta.name}: ${meta.description}`;
        btn.textContent = `${meta.icon} ${meta.shortCode}`;
        btn.addEventListener('click', () => {
          if (this.pa.isBusy()) return;
          this.audio.resume();
          this.engine.useItem('human', idx);
        });
        itemRow.appendChild(btn);
      });
      this.targetDock.appendChild(itemRow);
    }

    if (purpose === 'TURRET_FIRE' && canShootSelf) {
      const row1 = document.createElement('div');
      row1.className = 'dock-row';
      const selfBtn = document.createElement('button');
      selfBtn.className = 'hw-btn gold wide';
      selfBtn.disabled = paBusy;
      selfBtn.textContent = paBusy
        ? '🔊 STAND BY — PA ANNOUNCING...'
        : '🎲 SHOOT SELF — BLANK GRANTS EXTRA SHOT (+1 DMG)';
      selfBtn.addEventListener('click', () => {
        if (this.pa.isBusy()) return;
        this.audio.resume();
        this.engine.selectTarget('human');
      });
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
      btn.disabled = paBusy;
      if (purpose === 'HANDCUFFS') {
        const score = calculateHandScore(p.cards).total;
        btn.className = 'hw-btn accent big';
        btn.textContent = `⛓ CUFF: ${shortName} (HAND ${score} · ${p.hp}♥)`;
      } else {
        const armorBadge = p.armor ? ' 🛡' : '';
        const magnetBadge = p.reverseMagnet ? ' 🧲' : '';
        btn.className = 'hw-btn danger big';
        btn.textContent = `🎯 FIRE: ${shortName} (${p.hp}♥${armorBadge}${magnetBadge})`;
      }
      btn.addEventListener('click', () => {
        if (this.pa.isBusy()) return;
        this.audio.resume();
        this.engine.selectTarget(id);
      });
      row2.appendChild(btn);
    }

    if (purpose === 'HANDCUFFS') {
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
          this.pushLog(`AUTO-RELOAD: ${liveCount} LIVE · ${blankCount} BLANK loaded!`, 'accent');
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
        else if (itemId === 'PANIC_BUTTON') this.audio.playCylinderSpin();
        else this.audio.playHammerCock();

        this.pa.announceItemUsed(itemId);
      }),
    );

    this.unsubs.push(
      this.engine.events.on('TARGET_SELECT_REQUIRED', ({ purpose, validTargetIds, canShootSelf }) => {
        this.currentTargetPrompt = { purpose, validTargetIds, canShootSelf };
        this.renderTargetDock();

        this.pushLog(
          purpose === 'HANDCUFFS'
            ? '⛓ CHOOSE AN ENFORCER TO LOCK WITH SHOCK CUFFS (SKIPS DRAW & TURRET CONTROL).'
            : '🎯 YOU WON THE HAND — USE ITEMS OR AIM THE TURRET NOW!',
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
            // Riot Plate blocked 100% of the bullet — metallic deflection clang & emerald flash!
            this.audio.playShieldDeflect();
            this.triggerScreenFlash('shield-block');
          } else {
            const hitHuman = targetId === 'human';
            this.audio.playLiveGunshot(sawedBonus, hitHuman);
            this.triggerScreenFlash(hitHuman ? 'hit-blood' : 'muzzle');
          }
        } else {
          this.audio.playBlankClick();
        }

        this.pa.announceShotOutcome(targetId, shell, armorBlocked, sawedBonus, isSelfShot, eliminated);
      }),
    );

    this.unsubs.push(
      this.engine.events.on('BOT_DIALOGUE', ({ playerId, text }) => {
        const bot = this.engine.getPlayerById(playerId);
        this.pushLog(`${bot ? bot.name.split(' ')[0] : 'RIVAL'}: "${text}"`, 'info');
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
        if (victory) this.audio.playVictory();
        else this.audio.playDefeat();
        this.pa.announceGameOver(victory);

        this.pushLog(
          `${victory ? '🏆 VICTORY' : '💀 ELIMINATED'} (ROUND ${roundsSurvived}) — ${reason}`,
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

    this.hudRound.textContent = `R${String(state.round).padStart(2, '0')} · ${ROUND_MODIFIERS[state.modifier].name.split(' ')[0]}`;
    const live = state.shells.filter((s) => s === 'LIVE').length;
    const blank = state.shells.length - live;
    this.hudShells.textContent = `${live} LIVE · ${blank} BLANK`;

    const human = state.players[0];
    if (human) {
      const hs = calculateHandScore(human.cards);
      const hearts = '♥'.repeat(Math.max(0, human.hp)) + '♡'.repeat(Math.max(0, human.maxHp - human.hp));
      const statusIcons = `${human.armor ? ' · 🛡' : ''}${human.reverseMagnet ? ' · 🧲' : ''}${human.handcuffed ? ' · ⛓' : ''}`;
      this.hudYou.textContent = `HAND ${hs.total} · ${hearts}${statusIcons}`;
      this.audio.setPanicHeartbeat(!human.eliminated && human.hp <= 1 && state.phase !== 'GAME_OVER');

      // Persistent Tactical Status Chip (PA Broadcasting, Chamber Peek, Armor, Saw 2X, Fake Paint Trap, Uno Magnet)
      const paBusy = this.pa.isBusy();
      const badges: string[] = [];
      if (paBusy) {
        badges.push('🔊 PA BROADCASTING');
      }
      if (human.knownCurrentShell) {
        badges.push(`🔍 CHAMBER: ${human.knownCurrentShell}`);
      }
      if (human.armor) {
        badges.push('🛡 ARMOR ACTIVE');
      }
      if (human.sawed) {
        badges.push('🪚 2X ARMED');
      }
      if (state.turretBonusDamage > 0 && state.turretControllerId === 'human') {
        badges.push(`⚡ +${state.turretBonusDamage} DMG`);
      }
      if (human.reverseMagnet) {
        badges.push('🧲 UNO ARMED');
      }
      if (state.shellDisguised) {
        badges.push('🎨 DECOY PAINT');
      }
      if (badges.length > 0) {
        this.hudTactical.textContent = badges.join(' · ');
        this.hudTactical.classList.remove('hidden');
      } else {
        this.hudTactical.classList.add('hidden');
      }
    }

    // 0% bottom UI when it's NOT your active turn!
    const isHumanTurn =
      state.phase === 'PLAYER_TURN' &&
      state.players[state.currentTurnIndex]?.id === 'human' &&
      !human?.eliminated &&
      !human?.stood &&
      !human?.busted;

    this.turnDock.classList.toggle('hidden', !isHumanTurn);
    if (state.phase === 'TARGET_SELECT' && this.currentTargetPrompt) {
      this.renderTargetDock();
    } else if (state.phase !== 'TARGET_SELECT') {
      this.currentTargetPrompt = null;
      this.targetDock.classList.add('hidden');
    }

    if (isHumanTurn && human) {
      const paBusy = this.pa.isBusy();
      const hs = calculateHandScore(human.cards);
      this.btnHit.disabled = paBusy;
      this.btnStand.disabled = paBusy;
      this.btnHit.textContent = paBusy ? '🔊 PA...' : `HIT (${hs.total})`;
      this.btnStand.textContent = paBusy ? 'STAND BY' : 'STAND';

      // Render large, easy-to-tap item hardware buttons synced with 3D table items
      this.itemRow.innerHTML = '';
      const canUseMore = human.itemsUsedThisTurn < 2;
      human.inventory.forEach((itemId, idx) => {
        const meta = ITEM_CATALOG[itemId];
        const btn = document.createElement('button');
        btn.className = 'hw-btn item-btn';
        btn.style.borderColor = meta.color;
        btn.disabled = paBusy || !canUseMore;
        btn.title = paBusy ? 'Stand by — PA announcement in progress' : `${meta.name}: ${meta.description}`;
        btn.textContent = `${meta.icon} ${meta.shortCode}`;
        btn.addEventListener('click', () => {
          if (this.pa.isBusy()) return;
          this.audio.resume();
          this.engine.useItem('human', idx);
        });
        this.itemRow.appendChild(btn);
      });
    }
  }

  destroy(): void {
    window.removeEventListener('keydown', this.handleKeyDown);
    this.engine.setStepBarrier(null, null);
    this.pa.destroy();
    for (const unsub of this.unsubs) unsub();
  }
}
