// lib/goals/first-week-goals.ts
// Stars of Dominion — the tutorial: a twenty-minute campaign, then the next steps,
// the whole of it inside forty minutes.
//
// A new player does not need eighteen tutorial steps; they need to know the one
// thing that moves their empire forward next. The campaign runs five chapters,
// one mechanic each: build and explore, research, combat (a first warship, then
// a staged pirate raid, lib/goals/campaign-raid.ts), espionage and diplomacy.
// First uses are rushed so it fits in twenty minutes (each goal carries its
// share in `minutes`; scripts/tutorial-time-probe.ts holds the waits to it), and
// Skip finishes it at once.
// Then "next steps" point at what the campaign never touches: a second world, a
// station, policy, ground troops, outposts and a third system. Each has
// one line of hint, how long it takes in real time,
// something worth doing while it runs, and a deep link that opens the panel
// that does it. While the goal's work is under way the card counts it down
// (goalWait), so a player who just ordered warships knows they are coming.
//
// Completion is read from the deed ledger (lib/tech/deed-metrics.ts), the
// counters the simulation already bumps where each deed happens — never from
// "did the player click the button". The worker advances the record every
// cycle (tickFirstWeekGoals); the record rides the owner's shard. Everything
// else here is a pure read, safe in the client bundle: the brief's suggested
// move and the goal card both call currentGoal() on whatever world they hold.

import { getMetric } from '@/lib/tech/history-ledger';
import {
    DEED_AGENTS_RECRUITED,
    DEED_OPS_LAUNCHED,
    DEED_SYSTEMS_SURVEYED,
    DEED_COLONIES_FOUNDED,
    DEED_STATIONS_BUILT,
    DEED_TREATIES_SIGNED,
    DEED_ENVOYS_SENT,
    DEED_RESEARCH_STARTED,
    DEED_POLICIES_PROPOSED,
    DEED_TROOPS_RAISED,
} from '@/lib/tech/deed-metrics';
import { ORBITAL_STRUCTURE_BY_ID } from '@/data/orbital-structures';
import { baseBuildSeconds, FIRST_WARSHIP_SECONDS, QUICK_BUILDS } from '@/lib/construction/build-time';
import { CIVILIAN_SHIPS, isCivilianShip } from '@/lib/combat/civilian-ships';
import { heldSystemCount } from '@/lib/government/admin-capacity';
import { formatSimAsClock } from '@/lib/time/galactic-time';
import { SIM_SECONDS_PER_REAL_SECOND } from '@/lib/time/time-config';

// Real-time figures for the "takes" lines, read from the catalogs so a tuning
// pass on build times cannot leave the goal card quoting old numbers.
// Whole minutes: "9m 58s" is false precision for an estimate.
function simClockOf(seconds: number): string {
    const minutes = Math.max(1, Math.round(seconds / SIM_SECONDS_PER_REAL_SECOND / 60));
    return minutes < 60 ? `${minutes} minutes` : formatSimAsClock(minutes * 60 * SIM_SECONDS_PER_REAL_SECOND);
}
const STATION_DEF = ORBITAL_STRUCTURE_BY_ID['space_station'];
const SPACEYARD_DEF = ORBITAL_STRUCTURE_BY_ID['spaceyard'];
const STATION_TIME = STATION_DEF ? simClockOf(baseBuildSeconds(STATION_DEF as any)) : 'a while';
const SPACEYARD_TIME = SPACEYARD_DEF ? simClockOf(baseBuildSeconds(SPACEYARD_DEF as any)) : 'a while longer';

export type GoalId =
    | 'first_buildings'
    | 'commission_ships'
    | 'start_research'
    | 'survey_three'
    | 'repel_raid'
    | 'first_op'
    | 'settle_world'
    | 'build_shipyard'
    | 'reach_out'
    | 'enact_policy'
    | 'raise_troops'
    | 'found_outpost'
    | 'three_worlds';

