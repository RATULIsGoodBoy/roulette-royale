import { AudioSynth } from '../audio/AudioSynth.ts';
import { calculateHandScore, GameEngine } from '../core/GameEngine.ts';
import { Persistence } from '../core/Persistence.ts';
import { ITEM_CATALOG, type Card, type GameStateDTO, type Suit } from '../core/Types.ts';
import { BlackRoomScene3D } from '../scene/BlackRoomScene3D.ts';

function suitSymbol(suit: Suit): string {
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

export class HudController {
  private engine: GameEngine;
  private audio: AudioSynth;
  private scene3d: BlackRoomScene3D;
  private unsubs: (() => void)[] = [];

  private crtEnabled = true;
  private intelTimer: ReturnType<typeof setTimeout> | null = null;
  private dialogueTimer: ReturnType<typeof setTimeout> | null = null;
  private shellBannerTimer: ReturnType<typeof setTimeout> | null = null;

  // DOM References
  private hudTop = document.getElementById('hud-top')!;
  private hudCenter = document.getElementById('hud-center')!;
  private hudBottom = document.getElementById('hud-bottom')!;
  private combatFeed = document.getElementById('combat-feed')!;
  private screenFlash = document.getElementById('screen-flash')!;

  private hudRound = document.getElementById('hud-round')!;
  private hudDebt = document.getElementById('hud-debt')!;
  private hudShells = document.getElementById('hud-shells')!;
  private hudPhase = document.getElementById('hud-phase')!;

  private btnCamera = document.getElementById('btn-camera') as HTMLButtonElement;
  private btnCrt = document.getElementById('btn-crt') as HTMLButtonElement;
  private btnMute = document.getElementById('btn-mute') as HTMLButtonElement;
  private btnRules = document.getElementById('btn-rules') as HTMLButtonElement;
  private btnLobby = document.getElementById('btn-lobby') as HTMLButtonElement;

  private shellBanner = document.getElementById('shell-banner')!;
  private shellBannerTitle = document.getElementById('shell-banner-title')!;
  private shellIcons = document.getElementById('shell-icons')!;
  private shellBannerSub = document.getElementById('shell-banner-sub')!;

  private targetBanner = document.getElementById('target-banner')!;
  private targetBannerTitle = document.getElementById('target-banner-title')!;
  private targetBannerSub = document.getElementById('target-banner-sub')!;
  private targetButtons = document.getElementById('target-buttons')!;
  private btnCancelTarget = document.getElementById('btn-cancel-target') as HTMLButtonElement;

  private intelToast = document.getElementById('intel-toast')!;
  private botDialogue = document.getElementById('bot-dialogue')!;
  private hoverHint = document.getElementById('hover-hint')!;

  private hudPlayerName = document.getElementById('hud-player-name')!;
  private hudPlayerFlags = document.getElementById('hud-player-flags')!;
  private hudHpPips = document.getElementById('hud-hp-pips')!;
  private hudScore = document.getElementById('hud-score')!;
  private hudCards = document.getElementById('hud-cards')!;
  private hudItemsLeft = document.getElementById('hud-items-left')!;
  private hudInventory = document.getElementById('hud-inventory')!;
  private btnHit = document.getElementById('btn-hit') as HTMLButtonElement;
  private btnStand = document.getElementById('btn-stand') as HTMLButtonElement;

  private lobbyModal = document.getElementById('lobby-modal')!;
  private inputName = document.getElementById('input-name') as HTMLInputElement;
  private inputPlayers = document.getElementById('input-players') as HTMLSelectElement;
  private inputHp = document.getElementById('input-hp') as HTMLSelectElement;
  private inputDebt = document.getElementById('input-debt') as HTMLSelectElement;
  private careerBar = document.getElementById('career-bar')!;
  private btnEnter = document.getElementById('btn-enter') as HTMLButtonElement;
  private btnResume = document.getElementById('btn-resume') as HTMLButtonElement;

  private gameoverModal = document.getElementById('gameover-modal')!;
  private gameoverBadge = document.getElementById('gameover-badge')!;
  private gameoverTitle = document.getElementById('gameover-title')!;
  private gameoverReason = document.getElementById('gameover-reason')!;
  private gameoverStats = document.getElementById('gameover-stats')!;
  private btnPlayAgain = document.getElementById('btn-play-again') as HTMLButtonElement;
  private btnBackLobby = document.getElementById('btn-back-lobby') as HTMLButtonElement;

  private rulesModal = document.getElementById('rules-modal')!;
  private btnCloseRules = document.getElementById('btn-close-rules') as HTMLButtonElement;

  constructor(engine: GameEngine, audio: AudioSynth, scene3d: BlackRoomScene3D) {
    this.engine = engine;
    this.audio = audio;
    this.scene3d = scene3d;

    this.bindUiControls();
    this.bindEngineEvents();
    this.refreshLobbyCareer();
  }

  setHoverHint(text: string | null): void {
    if (!text) {
      this.hoverHint.classList.add('hidden');
      return;
    }
    this.hoverHint.textContent = text;
    this.hoverHint.classList.remove('hidden');
  }

  private showGameHud(): void {
    this.lobbyModal.classList.add('hidden');
    this.gameoverModal.classList.add('hidden');
    this.hudTop.classList.remove('hidden');
    this.hudCenter.classList.remove('hidden');
    this.hudBottom.classList.remove('hidden');
    this.combatFeed.classList.remove('hidden');
  }

  private showLobby(): void {
    this.engine.clearTimers();
    this.audio.setPanicHeartbeat(false);
    this.hudTop.classList.add('hidden');
    this.hudCenter.classList.add('hidden');
    this.hudBottom.classList.add('hidden');
    this.combatFeed.classList.add('hidden');
    this.gameoverModal.classList.add('hidden');
    this.lobbyModal.classList.remove('hidden');
    this.refreshLobbyCareer();
  }

  private refreshLobbyCareer(): void {
    const career = Persistence.loadCareer();
    this.careerBar.innerHTML = `
      <span>GAMES: <strong>${career.gamesPlayed}</strong></span>
      <span>WINS: <strong>${career.victories}</strong></span>
      <span>ROUNDS: <strong>${career.roundsSurvived}</strong></span>
      <span>CLEARED: <strong>$${career.totalDebtCleared.toLocaleString()}</strong></span>
    `;
    if (Persistence.hasSavedState()) {
      this.btnResume.classList.remove('hidden');
    } else {
      this.btnResume.classList.add('hidden');
    }
  }

  private startNewFromLobby(): void {
    this.audio.init();
    this.audio.resume();
    this.combatFeed.innerHTML = '';
    this.showGameHud();
    this.engine.initGame({
      playerName: this.inputName.value || 'RATUL',
      totalPlayers: Number.parseInt(this.inputPlayers.value, 10) || 4,
      startingHp: Number.parseInt(this.inputHp.value, 10) || 3,
      startingDebt: Number.parseInt(this.inputDebt.value, 10) || 100_000,
    });
  }

  private bindUiControls(): void {
    this.btnEnter.addEventListener('click', () => this.startNewFromLobby());

    this.btnResume.addEventListener('click', () => {
      const saved = Persistence.loadState();
      if (!saved) return;
      this.audio.init();
      this.audio.resume();
      this.combatFeed.innerHTML = '';
      this.showGameHud();
      this.engine.restoreFromDTO(saved);
    });

    this.btnPlayAgain.addEventListener('click', () => this.startNewFromLobby());
    this.btnBackLobby.addEventListener('click', () => this.showLobby());
    this.btnLobby.addEventListener('click', () => this.showLobby());

    this.btnHit.addEventListener('click', () => {
      this.audio.resume();
      this.engine.playerHit('human');
    });

    this.btnStand.addEventListener('click', () => {
      this.audio.resume();
      this.engine.playerStand('human');
    });

    this.btnCancelTarget.addEventListener('click', () => {
      this.engine.cancelTargetSelection();
    });

    this.btnCamera.addEventListener('click', () => {
      const mode = this.scene3d.toggleCameraView();
      this.btnCamera.classList.toggle('active', mode === 'TACTICAL_TOP');
      this.btnCamera.textContent = mode === 'TACTICAL_TOP' ? 'CAM: TOP' : 'CAM [C]';
    });

    this.btnCrt.addEventListener('click', () => {
      this.crtEnabled = !this.crtEnabled;
      this.scene3d.setCrtEnabled(this.crtEnabled);
      this.btnCrt.classList.toggle('active', this.crtEnabled);
      this.btnCrt.textContent = this.crtEnabled ? 'CRT: ON' : 'CRT: OFF';
    });

    this.btnMute.addEventListener('click', () => {
      const next = !this.audio.isMuted();
      this.audio.setMute(next);
      this.btnMute.textContent = next ? 'SFX: OFF' : 'SFX: ON';
      this.btnMute.classList.toggle('danger-outline', next);
    });

    this.btnRules.addEventListener('click', () => this.rulesModal.classList.remove('hidden'));
    this.btnCloseRules.addEventListener('click', () => this.rulesModal.classList.add('hidden'));

    window.addEventListener('keydown', this.handleKeyDown);
  }

  private handleKeyDown = (e: KeyboardEvent): void => {
    const tag = (e.target as HTMLElement | null)?.tagName;
    if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;

    if (e.key === 'Escape') {
      if (!this.rulesModal.classList.contains('hidden')) {
        this.rulesModal.classList.add('hidden');
        return;
      }
      this.engine.cancelTargetSelection();
      return;
    }

    if (e.key === '?' || (e.shiftKey && e.key === '/')) {
      this.rulesModal.classList.toggle('hidden');
      return;
    }

    if (this.lobbyModal && !this.lobbyModal.classList.contains('hidden')) return;
    if (!this.gameoverModal.classList.contains('hidden')) return;

    const k = e.key.toLowerCase();
    if (k === 'c') {
      this.btnCamera.click();
    } else if (k === 'm') {
      this.btnMute.click();
    } else if (k === ' ' || k === 'h') {
      e.preventDefault();
      if (!this.btnHit.disabled) this.engine.playerHit('human');
    } else if (k === 's') {
      if (!this.btnStand.disabled) this.engine.playerStand('human');
    } else if (k === '1' || k === '2' || k === '3' || k === '4') {
      const idx = Number.parseInt(k, 10) - 1;
      this.engine.useItem('human', idx);
    }
  };

  private bindEngineEvents(): void {
    this.unsubs.push(
      this.engine.events.on('STATE_UPDATED', ({ state }) => {
        this.renderHud(state);
      }),
    );

    this.unsubs.push(
      this.engine.events.on('SHELL_BATCH_REVEALED', ({ batch, liveCount, blankCount, isReload }) => {
        this.audio.playShellLoad();
        this.audio.playCylinderSpin();
        this.shellBannerTitle.textContent = isReload ? 'CHAMBER AUTO-RELOAD' : `ROUND ${this.engine.round} — SHELL LOAD`;
        this.shellBannerSub.textContent = `${liveCount} LIVE · ${blankCount} BLANK — Shuffled into the 6-chamber cylinder`;

        const sorted = [...batch].sort((a, b) => (a === b ? 0 : a === 'LIVE' ? -1 : 1));
        this.shellIcons.innerHTML = sorted
          .map((s) => `<span class="shell-chip ${s === 'LIVE' ? 'live' : 'blank'}">${s}</span>`)
          .join('');

        this.shellBanner.classList.remove('hidden');
        if (this.shellBannerTimer) clearTimeout(this.shellBannerTimer);
        this.shellBannerTimer = setTimeout(() => {
          this.shellBanner.classList.add('hidden');
        }, 2300);
      }),
    );

    this.unsubs.push(
      this.engine.events.on('CARD_DEALT', () => {
        this.audio.playCardDeal();
      }),
    );

    this.unsubs.push(
      this.engine.events.on('ITEM_USED', ({ playerId, itemId, detail }) => {
        if (itemId === 'CYLINDER_SPIN') this.audio.playCylinderSpin();
        else if (itemId === 'SAW') this.audio.playSawMetal();
        else if (itemId === 'BEER') this.audio.playBeerRack();
        else if (itemId === 'INVERTER') this.audio.playInverterZap();
        else if (itemId === 'MAGNIFIER' || itemId === 'BURNER_PHONE') this.audio.playMagnifierHum();
        else this.audio.playHammerCock();

        if (playerId === 'human' && (itemId === 'MAGNIFIER' || itemId === 'BURNER_PHONE')) {
          this.showIntelToast(detail);
        }
      }),
    );

    this.unsubs.push(
      this.engine.events.on('TARGET_SELECT_REQUIRED', ({ purpose, validTargetIds }) => {
        this.targetBannerTitle.textContent =
          purpose === 'HANDCUFFS' ? 'SELECT OPPONENT TO HANDCUFF' : 'SHOWDOWN — AIM & FIRE';
        this.targetBannerSub.textContent =
          'Click an opponent silhouette directly in the 3D scene or pick below:';
        this.btnCancelTarget.classList.toggle('hidden', purpose !== 'HANDCUFFS');

        this.targetButtons.innerHTML = '';
        for (const id of validTargetIds) {
          const p = this.engine.getPlayerById(id);
          if (!p) continue;
          const btn = document.createElement('button');
          btn.className = 'target-btn';
          btn.textContent = `${p.name} (HP ${p.hp}/${p.maxHp} · PTS ${calculateHandScore(p.cards).total})`;
          btn.addEventListener('click', () => this.engine.selectTarget(id));
          this.targetButtons.appendChild(btn);
        }
        this.targetBanner.classList.remove('hidden');
      }),
    );

    this.unsubs.push(
      this.engine.events.on('REVOLVER_AIMING', () => {
        this.targetBanner.classList.add('hidden');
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
        this.botDialogue.textContent = `${bot ? bot.name.split(' ')[0] : 'BOT'}: "${text}"`;
        this.botDialogue.classList.remove('hidden');
        if (this.dialogueTimer) clearTimeout(this.dialogueTimer);
        this.dialogueTimer = setTimeout(() => {
          this.botDialogue.classList.add('hidden');
        }, 2600);
      }),
    );

    this.unsubs.push(
      this.engine.events.on('LOG_MESSAGE', ({ text, tone }) => {
        const line = document.createElement('div');
        line.className = `feed-line ${tone}`;
        line.textContent = text;
        this.combatFeed.prepend(line);
        while (this.combatFeed.children.length > 14) {
          this.combatFeed.lastElementChild?.remove();
        }
      }),
    );

    this.unsubs.push(
      this.engine.events.on('GAME_OVER', ({ victory, reason, finalDebt, roundsSurvived, winnerName }) => {
        this.audio.setPanicHeartbeat(false);
        this.targetBanner.classList.add('hidden');
        if (victory) this.audio.playVictory();
        else this.audio.playDefeat();

        this.gameoverBadge.textContent = victory ? 'CONTRACT FULFILLED' : 'CONTRACT TERMINATED';
        this.gameoverTitle.textContent = victory ? 'DEBT CLEARED' : 'FLATLINED';
        this.gameoverReason.textContent = reason;
        this.gameoverStats.innerHTML = `
          <span>WINNER: <strong>${winnerName}</strong></span>
          <span>ROUNDS: <strong>${roundsSurvived}</strong></span>
          <span>FINAL DEBT: <strong>$${finalDebt.toLocaleString()}</strong></span>
        `;
        this.gameoverModal.classList.remove('hidden');
      }),
    );
  }

  private showIntelToast(text: string): void {
    this.intelToast.textContent = text;
    this.intelToast.classList.remove('hidden');
    if (this.intelTimer) clearTimeout(this.intelTimer);
    this.intelTimer = setTimeout(() => {
      this.intelToast.classList.add('hidden');
    }, 3600);
  }

  private triggerScreenFlash(kind: 'muzzle' | 'hit-blood'): void {
    this.screenFlash.className = `screen-flash ${kind}`;
    setTimeout(() => {
      this.screenFlash.className = 'screen-flash';
    }, 150);
  }

  private renderHud(state: GameStateDTO): void {
    this.hudRound.textContent = String(state.round).padStart(2, '0');
    this.hudDebt.textContent = `$${state.debt.toLocaleString()}`;

    const live = state.shells.filter((s) => s === 'LIVE').length;
    const blank = state.shells.length - live;
    this.hudShells.textContent = `${live} LIVE · ${blank} BLANK`;
    this.hudPhase.textContent = state.phase.replace('_', ' ');

    if (state.phase !== 'TARGET_SELECT') {
      this.targetBanner.classList.add('hidden');
    }

    const human = state.players[0];
    if (!human) return;

    this.audio.setPanicHeartbeat(!human.eliminated && human.hp <= 1 && state.phase !== 'GAME_OVER');

    this.hudPlayerName.textContent = human.name;

    // Flags
    const flags: string[] = [];
    if (human.armor) flags.push('🛡 KEVLAR');
    if (human.sawed) flags.push('🪚 2X SAW');
    if (human.handcuffed) flags.push('⛓ CUFFED');
    if (human.knownCurrentShell) flags.push(`CHAMBER: ${human.knownCurrentShell}`);
    if (human.knownFutureShell) {
      flags.push(`#${human.knownFutureShell.positionOneBased}: ${human.knownFutureShell.shell}`);
    }
    this.hudPlayerFlags.innerHTML = flags.map((f) => `<span class="flag-pill">${f}</span>`).join('');

    // HP Pips
    this.hudHpPips.innerHTML = '';
    for (let i = 0; i < human.maxHp; i += 1) {
      const pip = document.createElement('div');
      const filled = i < human.hp && !human.eliminated;
      pip.className = `hp-pip ${filled ? (human.hp <= 1 ? 'panic' : 'alive') : ''}`;
      this.hudHpPips.appendChild(pip);
    }

    // Score & Mini Cards
    const score = calculateHandScore(human.cards);
    this.hudScore.textContent = score.isBlackjack
      ? '21 ★'
      : score.isSoft
        ? `${score.total} (S)`
        : `${score.total}`;

    this.hudCards.innerHTML = human.cards
      .map((c: Card) => {
        const isRed = c.suit === 'H' || c.suit === 'D';
        return `<span class="mini-card ${isRed ? 'red' : ''}">${c.rank}${suitSymbol(c.suit)}</span>`;
      })
      .join('');

    // Turn Permissions
    const isHumanTurn =
      state.phase === 'PLAYER_TURN' &&
      state.players[state.currentTurnIndex]?.id === 'human' &&
      !human.eliminated &&
      !human.stood &&
      !human.busted;

    this.btnHit.disabled = !isHumanTurn;
    this.btnStand.disabled = !isHumanTurn;

    const itemsLeft = Math.max(0, 2 - human.itemsUsedThisTurn);
    this.hudItemsLeft.textContent = `${itemsLeft}/2 LEFT`;

    // Inventory Slots (4 fixed slots)
    this.hudInventory.innerHTML = '';
    for (let i = 0; i < 4; i += 1) {
      const itemId = human.inventory[i];
      const btn = document.createElement('button');
      if (!itemId) {
        btn.className = 'item-slot empty';
        btn.disabled = true;
        btn.innerHTML = `<span class="item-icon">·</span><span class="item-code">EMPTY</span><span class="item-hotkey">[${i + 1}]</span>`;
      } else {
        const meta = ITEM_CATALOG[itemId];
        btn.className = 'item-slot';
        btn.disabled = !isHumanTurn || itemsLeft <= 0;
        btn.title = `${meta.name}: ${meta.description}`;
        btn.innerHTML = `
          <span class="item-icon">${meta.icon}</span>
          <span class="item-code" style="color:${meta.color}">${meta.shortCode}</span>
          <span class="item-hotkey">[${i + 1}]</span>
        `;
        btn.addEventListener('click', () => {
          this.audio.resume();
          this.engine.useItem('human', i);
        });
      }
      this.hudInventory.appendChild(btn);
    }
  }

  destroy(): void {
    window.removeEventListener('keydown', this.handleKeyDown);
    for (const unsub of this.unsubs) unsub();
  }
}
