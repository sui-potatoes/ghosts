// Copyright (c) Sui Potatoes
// SPDX-License-Identifier: MIT

/**
 * The preset step of Ranked: before the builder, the player picks a whole
 * squad to start from (`squads.ts`): large cards with the name, how it plays,
 * the units at a glance and the cost against the budget. Picking one fills the
 * squad and opens the builder, where every unit stays editable. Shown the first
 * time and whenever no squad is remembered for the size; the builder's
 * "Squad presets" row brings it back, and then Back returns to the squad.
 */

import { useEffect, useLayoutEffect, useMemo } from "react";

import {
    Credits,
    creditsText,
    InlineCommands,
    useFocusable,
    useFocusState,
    type Command,
} from "../../../ui";
import { presetOf as unitPresetOf, priceOf, type Loadout, type Mode } from "../economy";
import { emptySaved, gearText, parseSaved, serializeSaved, STORE_KEY } from "./model";
import { presetCards, type PresetCard } from "./squads";
import "./preset-step.css";

const GROUP = "rk-presets";

/** Whether the device remembers a ranked squad for this size (the builder's own key). */
export function rememberedSquad(mode: Mode): boolean {
    try {
        return !!parseSaved(localStorage.getItem(STORE_KEY)).squads[mode];
    } catch {
        return false;
    }
}

/** Put a preset's units on the stands for this size: the builder reads them when it opens. */
export function rememberSquad(mode: Mode, units: Loadout[]) {
    try {
        const saved = parseSaved(localStorage.getItem(STORE_KEY));
        localStorage.setItem(
            STORE_KEY,
            serializeSaved({ ...emptySaved(), squads: { ...saved.squads, [mode]: units } }),
        );
    } catch {
        // Storage may be unavailable: the builder starts from the Balanced preset.
    }
}
export const presetCardId = (id: string) => `rk-preset-${id}`;

type Props = {
    rating: number;
    mode: Mode;
    budget: number;
    tierName: string;
    /** Fill the squad with these units and open the builder. */
    onPick: (units: Loadout[]) => void;
    /** Back to the squad without changing it; absent on a first visit. */
    onBack?: () => void;
};

export function PresetStep({ rating, mode, budget, tierName, onPick, onBack }: Props) {
    const store = useFocusState();
    const cards = useMemo(() => presetCards(rating, mode, budget), [rating, mode, budget]);
    const first = cards.find((c) => !c.locked) ?? cards[0];
    useLayoutEffect(() => {
        if (first) store.focus(presetCardId(first.preset.id), false);
        // Once, on arrival.
    }, [store]);

    const back: Command | undefined = onBack && { action: "back", label: "Squad", run: onBack };
    return (
        <div className="grk-presets">
            <header className="grk-presets-head">
                <span className="gui-stage-eyebrow">
                    Ranked {mode} · {tierName}
                </span>
                <h2 className="grk-presets-title">Choose a starting squad</h2>
                <p className="grk-presets-sub">
                    <Credits amount={budget} /> to spend. Every unit stays editable after you pick
                </p>
            </header>
            <div className="grk-presets-grid" data-count={cards.length}>
                {cards.map((card, i) => (
                    <PresetCardView
                        key={card.preset.id}
                        card={card}
                        index={i}
                        budget={budget}
                        instant={!onBack}
                        back={back}
                        onPick={() => onPick(card.units.map((u) => ({ ...u })))}
                    />
                ))}
            </div>
        </div>
    );
}

function PresetCardView({
    card,
    index,
    budget,
    instant,
    back,
    onPick,
}: {
    card: PresetCard;
    index: number;
    budget: number;
    instant: boolean;
    back?: Command;
    onPick: () => void;
}) {
    const { preset, units, cost, left, locked } = card;
    const id = presetCardId(preset.id);
    const roster = units.map((u) => unitPresetOf(u.preset)?.name ?? u.preset).join(" · ");
    const leftText = left === null || left === 0 ? "the whole budget" : `${creditsText(left)} left`;
    const { props, focused, inline, armedCommand } = useFocusable<HTMLButtonElement>({
        id,
        group: GROUP,
        title: `${preset.name} · ${creditsText(cost)}`,
        hint: locked ?? `${roster} · ${leftText}`,
        instant: instant && !locked,
        commands: [
            {
                action: "confirm",
                label: "Use squad",
                short: "Use",
                tone: "primary",
                deny: locked,
                run: onPick,
            },
            ...(back ? [back] : []),
        ],
    });
    // On a phone the cards scroll: the one under the cursor is kept in view.
    useEffect(() => {
        if (focused) props.ref.current?.scrollIntoView?.({ block: "nearest" });
    }, [focused]);
    const pct = budget > 0 ? Math.min(100, (cost / budget) * 100) : 0;
    return (
        <button
            type="button"
            tabIndex={-1}
            className="grk-preset"
            data-locked={locked ? "" : undefined}
            {...props}
        >
            <span className="grk-preset-head">
                <span className="grk-preset-index">{String(index + 1).padStart(2, "0")}</span>
                <span className="grk-preset-name">{preset.name}</span>
                <span className="grk-preset-cost">
                    <Credits amount={cost} />
                </span>
            </span>
            <span className="grk-preset-text">{preset.description}</span>
            {locked ? (
                <span className="grk-preset-lock">
                    <i className="gui-lock" aria-hidden />
                    {locked}
                </span>
            ) : (
                <span className="grk-preset-units">
                    {units.map((unit, i) => (
                        <span key={i} className="grk-preset-unit">
                            <span className="grk-preset-type">
                                {unitPresetOf(unit.preset)?.name ?? unit.preset}
                            </span>
                            <span className="grk-preset-price">
                                <Credits amount={priceOf(unit)} />
                            </span>
                            <span className="grk-preset-gear">{gearText(unit)}</span>
                        </span>
                    ))}
                </span>
            )}
            <span className="grk-preset-foot">
                <span className="grk-preset-bar" aria-hidden>
                    <i style={{ width: `${pct}%` }} />
                </span>
                <span className="grk-preset-spend">
                    <Credits amount={cost} /> of <Credits amount={budget} />
                    {left !== null && left > 0 && (
                        <>
                            {" · "}
                            <Credits amount={left} /> left
                        </>
                    )}
                </span>
            </span>
            {inline && <InlineCommands armed={armedCommand} />}
        </button>
    );
}
