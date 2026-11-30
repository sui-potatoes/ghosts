// Copyright (c) Sui Potatoes
// SPDX-License-Identifier: MIT

/**
 * Ranked's first screen: choose the size and the squad to start from, before
 * the builder. Its own screen under the Ranked section (breadcrumb step,
 * command bar, Back), laid out as the builder is (its `grk-builder` grid,
 * stage and panel), so opening the builder next moves nothing. On the left
 * the focused choice on the podium stage, with its profile in the console's
 * status strip over it (`StatusStrip`: range, armor, utility, pace, status);
 * on the right the builder's size rows and the choices as standard rows. The
 * squad the device remembers for the size comes first ("Your squad"), then
 * the squad presets (`squads.ts`, worked out by `pick.ts`). Picking a preset
 * puts it on the stands; either way the builder opens next. Phones and short
 * screens get the strip and the rows, no stage.
 */

import { useEffect, useLayoutEffect, useMemo, useState, type ReactNode } from "react";

import {
    ActionRow,
    Credits,
    Eyebrow,
    FocusCommandBar,
    FocusRoot,
    List,
    ListRow,
    Panel,
    ScreenFrame,
    useFocusState,
    useGlyphSet,
    type Command,
} from "../../../ui";
import { StatusStrip, type Readout } from "../../missions";
import type { Anchor } from "../../squad-view/podium-scene";
import { PodiumCanvas, podiumBox } from "../../squad-view/podiums";
import { presetOf, priceOf, sizeOpen, squadSize, type Loadout, type Mode } from "../economy";
import { standFigures, unitNumber } from "./figures";
import { cr, emptySaved, parseSaved, serializeSaved, SIZES, STORE_KEY, type Stand } from "./model";
import { firstChoice, pickChoices, PROFILE, rememberedFor, type PickChoice } from "./pick";
import { hashText } from "./presets";
import { useStill, webglAvailable } from "./SquadBuilder";
import "./ranked.css";
import "./squad-pick.css";

const GROUP = "rk-pick";
export const choiceId = (id: string) => `rk-pick-${id}`;
const sizeId = (mode: Mode) => `rk-pick-size-${mode}`;
const USE_ID = "rk-pick-use";

/* === What the device remembers ======================================== */

function readSaved(): string | null {
    try {
        return localStorage.getItem(STORE_KEY);
    } catch {
        return null;
    }
}

/** Whether the device remembers a ranked squad for this size (the builder's own key). */
export function rememberedSquad(mode: Mode): boolean {
    return !!parseSaved(readSaved()).squads[mode];
}

/** Put a squad on the stands for this size: the builder reads it when it opens. */
export function rememberSquad(mode: Mode, units: Loadout[]) {
    try {
        const saved = parseSaved(readSaved());
        localStorage.setItem(
            STORE_KEY,
            serializeSaved({ ...emptySaved(), squads: { ...saved.squads, [mode]: units } }),
        );
    } catch {
        // Storage may be unavailable: the builder starts from the Balanced preset.
    }
}

/* === The screen ======================================================= */

type Props = {
    rating: number;
    mode: Mode;
    /** The tier's budget per size. */
    budgets: Record<Mode, number>;
    tierName: string;
    /** The Play header, as the other Ranked screens draw it. */
    location: string[];
    tabs?: ReactNode;
    onTab?: (step: 1 | -1) => void;
    status?: ReactNode;
    /** Back: the menu on arrival, the builder when it opened this screen. */
    back: Command;
    onMode: (mode: Mode) => void;
    /** A preset: fill the squad with these units and open the builder. */
    onPick: (units: Loadout[]) => void;
    /** The remembered squad: open the builder as it is. */
    onKeep: () => void;
    /** Opened from the builder: picking a preset replaces the squad there. */
    fromBuilder: boolean;
};

export function SquadPick(props: Props) {
    const glyphs = useGlyphSet();
    return (
        <FocusRoot back={props.back} onTab={props.onTab}>
            <ScreenFrame
                location={[...props.location, "Starting squad"]}
                onLocation={() => props.back.run?.()}
                tabs={props.tabs}
                status={props.status}
                columns="minmax(0, 1fr)"
                commands={<FocusCommandBar glyphs={glyphs} />}
            >
                <PickBody {...props} />
            </ScreenFrame>
        </FocusRoot>
    );
}

