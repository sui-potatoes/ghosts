// Copyright (c) Sui Potatoes
// SPDX-License-Identifier: MIT

/**
 * One unit's editor, one decision at a time. Equipment: the unit's type and
 * its rifle, armor and grenade as a short list, each with what it carries and
 * its price. Choosing a slot shows only that slot's options; choosing an
 * option equips it and comes back to the list. Unit type: the built-in types
 * and the player's own, each with its price; choosing one gives the unit that
 * type's kit.
 *
 * The stats card under the list is always there: the unit's key stats for the
 * slot under the cursor, and while an option is under it, the same stats
 * after the choice with their change, the unit's new price and what the squad
 * has left. "All stats" lists every stat instead.
 */

import { useEffect, useLayoutEffect, useRef, useState } from "react";

import {
    ActionRow,
    Credits,
    Eyebrow,
    FocusScope,
    Icon,
    List,
    ListRow,
    SLOT_ICON,
    STAT_ICON,
    Thumb,
    useFocusState,
    type Command,
} from "../../../ui";
import { useEquipmentImages } from "../../headquarters/equipmentImages";
import { kitOf, priceOf, type Loadout, type Slot } from "../economy";
import {
    leftText,
    optionItem,
    optionLine,
    SLOT_LABEL,
    statBoard,
    type BoardRow,
} from "./editor-model";
import {
    gearSections,
    squadCost,
    typeName,
    typeSection,
    SLOTS,
    type Limits,
    type PickOption,
    type PickSection,
    type Stand,
} from "./model";
import type { SavedType } from "./presets";
import { unitNumber } from "./figures";

/** `gear` is the unit's slots; a slot is that slot's options; `type` the unit types. */
export type EditorStep = "type" | "gear" | Slot;

const GROUP = "sb-editor";
export const optionId = (key: string) => `sb-opt-${key}`;
export const slotRowId = (slot: Slot) => `sb-slot-${slot}`;
const TYPE_ROW = "sb-type-row";
const SAVE_TYPE = "sb-save-type";

const ICON = {
    preset: SLOT_ICON.armor,
    weapon: SLOT_ICON.primary,
    armor: "shield",
    utility: SLOT_ICON.utility,
} as const;

const isSlot = (step: EditorStep): step is Slot => (SLOTS as string[]).includes(step);

/** What the panel's head calls the step: `Equipment`, `Rifle`, `Unit type`. */
export const editorLabel = (step: EditorStep): string =>
    step === "type" ? "Unit type" : step === "gear" ? "Equipment" : SLOT_LABEL[step];

type Props = {
    stands: Stand[];
    index: number;
    step: EditorStep;
    limits: Limits;
    mine: SavedType[];
    onStep: (step: EditorStep) => void;
    /** A row was chosen. */
    onPick: (option: PickOption) => void;
    onClose: () => void;
    /** Why the unit cannot be saved as a type of its own, or null. */
    saveTypeRefusal: string | null;
    onSaveType: () => void;
    onDeleteType: (type: SavedType) => void;
};

/** Every option the step shows, by focus id (for the stats card and the stage preview). */
export function editorOptions(
    stands: Stand[],
    index: number,
    step: EditorStep,
    limits: Limits,
    mine: SavedType[],
): Map<string, PickOption> {
    const options =
        step === "type"
            ? typeSection(stands, index, limits, mine).options
            : isSlot(step)
              ? (gearSections(stands, index, limits).find((s) => s.group === step)?.options ?? [])
              : [];
    return new Map(options.map((o) => [optionId(o.key), o]));
}

/** Puts the cursor on `id` when `step` changes (and on open). */
function FocusOnStep({ id, step }: { id: string; step: EditorStep }) {
    const store = useFocusState();
    useLayoutEffect(() => {
        store.focus(id, false);
        // On each step, not on each id change.
    }, [store, step]);
    return null;
}

/** The thumbnail's key for what an option puts in its slot: the squad catalog id. */
function imageKey(option: PickOption): string | null {
    if (option.group === "preset") return null;
    const kit = kitOf(option.unit);
    return option.group === "weapon" ? kit.primary : kit[option.group];
}

