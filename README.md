# BLACK ROOM v2.0 — Debt Collection (3D WebGL)

An underground **Casino Noir 3D WebGL survival game** fusing **Blackjack strategy** with **Buckshot Roulette** tension — built from scratch on a brand-new TypeScript + Three.js + GLSL Post-Processing + Deterministic FSM architecture.

## Highlights
- **True 3D WebGL Scene (`Three.js`):** Octagonal mahogany & dark-emerald casino table inside a concrete bunker with swinging overhead industrial spotlight (`PCFSoftShadowMap`), 260 floating atmospheric dust particles, animated 3D playing cards, interactive 3D props, and hooded opponent avatars with live 15 Hz ECG CRT vitals monitors.
- **Animated PBR Heavy Revolver:** Rotating 6-chamber fluted cylinder, cocking hammer, sawed-off barrel modification (`2x` damage + spark burst), flying ejected brass shell physics, volumetric muzzle flash, and live 3D target aiming.
- **Custom GLSL Post-Processing:** `EffectComposer` + `UnrealBloomPass` + custom CRT curvature / scanlines / chromatic aberration / recoil-trauma glitch shader.
- **Deterministic Game Engine (`src/core/`):** Leak-proof typed `EventBus`, auto-reloading chamber queue, **Math + RNG Bust Penalty** (`-1 HP` + mandatory Blind Fire), **Showdown Cascade** with interactive 3D targeting & lowest-scorer survival bonus (`-$5,000 Debt` + bonus item), **Sudden Death** duels, 8 tactical items, 4 psychological AI archetypes, and pure-DTO `localStorage` save/resume.
- **Procedural Web Audio Synthesizer (`src/audio/`):** Zero external audio files — real-time synthesized bunker drone, low-HP heartbeat, impulse reverb, layered live gunshots + tinnitus ring, blank dry-fire clicks, and item SFX.

## Controls
- **3D Scene Interaction:** Click directly on the **3D Card Shoe** (Hit), **3D Brass Bell** (Stand), **3D Table Item Totems**, or **3D Opponent Silhouettes** during Target Lock.
- **Keyboard Shortcuts:** `Space` / `H` = Hit · `S` = Stand · `1`–`4` = Tactical Items · `C` = Toggle Tactical Top-Down Camera · `M` = Mute · `?` = Field Manual.

## Development & Verification
```bash
npm install
npm run dev      # Start Vite dev server
npm run test     # Run Node core engine test suite
npm run build    # TypeScript strict check + Vite production bundle
```
