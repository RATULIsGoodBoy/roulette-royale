import { AudioSynth } from './audio/AudioSynth.ts';
import { BotAI } from './core/BotAI.ts';
import { EventBus } from './core/EventBus.ts';
import { GameEngine } from './core/GameEngine.ts';
import { BlackRoomScene3D } from './scene/BlackRoomScene3D.ts';
import { HudController } from './ui/HudController.ts';

function bootstrap(): void {
  const root = document.getElementById('webgl-root');
  if (!root) {
    throw new Error('Missing #webgl-root mount node');
  }

  const events = new EventBus();
  const engine = new GameEngine(events);
  const audio = new AudioSynth();
  const botAI = new BotAI(engine);

  let hud: HudController | null = null;

  const scene3d = new BlackRoomScene3D(root, engine, {
    onClickDeal: () => {
      hud?.startMatch();
    },
    onClickHit: () => {
      audio.resume();
      engine.playerHit('human');
    },
    onClickStand: () => {
      audio.resume();
      engine.playerStand('human');
    },
    onClickItem: (itemIndex) => {
      audio.resume();
      engine.useItem('human', itemIndex);
    },
    onClickTarget: (playerId) => {
      audio.resume();
      engine.selectTarget(playerId);
    },
    onHoverHint: (hint) => {
      hud?.setHoverHint(hint);
    },
  });

  hud = new HudController(engine, audio, scene3d);

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) {
      audio.resume();
    }
  });

  window.addEventListener('beforeunload', () => {
    botAI.destroy();
    hud?.destroy();
    scene3d.destroy();
    engine.destroy();
    audio.destroy();
  });
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', bootstrap);
} else {
  bootstrap();
}
