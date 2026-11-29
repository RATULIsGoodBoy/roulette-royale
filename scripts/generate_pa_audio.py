#!/usr/bin/env python3
"""Pre-generates static British Female Airport/Train-Station PA voice clips (.mp3)
for BLACK ROOM v3.1 into public/audio/pa/.

Primary voice: Google Translate British Female neural voice (tl=en-GB) -> compact 48k MP3.
Fallback voice: espeak-ng (en-gb-x-rp+f3) if offline.
"""

import concurrent.futures
import json
import shutil
import subprocess
import sys
import tempfile
import urllib.parse
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT_DIR = ROOT / "public" / "audio" / "pa"

PLAYERS = [
    ("human", "Operator", "themselves"),
    ("bot-1", "Viktor", "himself"),
    ("bot-2", "Sora", "herself"),
    ("bot-3", "Marek", "himself"),
    ("bot-4", "Vega", "himself"),
    ("bot-5", "Kain", "himself"),
]


def build_phrases() -> dict[str, str]:
    phrases: dict[str, str] = {
        "round_start": "Attention at the table. New round initiated. Cards dealt.",
        "win_none": "All subjects busted. Center turret resetting.",
        "outcome_live": "Live cartridge discharged. Direct hit.",
        "outcome_live_2x": "Overcharged live cartridge discharged. Heavy impact.",
        "outcome_shield": "Live round deflected by riot shield. Zero damage.",
        "outcome_blank": "Blank cartridge. Chamber click.",
        "outcome_self_blank": "Blank self-test survived. Extra shot authorized.",
        "outcome_reflect": "Uno-reverse magnet engaged. Turret reflected back at shooter.",
        "match_victory": "Final announcement. All rival subjects eliminated. Operator is victorious.",
        "match_defeat": "Final announcement. Operator has been eliminated. Session terminated.",
        "item_MAGNIFIER": "Chamber inspection active.",
        "item_INVERTER": "Chamber polarity inverted.",
        "item_SAW": "Warning. Turret barrel overcharged for double damage.",
        "item_BEER": "Cartridge manually ejected from chamber.",
        "item_HANDCUFFS": "Subject restrained with shock handcuffs.",
        "item_KEVLAR": "Riot armor shield deployed.",
        "item_REVERSE_MAGNET": "Uno-reverse magnet armed on rail.",
        "item_FAKE_PAINT": "Decoy shell paint applied.",
        "item_RIGGED_DICE": "Loaded fate dice rolled.",
        "item_PANIC_BUTTON": "Alert. Chaos panic button triggered.",
    }

    for pid, name, _ in PLAYERS:
        phrases[f"bust_{pid}"] = f"Attention. {name} has busted over twenty-one."
        phrases[f"win_{pid}"] = f"Hand complete. {name} takes control of the center turret."
        phrases[f"elim_{pid}"] = f"Alert. {name} has been eliminated from the table."

    for s_id, s_name, s_reflexive in PLAYERS:
        for t_id, t_name, _ in PLAYERS:
            key = f"aim_{s_id}__{t_id}"
            if s_id == t_id:
                phrases[key] = f"{s_name} aims the turret at {s_reflexive}."
            else:
                phrases[key] = f"{s_name} aims at {t_name}."

    return phrases


def transcode_to_compact_mp3(src_path: Path, dst_path: Path) -> None:
    subprocess.run(
        [
            "ffmpeg",
            "-y",
            "-loglevel",
            "error",
            "-i",
            str(src_path),
            "-ac",
            "1",
            "-ar",
            "24000",
            "-b:a",
            "48k",
            "-af",
            "silenceremove=start_periods=1:start_silence=0.04:start_threshold=-45dB,loudnorm=I=-16:TP=-1.5:LRA=11",
            str(dst_path),
        ],
        check=True,
    )


def generate_one_gtts(key: str, text: str, out_path: Path, tmp_dir: Path) -> None:
    qs = urllib.parse.urlencode({"ie": "UTF-8", "q": text, "tl": "en-GB", "client": "tw-ob"})
    url = f"https://translate.google.com/translate_tts?{qs}"
    req = urllib.request.Request(
        url,
        headers={
            "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/126.0.0.0 Safari/537.36",
            "Referer": "https://translate.google.com/",
        },
    )
    raw_mp3 = tmp_dir / f"{key}.raw.mp3"
    with urllib.request.urlopen(req, timeout=15) as resp:
        data = resp.read()
        if len(data) < 400:
            raise RuntimeError(f"Empty TTS payload for {key}")
        raw_mp3.write_bytes(data)
    transcode_to_compact_mp3(raw_mp3, out_path)
    raw_mp3.unlink(missing_ok=True)


def generate_one_espeak(key: str, text: str, out_path: Path, tmp_dir: Path) -> None:
    raw_wav = tmp_dir / f"{key}.wav"
    subprocess.run(
        ["espeak-ng", "-v", "en-gb-x-rp+f3", "-s", "158", "-p", "58", "-w", str(raw_wav), text],
        check=True,
    )
    transcode_to_compact_mp3(raw_wav, out_path)
    raw_wav.unlink(missing_ok=True)


def main() -> int:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    phrases = build_phrases()
    tmp_dir = Path(tempfile.mkdtemp(prefix="blackroom_pa_"))

    engine_used = "gtts-en-GB"
    voice_label = "Google British Female (en-GB)"
    try:
        # Probe first clip
        first_key = "round_start"
        generate_one_gtts(first_key, phrases[first_key], OUT_DIR / f"{first_key}.mp3", tmp_dir)
        remaining = [(k, t) for k, t in phrases.items() if k != first_key]
        with concurrent.futures.ThreadPoolExecutor(max_workers=6) as pool:
            futs = [
                pool.submit(generate_one_gtts, k, t, OUT_DIR / f"{k}.mp3", tmp_dir)
                for k, t in remaining
            ]
            for f in futs:
                f.result()
    except Exception as exc:
        print(f"gtts unavailable ({exc}); falling back to local espeak-ng female voice...", file=sys.stderr)
        engine_used = "espeak-ng-f3"
        voice_label = "espeak-ng en-gb-x-rp+f3"
        with concurrent.futures.ThreadPoolExecutor(max_workers=4) as pool:
            futs = [
                pool.submit(generate_one_espeak, k, t, OUT_DIR / f"{k}.mp3", tmp_dir)
                for k, t in phrases.items()
            ]
            for f in futs:
                f.result()

    manifest = {
        "engine": engine_used,
        "voice": voice_label,
        "count": len(phrases),
        "clips": sorted(phrases.keys()),
    }
    (OUT_DIR / "manifest.json").write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    shutil.rmtree(tmp_dir, ignore_errors=True)
    total_kb = sum(p.stat().st_size for p in OUT_DIR.glob("*.mp3")) / 1024.0
    print(f"Generated {len(phrases)} PA clips ({total_kb:.1f} KB) using {voice_label} into {OUT_DIR}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