/** Where a goal's button takes the player. The client resolves it against its store. */
export interface GoalDeepLink {
    /** NavTab to show. 'galaxy' collapses every panel back to the map. */
    tab: string;
    /** Open this planet's build panel (commissioning, orbital structures). */
    constructionPlanetId?: string;
    /** Which page of the Planet Screen to open on. */
    constructionTab?: string;
    /** Select this system on the map, so its context panel offers survey/settle. */
    selectSystemId?: string;
    /** Label for the button. */
    label: string;
}

export interface GoalDef {
    id: GoalId;
    title: string;
    /** One line: what to do, and where. */
    hint: string;
    /** How long the work takes once ordered, in real time. */
    takes: string;
    /** Worth doing while it runs. Builds take real time; the player should not stare at a bar. */
    meanwhile: string;
    /** Metrics that count toward it; their sum is the progress. */
    metrics: string[];
    /** Progress read from the world instead of the deed ledger (a state, not a deed). */
    measure?: (world: WorldLike, factionId: string) => number;
    /** Campaign chapter; the card names it. Goals with `phase: 'next'` have none. */
    chapter?: string;
    /** Real minutes it should take, reading and waiting together. A goal without it is open-ended and outside the tutorial's clock. */
    minutes?: number;
    /** 'next' goals come after the campaign; the card labels them "Next step". */
    phase?: 'next';
    target: number;
}

/** Got past the old first week, so nothing here is new to them. */
function isVeteran(world: WorldLike, factionId: string): boolean {
    const stored = world?.firstWeekGoals?.get?.(factionId) ?? world?.firstWeekGoals?.[factionId];
    return stored?.completedAt?.settle_world !== undefined;
}

function capitalRecord(world: WorldLike, factionId: string): any {
    const systemId = world?.economy?.factions?.get?.(factionId)?.capitalSystemId;
    return mapValues(world?.construction?.planets).find((p: any) => p?.ownerId === factionId && p?.systemId === systemId);
}