export function UnitEditor({
    stands,
    index,
    step,
    limits,
    mine,
    onStep,
    onPick,
    onClose,
    saveTypeRefusal,
    onSaveType,
    onDeleteType,
}: Props) {
    const store = useFocusState();
    const images = useEquipmentImages();
    const [all, setAll] = useState(false);
    const unit = stands[index];
    const isNew = !unit;
    const showing: EditorStep = isNew ? "type" : step;

    // Where the cursor was before this step: Back and a choice return to that slot's row.
    const came = useRef<EditorStep>(showing);
    const from = came.current;
    useEffect(() => {
        came.current = showing;
    });

    const done: Command = { action: "back", label: "Done", run: onClose };
    const toSlots: Command = { action: "back", label: "Equipment", run: () => onStep("gear") };
    const back = showing === "gear" || isNew ? done : toSlots;
    const toggle: Command = {
        action: "reset",
        label: all ? "Key stats" : "All stats",
        run: () => setAll((a) => !a),
    };

    const sections = unit ? gearSections(stands, index, limits) : [];
    const types = typeSection(stands, index, limits, mine);
    const options = [...editorOptions(stands, index, showing, limits, mine).values()];
    const byId = new Map(options.map((o) => [optionId(o.key), o]));
    const at = store.preview;
    const focused = (at && byId.get(at)) || null;

    // What the unit is now: its exact type, else the built-in type it started from.
    const current =
        options.find((o) => o.current) ??
        (showing === "type" && unit
            ? options.find((o) => o.key === `preset:${unit.preset}` && !o.locked)
            : undefined);
    const firstOpen = options.find((o) => !o.locked);
    const start =
        showing === "gear"
            ? isSlot(from)
                ? slotRowId(from)
                : from === "type"
                  ? TYPE_ROW
                  : slotRowId("weapon")
            : optionId((current ?? firstOpen ?? options[0]).key);

    /* --- The stats card's subject ----------------------------------------- */
    const slotAt = SLOTS.find((slot) => at === slotRowId(slot));
    const group: PickOption["group"] = isSlot(showing)
        ? showing
        : showing === "gear"
          ? (slotAt ?? "preset")
          : "preset";
    const compare = focused && !focused.current && !focused.locked ? focused : null;
    const section = sections.find((s) => s.group === group);
    const equipped = section?.options.find((o) => o.current);
    const unitTitle = unit ? typeName(unit, limits.rating, mine) : `Unit ${unitNumber(index)}`;
    const card: CardSubject = compare
        ? {
              eyebrow: unit
                  ? `Compared with ${group === "preset" ? "this unit" : (equipped?.name ?? "now")}`
                  : "If chosen",
              title: compare.name,
              option: compare,
          }
        : focused?.locked
          ? { eyebrow: focused.locked, title: focused.name, option: null, warn: true }
          : focused?.current
            ? {
                  eyebrow: focused.group === "preset" ? "Current type" : "Equipped",
                  title: focused.name,
                  option: null,
              }
            : showing === "gear" && slotAt
              ? {
                    eyebrow: `${SLOT_LABEL[slotAt]} · equipped`,
                    title: equipped?.name ?? "None",
                    option: null,
                }
              : { eyebrow: "This unit", title: unitTitle, option: null };

    return (
        <FocusScope id="sb-editor" back={back} start={start}>
            <div className="grk-editor" data-step={showing}>
                <div className="grk-editor-list">
                    {showing === "type" ? (
                        <TypeList
                            index={index}
                            isNew={isNew}
                            options={types.options}
                            mine={mine}
                            back={back}
                            toggle={toggle}
                            onPick={onPick}
                            onDeleteType={onDeleteType}
                        />
                    ) : showing === "gear" ? (
                        <SlotList
                            unit={unit!}
                            index={index}
                            sections={sections}
                            limits={limits}
                            mine={mine}
                            images={images}
                            back={back}
                            toggle={toggle}
                            onStep={onStep}
                            saveTypeRefusal={saveTypeRefusal}
                            onSaveType={onSaveType}
                        />
                    ) : (
                        <List label={`Unit ${unitNumber(index)} ${SLOT_LABEL[showing]}`}>
                            {options.map((o) => (
                                <OptionRow
                                    key={o.key}
                                    option={o}
                                    image={images[imageKey(o) ?? ""]}
                                    back={back}
                                    toggle={toggle}
                                    fixed={section?.fixed}
                                    onPick={onPick}
                                />
                            ))}
                        </List>
                    )}
                </div>
                <StatCard
                    group={group}
                    unit={unit}
                    subject={card}
                    left={limits.budget === null ? null : limits.budget - squadCost(stands)}
                    all={all}
                    onToggle={() => setAll((a) => !a)}
                />
            </div>
            {/* After the rows, so the row it puts the cursor on is registered. */}
            <FocusOnStep id={start} step={showing} />
        </FocusScope>
    );
}

/* === The lists ========================================================= */