/** No stage where it would be cramped: phones, short screens, narrow tablets. */
const COMPACT = "(max-width: 960px), (max-height: 560px)";

function useCompact(): boolean {
    const [compact, setCompact] = useState(() => window.matchMedia(COMPACT).matches);
    useEffect(() => {
        const query = window.matchMedia(COMPACT);
        const update = () => setCompact(query.matches);
        query.addEventListener("change", update);
        return () => query.removeEventListener("change", update);
    }, []);
    return compact;
}

const roleName = (unit: Loadout) => presetOf(unit.preset)?.name ?? unit.preset;

/** The strip's cells for a choice: its profile, then where it stands. */
function readoutsOf(choice: PickChoice): Readout[] {
    const { profile } = choice;
    const cells: Readout[] = PROFILE.map(({ key, label }) => ({
        label,
        value: profile ? profile[key] : "—",
    }));
    const status: Readout = choice.locked
        ? { label: "Status", value: choice.locked }
        : choice.issue
          ? { label: "Status", value: "Check squad", tone: "warn" }
          : { label: "Status", value: choice.kind === "yours" ? "Saved" : "Ready" };
    return [...cells, status];
}

function PickBody({ rating, mode, budgets, tierName, onMode, onPick, onKeep, fromBuilder }: Props) {
    const store = useFocusState();
    const compact = useCompact();
    const still = useStill();
    const [canStage, setCanStage] = useState(webglAvailable);
    const staged = canStage && !compact;
    const budget = budgets[mode];

    const choices = useMemo(
        () => pickChoices(rememberedFor(readSaved(), rating, mode, budget), rating, mode, budget),
        [rating, mode, budget],
    );
    const first = firstChoice(choices);

    // On arrival the cursor is on the remembered squad, else the first preset the rank allows.
    useLayoutEffect(() => {
        if (first) store.focus(choiceId(first.id), false);
        // Once, on arrival.
    }, [store]);

    // The stage shows the choice the cursor previews (a row under the pointer, else the
    // one last chosen); elsewhere in the panel, the one last shown.
    const under = choices.find((c) => choiceId(c.id) === store.preview);
    const [shownId, setShownId] = useState(first?.id);
    useEffect(() => {
        if (under) setShownId(under.id);
    }, [under?.id]);
    // A new size: its first choice, until the cursor reaches another.
    useEffect(() => {
        setShownId(first?.id);
    }, [mode]);
    const shown = under ?? choices.find((c) => c.id === shownId) ?? first;

    const pick = (choice: PickChoice) =>
        choice.kind === "yours" ? onKeep() : onPick(choice.stands.map((u) => ({ ...u! })));
    const verb = (choice: PickChoice) => (choice.kind === "yours" ? "Continue" : "Use squad");
    const unitsLine = (choice: PickChoice) =>
        choice.stands.map((u) => (u ? roleName(u) : "No type")).join(" · ");

    const sizes = (
        <div className="grk-sizes">
            {SIZES.map((size) => {
                const open = sizeOpen(size);
                return (
                    <ListRow
                        key={size}
                        id={sizeId(size)}
                        group="rk-pick-sizes"
                        instant={open}
                        name={`Ranked ${size}`}
                        kind={`${squadSize(size)} units a side`}
                        tag={
                            open ? (
                                <>
                                    <Credits amount={budgets[size]} /> budget
                                </>
                            ) : (
                                "No level"
                            )
                        }
                        tagTone={!open ? "dim" : size === mode ? "accent" : "default"}
                        selected={size === mode}
                        title={`Ranked ${size}`}
                        hint={
                            open
                                ? `${squadSize(size)} units a side, ${cr(budgets[size])} to spend at ${tierName}`
                                : `No ${size} level yet`
                        }
                        commands={[
                            {
                                action: "confirm",
                                label: size === mode ? "Selected" : `Choose ${size}`,
                                tone: "primary",
                                deny: open ? undefined : `No ${size} level yet`,
                                run: () => onMode(size),
                            },
                        ]}
                    />
                );
            })}
        </div>
    );

    const rows = choices.map((choice, i) => {
        const { id, kind, name, tagline, locked, issue } = choice;
        const yours = kind === "yours";
        return (
            <ListRow
                key={`${mode}-${id}`}
                id={choiceId(id)}
                group={GROUP}
                index={String(i + 1).padStart(2, "0")}
                name={name}
                kind={issue ?? tagline}
                tag={yours ? "Saved" : locked ? "Locked" : undefined}
                tagTone={issue ? "warn" : locked ? "dim" : "default"}
                locked={!!locked}
                previews
                // A click picks on arrival; from the builder a preset replaces the squad there, so it arms first.
                instant={(!fromBuilder || yours) && !locked}
                title={name}
                // The units by type: the stage shows them, and without a stage the bar does.
                hint={locked ?? issue ?? unitsLine(choice)}
                commands={[
                    {
                        action: "confirm",
                        label: verb(choice),
                        tone: "primary",
                        deny: locked,
                        run: () => pick(choice),
                    },
                ]}
            />
        );
    });

    const facts = shown && readoutsOf(shown);

    return (
        <div className="grk-builder grk-pick" data-layout={staged ? "stage" : "list"}>
            {staged && shown ? (
                <PickStage
                    choice={shown}
                    mode={mode}
                    still={still}
                    facts={facts!}
                    onFail={() => setCanStage(false)}
                />
            ) : (
                shown && (
                    <Panel label={shown.name} className="grk-pick-facts">
                        <StatusStrip readouts={facts!} />
                    </Panel>
                )
            )}
            <Panel label="Starting squad" meta={`${squadSize(mode)} units`} className="grk-panel">
                <div className="grk-panel-main">
                    <div className="grk-aside">{sizes}</div>
                    <div className="grk-squads">
                        <Eyebrow>Squads</Eyebrow>
                        <List label="Squads">{rows}</List>
                    </div>
                </div>
                {shown && (
                    <div className="grk-action">
                        <ActionRow
                            id={USE_ID}
                            group={USE_ID}
                            instant
                            label={verb(shown)}
                            title={`${verb(shown)} · ${shown.name}`}
                            hint={shown.locked ?? shown.issue ?? unitsLine(shown)}
                            commands={[
                                {
                                    action: "confirm",
                                    label: verb(shown),
                                    tone: "primary",
                                    deny: shown.locked,
                                    run: () => pick(shown),
                                },
                            ]}
                        />
                    </div>
                )}
            </Panel>
        </div>
    );
}