/** The order is the lesson: each chapter teaches one mechanic. */
export const FIRST_WEEK_GOALS: readonly GoalDef[] = [
    {
        chapter: 'Build and explore',
        id: 'first_buildings',
        minutes: 2,
        title: 'Start your first building',
        hint: 'Open your capital and go to Build. Your first three buildings go up in two minutes, and your builder ship works a third site. Pick a mine or a farm.',
        takes: 'About 2 minutes',
        meanwhile: 'Send your exploration ship out, and queue the other two.',
        metrics: [],
        // Quick builds spent. A player from before them has none to spend.
        measure: (world, factionId) => {
            if (isVeteran(world, factionId)) return 1;
            const left = capitalRecord(world, factionId)?.quickBuildsLeft;
            return typeof left === 'number' && left < QUICK_BUILDS ? 1 : 0;
        },
        target: 1,
    },
    {
        chapter: 'Build and explore',
        id: 'survey_three',
        minutes: 4,
        title: 'Survey three systems',
        hint: 'Your exploration ship is at home. Send it to a nearby system: it surveys the moment it arrives, for free. Only surveyed worlds can be settled.',
        takes: 'A few minutes per system, travel included',
        meanwhile: 'Open your capital and queue the rest of your quick buildings.',
        metrics: [DEED_SYSTEMS_SURVEYED],
        target: 3,
    },
    {
        chapter: 'Research',
        // RESEARCH unlocks with the first buildings (dock-unlocks.ts). Until
        // then the research council keeps the slot busy, but never on a fork:
        // the player's order takes the council's slot over.
        id: 'start_research',
        minutes: 2,
        title: 'Choose your first research',
        hint: 'Open Research: the card at the top names a good first project, press Start. That is the whole goal: research then runs on its own.',
        takes: 'One click. You do not wait for it to finish',
        meanwhile: 'When it finishes, your research council picks the next one unless you do. Crash, at the top of the page, buys four times the speed.',
        metrics: [DEED_RESEARCH_STARTED],
        target: 1,
    },
    {
        chapter: 'Combat',
        id: 'commission_ships',
        minutes: 2,
        title: 'Commission a warship',
        hint: 'Open your capital, go to Build, then Ships, and lay down a warship. Your first one is rushed. It waits in orbit, in your capital\'s reserve.',
        takes: `About ${FIRST_WARSHIP_SECONDS / SIM_SECONDS_PER_REAL_SECOND} seconds for your first`,
        meanwhile: 'Keep your exploration ship moving and a building going.',
        metrics: [],
        measure: (world, factionId) => mapValues(world?.movement?.fleets).some((f: any) => f?.factionId === factionId
            && Object.entries(f.composition ?? {}).some(([k, n]) => Number(n) > 0 && !isCivilianShip(k))) ? 1 : 0,
        target: 1,
    },
    {
        chapter: 'Combat',
        id: 'repel_raid',
        minutes: 2,
        title: 'Drive off the raiders',
        hint: 'Pirates have jumped into your home system. Warships fight on their own whoever is at war with them there, so keep yours at home and watch. Open your capital, then Forces, to see what you have.',
        takes: 'About a minute',
        meanwhile: 'Later, the Forces tab musters reserve ships and troops into a task force you can send anywhere.',
        metrics: [],
        measure: (world, factionId) => isVeteran(world, factionId) || capitalRecord(world, factionId)?.campaignRaid?.done ? 1 : 0,
        target: 1,
    },
    {
        chapter: 'Espionage',
        id: 'first_op',
        minutes: 3,
        title: 'Put a spy in the field',
        hint: 'Open Intelligence and recruit an agent: that closes this goal. Spies are how you learn what a rival is really building.',
        takes: 'Instant to recruit',
        meanwhile: 'Next, launch an operation on a neighbour. An exposed spy is a diplomatic incident: read the risk first.',
        metrics: [DEED_OPS_LAUNCHED, DEED_AGENTS_RECRUITED],
        measure: (world, factionId) => isVeteran(world, factionId) ? 1
            : getMetric(world as any, factionId, DEED_OPS_LAUNCHED) + getMetric(world as any, factionId, DEED_AGENTS_RECRUITED),
        target: 1,
    },
    {
        chapter: 'Diplomacy',
        id: 'reach_out',
        minutes: 2,
        title: 'Reach out to a neighbour',
        hint: 'Open Diplomacy, pick any empire and send an envoy. Nobody holds a galaxy alone.',
        takes: 'Instant',
        meanwhile: 'Your daily brief will tell you how they answer.',
        metrics: [DEED_TREATIES_SIGNED, DEED_ENVOYS_SENT],
        target: 1,
    },
    // ── Next steps: what the campaign never touched ──
    {
        id: 'settle_world',
        phase: 'next',
        minutes: 4,
        title: 'Settle a second world',
        hint: 'Pick a surveyed, unclaimed planet and settle it (20,000 credits). Your empire starts with one world; this is the second.',
        takes: 'Instant once you can pay',
        meanwhile: 'Short on credits? Taxes arrive every cycle (24 minutes); your daily brief shows the treasury.',
        metrics: [DEED_COLONIES_FOUNDED],
        target: 1,
    },
    {
        id: 'build_shipyard',
        phase: 'next',
        minutes: 2,
        // Every capital starts with a Fleet Drydock in orbit; the station is
        // what the bigger yards (cruisers and up) and most orbital modules hang on.
        title: 'Lay down a Space Station over your capital',
        hint: 'Your Fleet Drydock lays patrol craft and corvettes. A Space Station is the hub the rest of your orbit hangs on: the Advanced Spaceyard that lays cruisers, defences, depots. In your capital’s Orbital tab (or click the station beside the planet), order a Space Station. Ordering it closes this goal.',
        takes: `about ${STATION_TIME}`,
        meanwhile: 'It builds while you carry on; you will be told when it stands.',
        metrics: [DEED_STATIONS_BUILT],
        // A station raised before this goal existed counts too, and so does one
        // on the slip: it takes most of an hour, and the tutorial does not wait for it.
        measure: (world, factionId) => Math.max(getMetric(world as any, factionId, DEED_STATIONS_BUILT),
            mapValues(world?.construction?.planets).some((p: any) => p?.ownerId === factionId
                && ((p?.orbital?.slots ?? []).some((s: any) => ORBITAL_STRUCTURE_BY_ID[s?.structureId]?.category === 'station' && (s.state === 'active' || s.state === 'damaged'))
                    || (p?.orbital?.buildQueue ?? []).some((o: any) => ORBITAL_STRUCTURE_BY_ID[o?.structureId]?.category === 'station'))) ? 1 : 0),
        target: 1,
    },
    {
        id: 'enact_policy',
        phase: 'next',
        minutes: 3,
        title: 'Set your first policy',
        hint: 'In Empire → Government, enact a policy. You hold three policy slots, and each policy costs political capital, which grows with approval and legitimacy; finishing the campaign gave you enough for your first.',
        takes: 'Instant; a reform before the chamber waits for its vote',
        meanwhile: 'Approval moves slowly. Your daily brief shows where it is heading.',
        metrics: [DEED_POLICIES_PROPOSED],
        target: 1,
    },
    {
        id: 'raise_troops',
        phase: 'next',
        minutes: 3,
        title: 'Raise ground troops',
        hint: 'Ships hold the sky; troops take and hold worlds. Open your capital, go to Build, then Troops, and recruit infantry. Every army and ship costs Materiel and every attack spends Ammo: both sit in the top bar, refilled by your factories each cycle.',
        takes: 'Seconds to minutes per unit',
        meanwhile: 'A world falls when your troops hold its strongpoints and its capital, and only while your fleet holds the sky above it.',
        metrics: [DEED_TROOPS_RAISED],
        target: 1,
    },
    {
        // Outposts (lib/outposts): a builder ship spent on a world no colony
        // could take, run through its crises until it grows.
        id: 'found_outpost',
        phase: 'next',
        minutes: 5,
        title: 'Found an outpost',
        hint: 'Fly Builder 1, the builder ship you started with, to a surveyed system and spend it on an empty world (OUTPOST on the world). Dead rock works too.',
        takes: `A minute or two of flight. A new builder ship takes about ${simClockOf(CIVILIAN_SHIPS.builder.buildSeconds)} at your shipyard`,
        meanwhile: 'Outposts live in shifts of five minutes: open it from Economy → Outposts and answer its crises.',
        metrics: [],
        measure: (world, factionId) => mapValues(world?.construction?.planets).filter((p: any) => p?.ownerId === factionId && p?.outpost).length,
        target: 1,
    },
    {
        id: 'three_worlds',
        phase: 'next',
        title: 'Hold three star systems',
        hint: 'Enlightenment, the peaceful victory, needs colonies in at least three star systems (worlds in your home system count once); conquest needs most of the galaxy. Settle beyond home, then read your paths in Empire → Saga.',
        takes: 'As fast as your credits allow',
        meanwhile: 'Saga shows how close you are to each victory, and what your rivals are racing for.',
        metrics: [],
        // Star systems, as Enlightenment counts them (lib/government/admin-capacity.ts).
        measure: (world, factionId) => heldSystemCount(mapValues(world?.construction?.planets) as any, factionId),
        target: 3,
    },
];

