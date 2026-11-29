import { AudioSynth } from '../audio/AudioSynth.ts';
import { calculateHandScore, GameEngine } from '../core/GameEngine.ts';
import { Persistence } from '../core/Persistence.ts';
import { ITEM_CATALOG, ROUND_MODIFIERS, type GameStateDTO } from '../core/Types.ts';
import { BlackRoomScene3D } from '../scene/BlackRoomScene3D.ts';

interface LogEntry {
  text: string;
  tone: 'info' | 'danger' | 'accent' | 'success' | 'warn';
}

export class HudController {
  private engine: GameEngine;
  private audio: AudioSynth;
  private scene3d: BlackRoomScene3D;
  private unsubs: (() => void)[] = [];

  private crtEnabled = true;
  private seatCount = 4;
  private startingHp = 3;
  private recentLogs: LogEntry[] = [];
  private hoverLine: string | null = null;

  private screenFlash = document.getElementById('screen-flash')!;
  private hudRound = document.getElementById('hud-round')!;
  private hudShells = document.getElementById('hud-shells')!;
  private hudYou = document.getElementById('hud-you')!;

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
    this.scene3d = scene3d;

    this.bindControls();
    this.bindEngineEvents();
    this.refreshLobbyDock();
  }

  startMatch(): void {
    this.audio.init();
    this.audio.resume();
    this.recentLogs = [];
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
    this.audio.setPanicHeartbeat(false);
    this.turnDock.classList.add('hidden');
    this.targetDock.classList.add('hidden');
    this.hudShells.classList.add('hidden');
    this.hudYou.classList.add('hidden');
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
      this.recentLogs = [];
      this.lobbyDock.classList.add('hidden');
      this.hudShells.classList.remove('hidden');
      this.hudYou.classList.remove('hidden');
      this.btnExit.classList.remove('hidden');
      this.engine.restoreFromDTO(saved);
    });

    this.btnHit.addEventListener('click', () => {
      this.audio.resume();
      this.engine.playerHit('human');
    });

    this.btnStand.addEventListener('click', () => {
      this.audio.resume();
      this.engine.playerStand('human');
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
      this.btnMute.classList.toggle('muted', next);
      this.btnMute.textContent = next ? 'MUTE' : 'SFX';
    });

    this.btnExit.addEventListener('click', () => this.returnToTableLobby());

    window.addEventListener('keydown', this.handleKeyDown);
  }

  private handleKeyDown = (e: KeyboardEvent): void => {
    const k = e.key.toLowerCase();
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
      this.engine.playerHit('human');
    } else if (k === 's') {
      this.engine.playerStand('human');
    } else if (k === '1' || k === '2' || k === '3' || k === '4') {
      this.engine.useItem('human', Number.parseInt(k, 10) - 1);
    }
  };

  private bindEngineEvents(): void {
    this.unsubs.push(
      this.engine.events.on('STATE_UPDATED', ({ state }) => {
        this.syncHud(state);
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
      this.engine.events.on('ITEM_USED', ({ itemId }) => {
        if (itemId === 'SAW') this.audio.playSawMetal();
        else if (itemId === 'BEER') this.audio.playBeerRack();
        else if (itemId === 'INVERTER') this.audio.playInverterZap();
        else if (itemId === 'MAGNIFIER') this.audio.playMagnifierHum();
        else if (itemId === 'PANIC_BUTTON') this.audio.playCylinderSpin();
        else this.audio.playHammerCock();
      }),
    );

    this.unsubs.push(
      this.engine.events.on('TARGET_SELECT_REQUIRED', ({ purpose, validTargetIds, canShootSelf }) => {
        this.targetDock.innerHTML = '';

        const row1 = document.createElement('div');
        row1.className = 'dock-row';
        if (purpose === 'TURRET_FIRE' && canShootSelf) {
          const selfBtn = document.createElement('button');
          selfBtn.className = 'hw-btn gold wide';
          selfBtn.textContent = 'SHOOT SELF — BLANK GRANTS EXTRA SHOT (+1 DMG)';
          selfBtn.addEventListener('click', () => this.engine.selectTarget('human'));
          row1.appendChild(selfBtn);
          this.targetDock.appendChild(row1);
        }

        const row2 = document.createElement('div');
        row2.className = 'dock-row';
        for (const id of validTargetIds) {
          const p = this.engine.getPlayerById(id);
          if (!p) continue;
          const btn = document.createElement('button');
          btn.className = 'hw-btn danger big';
          btn.textContent = `FIRE: ${p.name.split(' ')[0]} (${p.hp}HP)`;
          btn.addEventListener('click', () => this.engine.selectTarget(id));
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

        this.pushLog(
          purpose === 'HANDCUFFS'
            ? 'CHOOSE AN ENFORCER TO LOCK WITH SHOCK CUFFS.'
            : 'YOU WON THE HAND — AIM THE TURRET AT AN OPPONENT OR GAMBLE ON YOURSELF!',
          'warn',
        );
      }),
    );

    this.unsubs.push(
      this.engine.events.on('REVOLVER_AIMING', () => {
        this.targetDock.classList.add('hidden');
        this.audio.playHammerCock();
      }),
    );

    this.unsubs.push(
      this.engine.events.on('REVOLVER_FIRED', ({ shell, targetId, sawedBonus }) => {
        if (shell === 'LIVE') {
          const hitHuman = targetId === 'human';
          this.audio.playLiveGunshot(sawedBonus, hitHuman);
          this.triggerScreenFlash(hitHuman ? 'hit-blood' : 'muzzle');
        } else {
          this.audio.playBlankClick();
        }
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
        this.audio.setPanicHeartbeat(false);
        this.turnDock.classList.add('hidden');
        this.targetDock.classList.add('hidden');
        if (victory) this.audio.playVictory();
        else this.audio.playDefeat();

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

  private triggerScreenFlash(kind: 'muzzle' | 'hit-blood'): void {
    this.screenFlash.className = `screen-flash ${kind}`;
    setTimeout(() => {
      this.screenFlash.className = 'screen-flash';
    }, 150);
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
      this.hudYou.textContent = `HAND ${hs.total} · ${hearts}`;
      this.audio.setPanicHeartbeat(!human.eliminated && human.hp <= 1 && state.phase !== 'GAME_OVER');
    }

    // 0% bottom UI when it's NOT your active turn!
    const isHumanTurn =
      state.phase === 'PLAYER_TURN' &&
      state.players[state.currentTurnIndex]?.id === 'human' &&
      !human?.eliminated &&
      !human?.stood &&
      !human?.busted;

    this.turnDock.classList.toggle('hidden', !isHumanTurn);
    if (state.phase !== 'TARGET_SELECT') {
      this.targetDock.classList.add('hidden');
    }

    if (isHumanTurn && human) {
      const hs = calculateHandScore(human.cards);
      this.btnHit.textContent = `HIT (${hs.total})`;
      this.btnStand.textContent = 'STAND';

      // Render large, easy-to-tap item hardware buttons synced with 3D table items
      this.itemRow.innerHTML = '';
      const canUseMore = human.itemsUsedThisTurn < 2;
      human.inventory.forEach((itemId, idx) => {
        const meta = ITEM_CATALOG[itemId];
        const btn = document.createElement('button');
        btn.className = 'hw-btn item-btn';
        btn.style.borderColor = meta.color;
        btn.disabled = !canUseMore;
        btn.title = `${meta.name}: ${meta.description}`;
        btn.textContent = `${meta.icon} ${meta.shortCode}`;
        btn.addEventListener('click', () => {
          this.audio.resume();
          this.engine.useItem('human', idx);
        });
        this.itemRow.appendChild(btn);
      });
    }
  }

  destroy(): void {
    window.removeEventListener('keydown', this.handleKeyDown);
    for (const unsub of this.unsubs) unsub();
  }
}