function SlotList({
    unit,
    index,
    sections,
    limits,
    mine,
    images,
    back,
    toggle,
    onStep,
    saveTypeRefusal,
    onSaveType,
}: {
    unit: Loadout;
    index: number;
    sections: PickSection[];
    limits: Limits;
    mine: SavedType[];
    images: Record<string, string>;
    back: Command;
    toggle: Command;
    onStep: (step: EditorStep) => void;
    saveTypeRefusal: string | null;
    onSaveType: () => void;
}) {
    const name = typeName(unit, limits.rating, mine);
    return (
        <List label={`Unit ${unitNumber(index)} equipment`}>
            <div className="grk-slots">
                <ListRow
                    id={TYPE_ROW}
                    group={GROUP}
                    instant
                    previews
                    thumb={<Thumb icon={ICON.preset} />}
                    name={name}
                    kind="Unit type"
                    tag={<Credits amount={priceOf(unit)} />}
                    title={`Unit type · ${name}`}
                    hint="Start this unit over from a type's kit"
                    commands={[
                        {
                            action: "confirm",
                            label: "Change type",
                            short: "Change",
                            tone: "primary",
                            run: () => onStep("type"),
                        },
                        toggle,
                        back,
                    ]}
                />
                {sections.map((s) => {
                    const slot = s.group as Slot;
                    const now = s.options.find((o) => o.current);
                    const choices = s.options.filter((o) => !o.locked).length;
                    return (
                        <ListRow
                            key={slot}
                            id={slotRowId(slot)}
                            group={GROUP}
                            instant
                            previews
                            thumb={
                                <Thumb
                                    src={now ? images[imageKey(now) ?? ""] : undefined}
                                    icon={ICON[slot]}
                                />
                            }
                            name={now?.name ?? "None"}
                            kind={SLOT_LABEL[slot]}
                            tag={<Credits amount={now?.price ?? 0} />}
                            title={`${SLOT_LABEL[slot]} · ${now?.name ?? "None"}`}
                            hint={s.fixed ?? `${choices} to choose from`}
                            commands={[
                                {
                                    action: "confirm",
                                    label: `Change ${SLOT_LABEL[slot].toLowerCase()}`,
                                    short: "Change",
                                    tone: "primary",
                                    deny: s.fixed,
                                    run: () => onStep(slot),
                                },
                                toggle,
                                back,
                            ]}
                        />
                    );
                })}
            </div>
            <ActionRow
                id={SAVE_TYPE}
                group={GROUP}
                label="Save as my type"
                title="Save as my type"
                hint={saveTypeRefusal ?? "Name this kit and choose it for any unit"}
                instant
                commands={[
                    {
                        action: "confirm",
                        label: "Save type",
                        short: "Save",
                        tone: "primary",
                        deny: saveTypeRefusal ?? undefined,
                        run: onSaveType,
                    },
                    back,
                ]}
            />
        </List>
    );
}

function TypeList({
    index,
    isNew,
    options,
    mine,
    back,
    toggle,
    onPick,
    onDeleteType,
}: {
    index: number;
    isNew: boolean;
    options: PickOption[];
    mine: SavedType[];
    back: Command;
    toggle: Command;
    onPick: (option: PickOption) => void;
    onDeleteType: (type: SavedType) => void;
}) {
    const builtIn = options.filter((o) => !o.mine);
    const own = options.filter((o) => o.mine);
    return (
        <List label={`Unit ${unitNumber(index)} type`}>
            {!isNew && (
                <p className="grk-warn-note">
                    <i className="gui-warn-mark" aria-hidden />
                    Choosing a type replaces this unit&apos;s equipment
                </p>
            )}
            <Eyebrow>Built in</Eyebrow>
            {builtIn.map((o) => (
                <OptionRow key={o.key} option={o} back={back} toggle={toggle} onPick={onPick} />
            ))}
            <Eyebrow meta={`${own.length} / ${8}`}>Yours</Eyebrow>
            {own.length === 0 && (
                <p className="grk-quiet">
                    Change a unit&apos;s equipment, then save it as your own type
                </p>
            )}
            {own.map((o) => (
                <OptionRow
                    key={o.key}
                    option={o}
                    back={back}
                    toggle={toggle}
                    onPick={onPick}
                    onDelete={() => {
                        const type = mine.find((t) => `mine:${t.id}` === o.key);
                        if (type) onDeleteType(type);
                    }}
                />
            ))}
        </List>
    );
}