/**
 * What rides the shard. Index of the goal being worked on; FIRST_WEEK_GOALS.length = all done.
 * The index is re-derived from completedAt on every read (goalStateOf), so a
 * goal inserted into the list later lands in front of records that already
 * passed its position instead of shifting them onto the wrong goal.
 */
export interface GoalState {
    index: number;
    /** Sim-clock second each goal was completed, for the record and the brief. */
    completedAt: Partial<Record<GoalId, number>>;
}

export function emptyGoalState(): GoalState {
    return { index: 0, completedAt: {} };
}

type WorldLike = Record<string, any>;

/** Progress toward one goal, straight from the deed ledger. */
export function goalProgress(world: WorldLike, factionId: string, goal: GoalDef): number {
    if (goal.measure) return goal.measure(world, factionId);
    return goal.metrics.reduce((sum, metric) => sum + getMetric(world as any, factionId, metric), 0);
}

function goalStateOf(world: WorldLike, factionId: string): GoalState {
    const stored = world?.firstWeekGoals?.get?.(factionId) ?? world?.firstWeekGoals?.[factionId];
    if (!stored) return emptyGoalState();
    const completedAt: GoalState['completedAt'] = { ...(stored.completedAt ?? {}) };
    // First goal without a completion stamp. A record from before stamps
    // existed has none at all; its stored index is all there is.
    const stamped = FIRST_WEEK_GOALS.findIndex(g => completedAt[g.id] === undefined);
    const index = Object.keys(completedAt).length
        ? (stamped === -1 ? FIRST_WEEK_GOALS.length : stamped)
        : Number(stored.index) || 0;
    return { index, completedAt };
}

