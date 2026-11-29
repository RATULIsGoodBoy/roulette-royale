import { AudioSynth } from '../audio/AudioSynth.ts';
import { calculateHandScore, GameEngine } from '../core/GameEngine.ts';
import { Persistence } from '../core/Persistence.ts';
import { ROUND_MODIFIERS, type GameStateDTO } from '../core/Types.ts';
import { BlackRoomScene3D } from '../scene/BlackRoomScene3D.ts';

export class HudController {
  private engine: GameEngine;
  private audio: AudioSynth;
  private scene3d: BlackRoomScene3D;
  private unsubs: (() => void)[] = [];

  private crtEnabled = true;
  private seatCount = 4;
  private startingHp = 3;
  private subTickerTimer: ReturnType<typeof setTimeout> | null = null;

  private screenFlash = document.getElementById('screen-flash')!;
  private hudRound = document.getElementById('hud-round')!;
  private hudShells = document.getElementById('hud-shells')!;
  private hudModifier = document.getElementById('hud-modifier')!;

  private btnCamera = document.getElementById('btn-camera') as HTMLButtonElement;
  private btnCrt = document.getElementById('btn-crt') as HTMLButtonElement;
  private btnMute = document.getElementById('btn-mute') as HTMLButtonElement;
  private btnExit = document.getElementById('btn-exit') as HTMLButtonElement;

  private liveTicker = document.getElementById('live-ticker')!;
  private subTicker = document.getElementById('sub-ticker')!;

  private lobbyDock = document.getElementById('lobby-dock')!;
  private btnSeats = document.getElementById('btn-seats') as HTMLButtonElement;
  private btnHp = document.getElementById('btn-hp') as HTMLButtonElement;
  private btnDeal = document.getElementById('btn-deal') as HTMLButtonElement;
  private btnResume = document.getElementById('btn-resume') as HTMLButtonElement;