function OptionRow({
    option,
    image,
    back,
    toggle,
    fixed,
    onPick,
    onDelete,
}: {
    option: PickOption;
    image?: string;
    back: Command;
    toggle: Command;
    fixed?: string;
    onPick: (option: PickOption) => void;
    onDelete?: () => void;
}) {
    const line = optionLine(option, fixed);
    const deny = (fixed && !option.current ? fixed : undefined) ?? option.locked ?? undefined;
    const commands: Command[] = [
        {
            action: "confirm",
            label: option.current ? "Keep" : "Choose",
            tone: "primary",
            deny,
            run: () => onPick(option),
        },
        onDelete
            ? { action: "reset", label: "Delete type", short: "Delete", run: onDelete }
            : toggle,
        back,
    ];
    const id = optionItem(option);
    return (
        <ListRow
            id={optionId(option.key)}
            group={GROUP}
            previews
            thumb={<Thumb src={image} icon={ICON[option.group]} />}
            name={option.name}
            kind={line.text || undefined}
            tag={
                <span className="grk-tag">
                    <span className="grk-tag-price">
                        <Credits amount={option.price} />
                    </span>
                    <span className="grk-tag-delta">
                        {option.current ? (
                            option.group === "preset" ? (
                                "Current"
                            ) : (
                                "Equipped"
                            )
                        ) : option.delta === 0 ? (
                            "Same"
                        ) : (
                            <Credits amount={option.delta} signed />
                        )}
                    </span>
                </span>
            }
            tagTone={
                option.current
                    ? "accent"
                    : line.tone === "warn"
                      ? "warn"
                      : option.locked
                        ? "dim"
                        : "default"
            }
            selected={option.current}
            locked={!!option.locked}
            title={option.name}
            hint={deny ?? (line.text || (id === null ? option.role : option.description))}
            commands={commands}
        />
    );
}

/* === The stats card ==================================================== */

type CardSubject = {
    eyebrow: string;
    title: string;
    /** The option being compared with the unit as it is. */
    option: PickOption | null;
    warn?: boolean;
};

function StatCard({
    group,
    unit,
    subject,
    left,
    all,
    onToggle,
}: {
    group: PickOption["group"];
    unit: Stand;
    subject: CardSubject;
    /** What the squad has left now; null without a limit. */
    left: number | null;
    all: boolean;
    onToggle: () => void;
}) {
    const option = subject.option;
    const base = unit ?? option?.unit ?? null;
    const rows = base ? statBoard(group, base, unit && option ? option.unit : null, all) : [];
    const after = option ? option.leftAfter : left;
    const over = after !== null && after < 0;
    return (
        <aside className="grk-card" aria-live="polite" data-all={all || undefined}>
            <div className="grk-card-head">
                <span className="grk-card-eyebrow" data-tone={subject.warn ? "warn" : undefined}>
                    {subject.eyebrow}
                </span>
                <span className="grk-card-title">{subject.title}</span>
            </div>
            <dl className="grk-card-budget">
                <div>
                    <dt>Unit cost</dt>
                    <dd>
                        {unit ? <Credits amount={priceOf(unit)} /> : "—"}
                        {option && (
                            <>
                                <span className="grk-arrow" aria-label="becomes">
                                    →
                                </span>
                                <Credits amount={priceOf(option.unit)} />
                            </>
                        )}
                    </dd>
                </div>
                <div data-tone={over ? "warn" : undefined}>
                    <dt>{option ? "Left after this" : "Squad has left"}</dt>
                    <dd>
                        {after === null ? (
                            "No limit"
                        ) : over ? (
                            <>
                                <Credits amount={-after} /> over
                            </>
                        ) : (
                            <Credits amount={after} />
                        )}
                    </dd>
                </div>
            </dl>
            <div className="grk-card-stats-head">
                <span>Longer bar is better</span>
                <button type="button" className="grk-card-more" onClick={onToggle}>
                    {all ? "Key stats" : "All stats"}
                </button>
            </div>
            <div className="grk-card-stats" role="list" aria-label="Stats">
                {rows.length === 0 ? (
                    <p className="grk-quiet">Choose a type to see this unit&apos;s stats</p>
                ) : (
                    rows.map((row) => <CardStat key={row.key} row={row} />)
                )}
            </div>
            <span className="sr-only">{leftText(after)}</span>
        </aside>
    );
}

/** One stat in the card: `StatRow`'s look, not a cursor target. */
function CardStat({ row }: { row: BoardRow }) {
    const pct = (n: number) => `${Math.max(0, Math.min(100, (n / row.max) * 100))}%`;
    const base = row.was?.value ?? row.value;
    const low = Math.min(row.value, base);
    const high = Math.max(row.value, base);
    const icon = row.icon ? STAT_ICON[row.icon] : undefined;
    return (
        <div className="gui-stat grk-stat" data-trend={row.trend} role="listitem">
            <span className="gui-stat-label">
                {icon ? <Icon name={icon} size={14} /> : <i className="grk-stat-noicon" />}
                {row.label}
            </span>
            <span className="gui-stat-value">{row.text}</span>
            <span className="gui-stat-delta">{row.change}</span>
            <span className="grk-stat-meaning">{row.meaning}</span>
            <span className="gui-stat-bar" aria-hidden>
                <i className="gui-stat-fill" style={{ width: pct(low) }} />
                {row.trend !== "even" && (
                    <i
                        className="gui-stat-change"
                        style={{ left: pct(low), width: `calc(${pct(high)} - ${pct(low)})` }}
                    />
                )}
            </span>
        </div>
    );
}