/** Skip: every campaign goal counts as met, so the dock opens and no raid comes. */
export function skipCampaign(world: WorldLike, factionId: string): void {
    if (!(world.firstWeekGoals instanceof Map)) world.firstWeekGoals = new Map<string, GoalState>();
    const state = goalStateOf(world, factionId);
    for (const goal of FIRST_WEEK_GOALS) {
        if (goal.phase !== 'next' && state.completedAt[goal.id] === undefined) state.completedAt[goal.id] = Number(world.nowSeconds ?? 0);
    }
    world.firstWeekGoals.set(factionId, state);
}

/** Real minutes the campaign alone should take a new player, the first tour included. */
export const CAMPAIGN_MINUTES = 20;
/** The whole tutorial, campaign and next steps: no shorter than the first, no longer than the second. */
export const TUTORIAL_MIN_MINUTES = 20;
export const TUTORIAL_MAX_MINUTES = 40;
/** Political capital handed over when the campaign closes, so the first policy is not an hour's wait. */
export const CAMPAIGN_MANDATE_CAPITAL = 30;

/** Minutes of campaign still ahead: every campaign goal not yet stamped. */
export function campaignMinutesLeft(completedAt: GoalState['completedAt'] = {}): number {
    return FIRST_WEEK_GOALS.reduce((sum, g) => sum + (g.phase !== 'next' && completedAt[g.id] === undefined ? g.minutes ?? 0 : 0), 0);
}

/** Minutes of the whole tutorial still ahead, next steps included. */
export function tutorialMinutesLeft(completedAt: GoalState['completedAt'] = {}): number {
    return FIRST_WEEK_GOALS.reduce((sum, g) => sum + (completedAt[g.id] === undefined ? g.minutes ?? 0 : 0), 0);
}

export interface GoalAdvance {
    factionId: string;
    completed: GoalDef;
    next: GoalDef | null;
}

/**
 * Advance every human faction's goal record against its deed ledger. Called by
 * the worker every cycle; cheap (a handful of counter reads per player).
 *
 * Several goals can close in one call: an experienced player who has already
 * charted three systems passes straight through. They still read in order.
 */
