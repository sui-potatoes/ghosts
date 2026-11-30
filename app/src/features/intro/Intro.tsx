// Copyright (c) Sui Potatoes
// SPDX-License-Identifier: MIT

/**
 * The first-visit intros (`intros.ts`), over a menu screen until accepted. A
 * `FocusRoot` of its own like the shell's other dialogs: it takes every input
 * while up, the screen behind holds still. On a first visit Back and a press
 * on the dimmed screen do nothing; only its one command closes it. Opened
 * again from a screen's Help, Back closes it too. One at a time (`model.ts`).
 * Mount once in the shell.
 */

import { useRef } from "react";

import {
    CommandHint,
    FocusCommandBar,
    FocusCursor,
    FocusRoot,
    useFocusable,
    useFocusStore,
    useGlyphSet,
    type Command,
} from "../../ui";
import "../dialogs/dialogs.css";
import "./intro.css";
import { INTROS, type Intro } from "./intros";
import { acceptIntro, closeIntro, useShownIntro } from "./store";

// Refused: Escape and the pad's B knock instead of closing.
const STAY: Command = { action: "back", label: "Back", deny: "Choose how to continue" };
// Asked for again: Back puts it away.
const CLOSE: Command = { action: "back", label: "Close", run: closeIntro };

export function IntroHost() {
    const shown = useShownIntro();
    if (!shown) return null;
    const back = shown.again ? CLOSE : STAY;
    // Keyed: the next intro is a fresh dialog, not the same one re-worded.
    return (
        <FocusRoot key={`${shown.id}:${shown.again}`} back={back} pinned>
            <Frame intro={INTROS[shown.id]} again={shown.again} back={back} />
        </FocusRoot>
    );
}

function Frame({ intro, again, back }: { intro: Intro; again: boolean; back: Command }) {
    const glyphs = useGlyphSet();
    const store = useFocusStore();
    const root = useRef<HTMLElement | null>(null);
    const commands: Command[] = [
        {
            action: "confirm",
            // The welcome's Enter is for the way in; asked for again, it only continues.
            label: again ? "Continue" : intro.command,
            tone: "primary",
            run: () => acceptIntro(intro.id),
        },
        back,
    ];
    const { props } = useFocusable<HTMLDivElement>({
        id: `intro-${intro.id}`,
        group: "intro",
        title: intro.title,
        commands,
    });
    return (
        <main
            ref={root}
            className="gui ui-zoom gui-dialog gui-intro"
            data-again={again ? "" : undefined}
        >
            {/* The block floats over the first row; the command bar takes the second. */}
            <div />
            <div className="gui-prompt-wrap">
                <div
                    role="alertdialog"
                    aria-modal="true"
                    aria-label={intro.title}
                    className="gui-prompt"
                    data-shots={intro.shots ? "" : undefined}
                    {...props}
                    // The block answers clicks through its command line only.
                    onClick={undefined}
                >
                    <div className="gui-intro-body">
                        <h2 className="gui-prompt-title">{intro.title}</h2>
                        <p className="gui-prompt-body">{intro.lead}</p>
                        {intro.shots && (
                            <div className="gui-intro-shots">
                                {intro.shots.map((shot) => (
                                    <figure key={shot.src} className="gui-intro-shot">
                                        <img
                                            src={shot.src}
                                            alt={shot.alt}
                                            width={1280}
                                            height={720}
                                            decoding="async"
                                            draggable={false}
                                        />
                                        <figcaption>
                                            <span>{shot.label}</span>
                                            {shot.line}
                                        </figcaption>
                                    </figure>
                                ))}
                            </div>
                        )}
                        {intro.list.length > 0 && (
                            <dl className="gui-intro-list">
                                {intro.list.map(([label, line]) => (
                                    <div key={label}>
                                        <dt>{label}</dt>
                                        <dd>{line}</dd>
                                    </div>
                                ))}
                            </dl>
                        )}
                    </div>
                    <div className="gui-prompt-commands">
                        {commands
                            .filter((c) => c.action !== "back")
                            .map((command) => (
                                <CommandHint
                                    key={command.action}
                                    command={command}
                                    glyphs={glyphs}
                                    pressed={
                                        store.pulse?.kind === "press" &&
                                        store.pulse.action === command.action
                                    }
                                    onRun={(c) => store.run(c)}
                                />
                            ))}
                    </div>
                </div>
            </div>
            <FocusCommandBar glyphs={glyphs} />
            <FocusCursor root={root} />
        </main>
    );
}
