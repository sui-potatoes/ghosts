// Copyright (c) Sui Potatoes
// SPDX-License-Identifier: MIT

/**
 * `/play/training`: the single-player operations as a mission console (the
 * pieces in `features/missions`): the operations queue, the situation board
 * locked on one of them, the briefing with the commit, and the status strip.
 * This file only maps the trainings onto missions (`missions.ts`) and deploys
 * to each one's route. No sign-in, no account. The Play sections are the
 * header's tabs (`usePlayNav`), so the board's World / Site switch is the
 * screen's Reset (`FocusRoot`'s `reset`), also a click on the board's header;
 * Back returns to the menu; leaving an operation returns here.
 */

import { Suspense, use, useState } from "react";
import { useNavigate } from "react-router-dom";

import { useGoUp } from "../../../hooks/useGoUp";
import {
    FocusCommandBar,
    FocusRoot,
    Panel,
    ScreenFrame,
    StatusChip,
    useGlyphSet,
    type Command,
} from "../../../ui";
import {
    BriefingPanel,
    OpsBoard,
    OpsConsole,
    OpsQueue,
    StatusStrip,
    tally,
    useLockedMission,
    WORLD_ZOOM,
    type BoardView,
    type Mission,
    type Readout,
} from "../../missions";
import { DEMO_SCENARIOS } from "../model";
import { usePlayNav, type PlayNav } from "../nav";
import { loadTrainingSource, trainingMissions, type TrainingSource } from "./missions";

export function DemoScreen() {
    const leave = useGoUp();
    const glyphs = useGlyphSet();
    const nav = usePlayNav("training");
    const back: Command = { action: "back", label: "Menu", run: leave };
    // The board opens on the planet; the screen's Reset switches to the site and back.
    const [view, setView] = useState<BoardView>("world");
    const flip: Command = {
        action: "reset",
        // One word: on a phone the bar also holds Help, Start and Menu.
        label: view === "world" ? "Site" : "World",
        run: () => setView((v) => (v === "world" ? "site" : "world")),
    };
    const frame: FrameProps = {
        location: nav.location,
        onLocation: leave,
        tabs: nav.tabs,
        columns: "minmax(0, 1fr)",
    };
    return (
        <FocusRoot back={back} onTab={nav.onTab} reset={flip}>
            <Suspense
                fallback={
                    <ScreenFrame {...frame} commands={<FocusCommandBar glyphs={glyphs} />}>
                        <OpsConsole>
                            <Panel label="Operations" className="gui-ops-queue">
                                {null}
                            </Panel>
                            <Panel label="Situation" className="gui-ops-board">
                                {null}
                            </Panel>
                            <Panel label="Briefing" className="gui-ops-briefing">
                                {null}
                            </Panel>
                        </OpsConsole>
                    </ScreenFrame>
                }
            >
                <Console source={loadTrainingSource()} frame={frame} view={view} onView={setView} />
            </Suspense>
        </FocusRoot>
    );
}

type FrameProps = {
    location: string[];
    onLocation: () => void;
    tabs: PlayNav["tabs"];
    columns: string;
};

type ConsoleProps = {
    source: Promise<TrainingSource>;
    frame: FrameProps;
    view: BoardView;
    onView: (view: BoardView) => void;
};

function Console({ source, frame, view, onView }: ConsoleProps) {
    const { engine, editor } = use(source);
    const glyphs = useGlyphSet();
    const navigate = useNavigate();
    // Read once per visit: a training finished elsewhere shows on the next one.
    const [missions] = useState(() => trainingMissions(engine, editor));
    const [asked] = useState(lastDeployed);
    const { locked, shown } = useLockedMission(missions, asked);
    // The map's zoom is the player's: it holds across missions.
    const [zoom, setZoom] = useState(WORLD_ZOOM);
    const deploy = (mission: Mission) => {
        const route = DEMO_SCENARIOS.find((s) => s.id === mission.id)?.route;
        if (!route) return;
        rememberDeployed(mission.id);
        navigate(route);
    };
    return (
        <ScreenFrame
            {...frame}
            status={<StatusChip label="Cleared" value={tally(missions)} />}
            commands={<FocusCommandBar glyphs={glyphs} />}
        >
            <OpsConsole>
                <OpsQueue missions={missions} selected={locked?.id ?? null} onDeploy={deploy} />
                <OpsBoard
                    mission={shown}
                    world={missions}
                    view={view}
                    onView={onView}
                    zoom={zoom}
                    onZoom={setZoom}
                    strip={<StatusStrip readouts={readoutsOf(shown)} />}
                />
                <BriefingPanel mission={shown} commit={locked} onDeploy={deploy} />
            </OpsConsole>
        </ScreenFrame>
    );
}

/** This tab's last deployment: leaving an operation brings the console back to it. */
const LAST_KEY = "ghosts:training-last";

function lastDeployed(): string | null {
    try {
        return sessionStorage.getItem(LAST_KEY);
    } catch {
        return null;
    }
}

function rememberDeployed(id: string) {
    try {
        sessionStorage.setItem(LAST_KEY, id);
    } catch {
        // No storage: the console opens on the next training instead.
    }
}

/** The strip's readouts for the mission on the board: only what it has. */
function readoutsOf(mission: Mission | null): Readout[] {
    if (!mission) return [];
    const out: Readout[] = [];
    if (mission.code) out.push({ label: "File", value: mission.code, tone: "accent" });
    out.push({ label: "Area", value: mission.location });
    if (mission.coordinates)
        out.push({ label: "Grid ref", value: mission.coordinates.join(" "), minor: true });
    if (!mission.position) out.push({ label: "Location", value: "Unknown" });
    out.push({
        label: "Status",
        value: mission.state === "done" ? "Cleared" : mission.next ? "Next" : "Open",
    });
    return out;
}