export function tickFirstWeekGoals(world: WorldLike): GoalAdvance[] {
    const claimed: string[] = Array.isArray(world?.claimedFactionIds) ? world.claimedFactionIds : [];
    if (!claimed.length) return [];
    if (!(world.firstWeekGoals instanceof Map)) world.firstWeekGoals = new Map<string, GoalState>();

    const advances: GoalAdvance[] = [];
    for (const factionId of claimed) {
        const state = goalStateOf(world, factionId);
        let moved = false;
        while (state.index < FIRST_WEEK_GOALS.length) {
            const goal = FIRST_WEEK_GOALS[state.index];
            // Met before a goal was inserted in front of it: already announced.
            if (state.completedAt[goal.id] !== undefined) { state.index += 1; continue; }
            if (goalProgress(world, factionId, goal) < goal.target) break;
            state.completedAt[goal.id] = Number(world.nowSeconds ?? 0);
            state.index += 1;
            moved = true;
            advances.push({ factionId, completed: goal, next: FIRST_WEEK_GOALS[state.index] ?? null });
        }
        if (moved || !world.firstWeekGoals.has(factionId)) world.firstWeekGoals.set(factionId, state);
    }
    return advances;
}

/** Goals this faction has met, in order — the ones before its current index. */
export function completedGoals(world: WorldLike, factionId: string): GoalId[] {
    const state = goalStateOf(world, factionId);
    return FIRST_WEEK_GOALS.slice(0, Math.max(0, state.index)).map(g => g.id);
}

export interface CurrentGoal {
    goal: GoalDef;
    /** 1-based, for "Goal 2 of 6". */
    number: number;
    total: number;
    progress: number;
    deepLink: GoalDeepLink;
    /** The goal's work already under way, if any: what, and when it lands. */
    waiting: GoalWait | null;
    /** Real minutes of tutorial left, this goal included. Null once only open-ended goals remain. */
    minutesLeft: number | null;
}

export interface GoalWait {
    /** "Corvette commissioning", "Survey of Kepler-9". */
    label: string;
    /** Sim-clock second it finishes; the card counts down to it. */
    completesAt: number;
}

/**
 * The goal the player is on, with progress and a deep link resolved against
 * this world. Null when every goal is done. Reads the stored index, so the
 * card and the brief move exactly when the worker says the goal moved.
 */
export function currentGoal(world: WorldLike, factionId: string): CurrentGoal | null {
    const state = goalStateOf(world, factionId);
    const goal = FIRST_WEEK_GOALS[state.index];
    if (!goal) return null;
    return {
        goal,
        number: state.index + 1,
        total: FIRST_WEEK_GOALS.length,
        progress: Math.min(goal.target, goalProgress(world, factionId, goal)),
        deepLink: deepLinkFor(world, factionId, goal.id),
        waiting: goalWait(world, factionId, goal.id),
        minutesLeft: goal.minutes ? tutorialMinutesLeft(state.completedAt) : null,
    };
}

// ─── Work under way ───────────────────────────────────────────────────────────

function soonest(waits: GoalWait[]): GoalWait | null {
    let best: GoalWait | null = null;
    for (const w of waits) {
        if (!Number.isFinite(w.completesAt)) continue;
        if (!best || w.completesAt < best.completesAt) best = w;
    }
    return best;
}

function systemName(world: WorldLike, systemId: string | null | undefined): string {
    if (!systemId) return 'a system';
    const system = world?.movement?.systems?.get?.(systemId) ?? world?.movement?.systems?.[systemId];
    return system?.name ?? systemId;
}

/**
 * What the player has already set in motion toward this goal, soonest first.
 * Builds take real time (a corvette ~10 minutes, a Spaceyard hours), and a
 * goal card that keeps saying "commission your warships" after the order went
 * in reads as if the order was lost.
 */
