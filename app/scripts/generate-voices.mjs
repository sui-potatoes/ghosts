// Operative voice lines from ElevenLabs, written to `public/sounds` as
// `<phrase>-<sex>-<NN>.mp3` for `packages/engine/src/voice.ts`.
//
//   node scripts/generate-voices.mjs male-02 female-02
//   node scripts/generate-voices.mjs male-01 --only smoke,flashbang --dry-run
//
// Existing files are skipped, so each take is paid for once; pass --force to
// redo one. The key comes from ELEVENLABS_API_KEY or `.1lab` at the repo root.
// The 01 voices were made in the ElevenLabs app on 2026-10-19 with the same
// model and settings; their wording differs slightly from LINES below.
// `public/sounds/README.md` records what every file says; add new voices there.

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const SOUNDS = join(here, "../public/sounds");
const KEY_FILE = join(here, "../../.1lab");

/** Voice slots and the ElevenLabs voice behind each. */
const VOICES = {
    "male-01": { id: "IRHApOXLvnW57QJPQH2P", name: "Adam - American, Dark and Tough" },
    "female-01": { id: "wa4sQVgbDDzUDEzJwch3", name: "Eryn - Strong Female Military Commander" },
    "male-02": { id: "SOYHLrjzK2X1ezoPC6cr", name: "Harry - Fierce Warrior" },
    "female-02": { id: "EXAVITQu4vr4xnSDxMaL", name: "Sarah - Mature, Reassuring, Confident" },
};

/**
 * Every line by the game event it answers: file stem to spoken text; v4 reads
 * the bracketed delivery tags. The first block of each event is on disk for
 * all four voices; the rest are the variations still to record. A stem only
 * plays once it is also in `PHRASES` (`packages/engine/src/voice.ts`) and the
 * sound manifest (`packages/engine/src/audio/manifest.ts`); `flashbang`,
 * `smoke` and `reload` are not events there yet (both grenades share
 * `utility`, a reload is silent).
 */
const EVENTS = {
    select: {
        commander: "Commander?! Yes, Commander!",
        copy: "Copy!",

        ready: "Ready.",
        "go-ahead": "Go ahead.",
        "standing-by": "Standing by.",
        listening: "Listening.",
    },
    move: {
        onit: "On it!",

        moving: "Moving!",
        "on-my-way": "On my way.",
        relocating: "Relocating.",
    },
    cover: {
        "taking-cover": "Taking cover.",

        "in-cover": "In cover.",
        "getting-low": "Getting low.",
        "behind-cover": "Behind cover.",
    },
    fire: {
        "taking-the-shot": "Taking the shot!",

        firing: "Firing!",
        engaging: "Engaging!",
        "got-a-shot": "Got a shot.",
    },
    kill: {
        "target-neutralised": "Target neutralised.",

        "target-down": "Target down.",
        "hostile-down": "Hostile down.",
        "kill-confirmed": "Kill confirmed.",
        "one-less": "One less.",
    },
    // The frag.
    grenade: {
        "frag-out": "Frag out!",
        "fire-in-the-hole": "Fire in the hole!",

        "grenade-out": "Grenade out!",
        "heads-down": "Heads down!",
        "frag-going-in": "Frag, going in!",
    },
    flashbang: {
        "flash-out": "Flash out!",
        "flashbang-out": "Flashbang out!",
        "eyes-shut": "Eyes shut!",
    },
    smoke: {
        smoking: "[calm] Smoking...",
        "smoke-out": "Smoke out!",
        "popping-smoke": "Popping smoke!",
        "smoke-going-in": "Smoke, going in.",
    },
    hunker: {
        "understood-holding-corner": "Understood. Holding this corner!",

        "holding-here": "Holding here.",
        "digging-in": "Digging in.",
        "staying-low": "Staying low.",
    },
    overwatch: {
        "staying-on-target-firing": "Staying on target. Firing!",

        "on-overwatch": "On overwatch.",
        "watching-the-lane": "Watching the lane.",
        "got-it-covered": "I've got it covered.",
    },
    hit: {
        "panting-im-hit": "[panting] I'm hit!",

        "taking-fire": "[pained] Taking fire!",
        "agh-im-hit": "[grunts] Agh! I'm hit!",
        "still-up": "[strained] Still up!",
    },
    reload: {
        reloading: "Reloading!",
        "changing-mag": "Changing mag!",
        "fresh-mag": "Fresh mag in.",
    },
};