/* === The stage ======================================================== */

/** The faces the builder gives its places: the same people stand here. */
const SEED = hashText(STORE_KEY);

function PickStage({
    choice,
    mode,
    still,
    facts,
    onFail,
}: {
    choice: PickChoice;
    mode: Mode;
    still: boolean;
    facts: Readout[];
    onFail: () => void;
}) {
    const count = squadSize(mode);
    const [anchors, setAnchors] = useState<Anchor[]>([]);
    const [stage, setStage] = useState<{ loading: boolean; error?: string; ready: boolean }>({
        loading: true,
        ready: false,
    });
    useEffect(() => {
        if (stage.error) onFail();
        // Once the scene says it failed.
    }, [stage.error]);

    // A locked preset's units are not what it will be: its podiums stand empty and dark.
    const stands: Stand[] = choice.locked ? choice.stands.map(() => null) : choice.stands;
    const key = JSON.stringify(stands);
    const figures = useMemo(() => standFigures(stands, SEED), [key]);
    const lit = stands.map((s) => !!s);

    return (
        <section className="sqv-diorama grk-stage grk-pick-stage">
            <PodiumCanvas
                key={count}
                figures={figures}
                projector
                focus={null}
                lit={lit}
                // Lamps change at once, as on the builder's stage: the cursor moves fast here.
                instant
                still={still}
                onAnchors={setAnchors}
                onState={(s) => setStage((was) => ({ ...s, ready: was.ready || !s.loading }))}
            />
            <StatusStrip readouts={facts} />
            {stands.map((unit, i) => (
                <div key={i} className="sqv-podium" style={podiumBox(anchors[i])}>
                    <div className="sqv-plate-mount">
                        <div className="sqv-plate-engraved" data-vacant={!unit || undefined}>
                            <span className="sqv-plate-name">Unit {unitNumber(i)}</span>
                            <span className="grk-plate-type">
                                {unit ? roleName(unit) : choice.locked ? "Locked" : "No type"}
                            </span>
                            <span className="grk-plate-price">
                                {unit ? <Credits amount={priceOf(unit)} /> : "—"}
                            </span>
                        </div>
                    </div>
                </div>
            ))}
            {!stage.ready && !stage.error && (
                <div className="gui-stage-status">Loading the squad</div>
            )}
        </section>
    );
}