export function goalWait(world: WorldLike, factionId: string, goalId: GoalId): GoalWait | null {
    const now = Number(world?.nowSeconds ?? 0);
    switch (goalId) {
        case 'commission_ships': {
            // Ship jobs carry a hull class; ground armies do not. A refit is not a new hull.
            const jobs = (world?.combat?.recruitmentJobs ?? []).filter((j: any) =>
                j?.factionId === factionId && j.classKey && !j.refitFrom);
            return soonest(jobs.map((j: any) => ({
                label: `${j.designName ?? j.classKey} commissioning`,
                completesAt: Number(j.completesAt),
            })));
        }
        case 'survey_three': {
            const surveys = (world?.movement?.explorationOrders ?? [])
                .filter((o: any) => o?.factionId === factionId && o.mode === 'survey')
                .map((o: any) => ({
                    label: `Survey of ${systemName(world, o.targetSystemId)}`,
                    completesAt: Date.parse(o.completesAt) / 1000,
                }));
            // A fleet still on its way, ETA as of this snapshot.
            const arrivals = mapValues(world?.movement?.fleets)
                .filter((f: any) => f?.factionId === factionId && f.destinationSystemId && Number(f.etaSeconds) > 0)
                .map((f: any) => ({
                    label: `${f.name ?? 'Fleet'} reaching ${systemName(world, f.destinationSystemId)}`,
                    completesAt: now + Number(f.etaSeconds),
                }));
            return soonest([...surveys, ...arrivals]);
        }
        case 'build_shipyard': {
            // The station is the first half of this goal, so it counts too.
            const waits: GoalWait[] = [];
            for (const planet of mapValues(world?.construction?.planets)) {
                if (planet?.ownerId !== factionId) continue;
                for (const order of planet.orbital?.buildQueue ?? []) {
                    const def = ORBITAL_STRUCTURE_BY_ID[order?.structureId];
                    if (def?.category !== 'shipyard' && def?.category !== 'station') continue;
                    waits.push({ label: `${def.name} in orbit`, completesAt: Number(order.completesAtSeconds) });
                }
            }
            return soonest(waits);
        }
        default:
            return null;
    }
}

// ─── Deep links ───────────────────────────────────────────────────────────────

function mapValues(source: any): any[] {
    if (!source) return [];
    if (typeof source.values === 'function') return Array.from(source.values());
    if (Array.isArray(source)) return source;
    return Object.values(source);
}

/** The capital world and its system: the build panel needs both to open. */
function capitalPlanet(world: WorldLike, factionId: string): { id?: string; systemId?: string } {
    const faction = world?.economy?.factions?.get?.(factionId);
    const capitalSystem = faction?.capitalSystemId;
    const owned = mapValues(world?.construction?.planets).filter((p: any) => p?.ownerId === factionId);
    const planet = owned.find((p: any) => p.systemId === capitalSystem) ?? owned[0];
    return { id: planet?.id, systemId: planet?.systemId };
}

function visibilityOf(world: WorldLike, factionId: string): Record<string, any> {
    return world?.movement?.factionVisibility?.get?.(factionId)
        ?? world?.movement?.factionVisibility?.[factionId]
        ?? {};
}

function stageOf(entry: any): string | undefined {
    return typeof entry === 'string' ? entry : entry?.revealStage;
}

/** A system this faction has scanned but not surveyed — the next thing to chart. */
function surveyTarget(world: WorldLike, factionId: string): string | undefined {
    const vis = visibilityOf(world, factionId);
    // An exploration ship surveys where it arrives (lib/exploration/
    // exploration-service.ts autoSurveyOnArrival), so the best suggestion is
    // the NEAREST system not yet surveyed, walked out from the capital by
    // hyperlane, and never pirate ground: pirates there seize an unarmed
    // explorer (lib/piracy/pirate-ground.ts).
    const systems = world?.movement?.systems;
    const get = (id: string) => systems?.get?.(id) ?? systems?.[id];
    const dangerous = (id: string) => {
        const tags: string[] = [...(get(id)?.tags ?? []), ...(vis[id]?.visibleTags ?? [])];
        // The named havens (ids pirate-N) as well as tagged ground; see lib/piracy/pirate-ground.ts.
        return id.startsWith('pirate-') || tags.includes('corsair_den') || tags.includes('pirate_station');
    };
    const home = capitalPlanet(world, factionId).systemId;
    if (home && get(home)) {
        const seen = new Set<string>([home]);
        let frontier = [home];
        for (let hop = 0; hop < 6 && frontier.length; hop++) {
            const next: string[] = [];
            for (const id of frontier) {
                for (const n of get(id)?.hyperlaneNeighbors ?? []) {
                    if (seen.has(n)) continue;
                    seen.add(n);
                    next.push(n);
                }
            }
            const pick = next.filter(id => stageOf(vis[id]) !== 'surveyed' && !dangerous(id)).sort()[0];
            if (pick) return pick;
            frontier = next;
        }
    }
    for (const [systemId, entry] of Object.entries(vis)) {
        if (stageOf(entry) === 'scanned' && !dangerous(systemId)) return systemId;
    }
    for (const [systemId, entry] of Object.entries(vis)) {
        if (stageOf(entry) === 'pinged' && !dangerous(systemId)) return systemId;
    }
    return undefined;
}