/** Phrase file stem to spoken text, every event's lines together. */
const LINES = Object.assign({}, ...Object.values(EVENTS));

const MODEL = "eleven_v4";
const SETTINGS = { stability: 0.5, similarity_boost: 0.75 };
const FORMAT = "mp3_44100_128";

function apiKey() {
    if (process.env.ELEVENLABS_API_KEY) return process.env.ELEVENLABS_API_KEY.trim();
    const line = readFileSync(KEY_FILE, "utf8")
        .split("\n")
        .find((l) => l.startsWith("ELEVENLABS_API_KEY="));
    if (!line) throw new Error(`No ELEVENLABS_API_KEY in the environment or ${KEY_FILE}`);
    return line
        .slice("ELEVENLABS_API_KEY=".length)
        .trim()
        .replace(/^["']|["']$/g, "");
}

/** One take. Network stalls are retried; an API refusal stops the run before more credits go. */
async function speak(key, voiceId, text) {
    const url = `https://api.elevenlabs.io/v1/text-to-speech/${voiceId}?output_format=${FORMAT}`;
    for (let attempt = 1; ; attempt++) {
        let response;
        try {
            response = await fetch(url, {
                method: "POST",
                headers: {
                    "xi-api-key": key,
                    "content-type": "application/json",
                    accept: "audio/mpeg",
                },
                body: JSON.stringify({ text, model_id: MODEL, voice_settings: SETTINGS }),
                signal: AbortSignal.timeout(120_000),
            });
        } catch (error) {
            if (attempt >= 8) throw error;
            console.warn(`  network: ${error.cause?.code ?? error.name}, retrying (${attempt})`);
            continue;
        }
        if (!response.ok) throw new Error(`HTTP ${response.status}: ${await response.text()}`);
        return Buffer.from(await response.arrayBuffer());
    }
}

const args = process.argv.slice(2);
const force = args.includes("--force");
const dry = args.includes("--dry-run");
// --only takes events or phrase stems, comma-separated: `--only smoke,flashbang,reloading`.
const onlyAt = args.indexOf("--only");
const only = onlyAt >= 0 ? (args[onlyAt + 1] ?? "").split(",").filter(Boolean) : [];
const slots = args.filter((a, i) => !a.startsWith("--") && (onlyAt < 0 || i !== onlyAt + 1));
const unknown = only.filter((o) => !EVENTS[o] && !LINES[o]);
if (!slots.length || slots.some((s) => !VOICES[s]) || unknown.length) {
    if (unknown.length) console.error(`unknown event or phrase: ${unknown.join(", ")}`);
    console.error(
        `usage: node scripts/generate-voices.mjs <${Object.keys(VOICES).join("|")}>... [--only event,phrase] [--dry-run] [--force]`,
    );
    process.exit(1);
}

const wanted = only.length
    ? Object.fromEntries(only.flatMap((o) => Object.entries(EVENTS[o] ?? { [o]: LINES[o] })))
    : LINES;

// A dry run reads no key and sends nothing: it lists the takes a real run would pay for.
const key = dry ? null : apiKey();
let takes = 0;
let characters = 0;
for (const slot of slots) {
    const voice = VOICES[slot];
    console.log(`${slot}: ${voice.name}`);
    for (const [phrase, text] of Object.entries(wanted)) {
        const file = join(SOUNDS, `${phrase}-${slot}.mp3`);
        if (existsSync(file) && !force) {
            if (!dry) console.log(`  skip ${phrase} (exists)`);
            continue;
        }
        takes++;
        characters += text.length;
        if (dry) {
            console.log(`  would record ${phrase}: ${JSON.stringify(text)}`);
            continue;
        }
        const audio = await speak(key, voice.id, text);
        writeFileSync(file, audio);
        console.log(
            `  ${phrase}: ${(audio.length / 1024).toFixed(1)} KiB  ${JSON.stringify(text)}`,
        );
    }
}
console.log(`${dry ? "would record" : "recorded"} ${takes} takes, ${characters} characters`);