  private turnDock = document.getElementById('turn-dock')!;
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
    this.lobbyDock.classList.add('hidden');
    this.hudShells.classList.remove('hidden');
    this.hudModifier.classList.remove('hidden');
    this.btnExit.classList.remove('hidden');
    this.engine.initGame({
      playerName: 'YOU',
      totalPlayers: this.seatCount,
      startingHp: this.startingHp,
    });
  }

  setHoverHint(text: string | null): void {
    if (!text) {
      if (!this.subTickerTimer) this.subTicker.classList.add('hidden');
      return;
    }
    this.subTicker.textContent = text;
    this.subTicker.classList.remove('hidden');
  }

  private showSubTicker(text: string, durationMs = 2800): void {
    this.subTicker.textContent = text;
    this.subTicker.classList.remove('hidden');
    if (this.subTickerTimer) clearTimeout(this.subTickerTimer);
    this.subTickerTimer = setTimeout(() => {
      this.subTickerTimer = null;
      this.subTicker.classList.add('hidden');
    }, durationMs);
  }

  private setTicker(text: string, tone: 'info' | 'danger' | 'accent' | 'success' | 'warn' = 'info'): void {
    this.liveTicker.textContent = text;
    this.liveTicker.className = `ticker-line ${tone}`;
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
    this.hudModifier.classList.add('hidden');
    this.btnExit.classList.add('hidden');
    this.hudRound.textContent = 'BLACK ROOM';
    this.lobbyDock.classList.remove('hidden');
    this.scene3d.setDealPlaqueText('BLACK ROOM v2.5', 'TAP HERE TO DEAL IN', true);
    this.setTicker('Tap the 3D Table Contract or DEAL IN below. Last survivor wins!', 'accent');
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
      this.lobbyDock.classList.add('hidden');
      this.hudShells.classList.remove('hidden');
      this.hudModifier.classList.remove('hidden');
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
      this.btnCamera.classList.toggle('active', mode === 'TACTICAL_TOP');
      this.btnCamera.textContent = mode === 'TACTICAL_TOP' ? 'TOP' : 'CAM';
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
        this.showSubTicker(
          isReload
            ? `AUTO-RELOAD: ${liveCount} LIVE · ${blankCount} BLANK loaded!`
            : `ROUND ${this.engine.round}: ${liveCount} LIVE · ${blankCount} BLANK shuffled into turret!`,
          2200,
        );
      }),
    );

    this.unsubs.push(
      this.engine.events.on('CARD_DEALT', () => {
        this.audio.playCardDeal();
      }),
    );

    this.unsubs.push(
      this.engine.events.on('ITEM_USED', ({ playerId, itemId, detail }) => {
        if (itemId === 'SAW') this.audio.playSawMetal();
        else if (itemId === 'BEER') this.audio.playBeerRack();
        else if (itemId === 'INVERTER') this.audio.playInverterZap();
        else if (itemId === 'MAGNIFIER') this.audio.playMagnifierHum();
        else if (itemId === 'PANIC_BUTTON') this.audio.playCylinderSpin();
        else this.audio.playHammerCock();

        if (playerId === 'human') {
          this.showSubTicker(detail, 3200);
        }
      }),
    );

    this.unsubs.push(
      this.engine.events.on('TARGET_SELECT_REQUIRED', ({ purpose, validTargetIds, canShootSelf }) => {
        this.targetDock.innerHTML = '';

        if (purpose === 'TURRET_FIRE' && canShootSelf) {
          const selfBtn = document.createElement('button');
          selfBtn.className = 'dock-pill gold';
          selfBtn.textContent = 'SHOOT SELF (+EXTRA SHOT)';
          selfBtn.addEventListener('click', () => this.engine.selectTarget('human'));
          this.targetDock.appendChild(selfBtn);
        }

        for (const id of validTargetIds) {
          const p = this.engine.getPlayerById(id);
          if (!p) continue;
          const btn = document.createElement('button');
          btn.className = 'dock-pill danger';
          btn.textContent = `${p.name.split(' ')[0]} (${p.hp}HP · ${calculateHandScore(p.cards).total})`;
          btn.addEventListener('click', () => this.engine.selectTarget(id));
          this.targetDock.appendChild(btn);
        }

        if (purpose === 'HANDCUFFS') {
          const cancel = document.createElement('button');
          cancel.className = 'dock-pill';
          cancel.textContent = 'CANCEL';
          cancel.addEventListener('click', () => this.engine.cancelTargetSelection());
          this.targetDock.appendChild(cancel);
        }

        this.targetDock.classList.remove('hidden');
        this.setTicker(
          purpose === 'HANDCUFFS'
            ? 'Tap an opponent in 3D to lock SHOCK CUFFS!'
            : 'YOU OWN THE TURRET! Tap an opponent in 3D, or tap SHOOT SELF for an Extra Shot!',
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
        this.showSubTicker(`${bot ? bot.name.split(' ')[0] : 'RIVAL'}: "${text}"`, 2500);
      }),
    );

    this.unsubs.push(
      this.engine.events.on('LOG_MESSAGE', ({ text, tone }) => {
        this.setTicker(text, tone);
      }),
    );

    this.unsubs.push(
      this.engine.events.on('GAME_OVER', ({ victory, reason, roundsSurvived }) => {
        this.audio.setPanicHeartbeat(false);
        this.turnDock.classList.add('hidden');
        this.targetDock.classList.add('hidden');
        if (victory) this.audio.playVictory();
        else this.audio.playDefeat();

        this.setTicker(
          `${victory ? '🏆 VICTORY' : '💀 ELIMINATED'} (R${roundsSurvived}) — ${reason}`,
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

    this.hudRound.textContent = `R${String(state.round).padStart(2, '0')}`;
    const live = state.shells.filter((s) => s === 'LIVE').length;
    const blank = state.shells.length - live;
    this.hudShells.textContent = `${live} LIVE · ${blank} BLANK`;
    this.hudModifier.textContent = ROUND_MODIFIERS[state.modifier].name;

    const human = state.players[0];
    if (human) {
      this.audio.setPanicHeartbeat(!human.eliminated && human.hp <= 1 && state.phase !== 'GAME_OVER');
    }

    // ZERO bottom UI when it's NOT the player's turn!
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

    if (isHumanTurn) {
      const hs = calculateHandScore(human.cards);
      this.btnHit.textContent = `HIT (${hs.total})`;
      this.btnStand.textContent = `STAND`;
    }
  }

  destroy(): void {
    window.removeEventListener('keydown', this.handleKeyDown);
    for (const unsub of this.unsubs) unsub();
  }
}