/** A surveyed system with an unowned, settleable planet in it. */
function settleTarget(world: WorldLike, factionId: string): string | undefined {
    const vis = visibilityOf(world, factionId);
    for (const planet of mapValues(world?.construction?.planets)) {
        if (!planet || planet.ownerId) continue;
        if (!planet.tags?.includes?.('colonizable')) continue;
        if (stageOf(vis[planet.systemId]) === 'surveyed') return planet.systemId;
    }
    return undefined;
}

export function deepLinkFor(world: WorldLike, factionId: string, goalId: GoalId): GoalDeepLink {
    switch (goalId) {
        case 'first_buildings': {
            const capital = capitalPlanet(world, factionId);
            return { tab: 'galaxy', constructionPlanetId: capital.id, selectSystemId: capital.systemId, constructionTab: 'BUILD', label: 'Open your capital' };
        }
        case 'repel_raid': {
            const capital = capitalPlanet(world, factionId);
            return { tab: 'galaxy', constructionPlanetId: capital.id, selectSystemId: capital.systemId, constructionTab: 'FORCES', label: 'See your forces' };
        }
        case 'first_op':
            return { tab: 'intelligence', label: 'Open Intelligence' };
        case 'commission_ships': {
            const capital = capitalPlanet(world, factionId);
            return { tab: 'galaxy', constructionPlanetId: capital.id, selectSystemId: capital.systemId, constructionTab: 'SHIPS', label: 'Open your capital' };
        }
        case 'survey_three': {
            const systemId = surveyTarget(world, factionId);
            return { tab: 'galaxy', selectSystemId: systemId, label: systemId ? 'Show me a system to survey' : 'Open the map' };
        }
        case 'settle_world': {
            const systemId = settleTarget(world, factionId);
            return { tab: 'galaxy', selectSystemId: systemId, label: systemId ? 'Show me a world to settle' : 'Open the map' };
        }
        case 'build_shipyard': {
            const capital = capitalPlanet(world, factionId);
            return { tab: 'galaxy', constructionPlanetId: capital.id, selectSystemId: capital.systemId, constructionTab: 'ORBITAL', label: 'Open your capital' };
        }
        case 'start_research':
            return { tab: 'tech', label: 'Open Research' };
        case 'enact_policy':
            return { tab: 'government', label: 'Open Government' };
        case 'raise_troops': {
            const capital = capitalPlanet(world, factionId);
            return { tab: 'galaxy', constructionPlanetId: capital.id, selectSystemId: capital.systemId, constructionTab: 'TROOPS', label: 'Recruit at my capital' };
        }
        case 'three_worlds': {
            const systemId = settleTarget(world, factionId);
            return systemId
                ? { tab: 'galaxy', selectSystemId: systemId, label: 'Show me a world to settle' }
                : { tab: 'saga', label: 'Open Saga' };
        }
        case 'reach_out':
            return { tab: 'diplomacy', label: 'Open Diplomacy' };
        case 'found_outpost': {
            const capital = capitalPlanet(world, factionId);
            return { tab: 'galaxy', constructionPlanetId: capital.id, selectSystemId: capital.systemId, constructionTab: 'SHIPS', label: 'Open your shipyard' };
        }
    }
}
