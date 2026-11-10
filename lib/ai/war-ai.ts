// lib/ai/war-ai.ts
// AI empires go to war. WORKER-SIDE.
//
// Until now nothing let an AI empire start a war or take a world: escalation 7
// (war) needs a rivalry of 99+, passive drift stops at 95, and only player
// orders called registerActOfWar. The only AI fleets were a scout and belt
// pickets. A galaxy where the computer never attacks is a galaxy where nobody
// needs a fleet.
//
// One turn per AI-run faction per strategic tick (step10b, after the belt AI):
//
//   1. DECLARE. Past the season's opening grace (WAR.graceDays), an empire
//      off cooldown declares for one of three motives, best first:
//        - transcendence: a rival in its Enlightenment window, at a low
//          rivalry and near parity — the one thing every court agrees on;
//        - grievance: a rival it hates (rivalry ≥ 68, less for hawks) and
//          outguns 1.3×, within WAR.reachHops lanes of its own space;
//        - opportunity: a hawkish court (Militarist/Expansionist posture or an
//          offensive doctrine) falls on a weak neighbour with colonies (2×
//          power, within WAR.preyHops) it has no pact with.
//      Through the player's own DIP_DECLARE_WAR order (lib/ai/ai-orders), plus a
//      notification to the victim.
//   2. ARM. At war (or with a declaration in sight) it builds battle groups
//      at the capital through the player's own orders (lib/ai/ai-fleet-orders):
//      MIL_BUILD_FLEET for the shell and the first hull, then
//      MIL_RECRUIT_FORMATION_UNIT for the rest — the same price, yard gate and
//      build timer a player gets, keeping double the cost in hand as every AI
//      purchase does. A battle group sails only once its last hull is built.
//   3. CAMPAIGN. After WAR.musterDays (wars it declared; none for wars on it),
//      idle battle groups take a mission against the nearest enemy COLONY —
//      a capital only once it is all they hold, and a last world never before
//      WAR.protectLastWorldDays or in a war of opportunity. Combat with
//      anything parked there is automatic. Badly mauled groups go home.
//   4. INVADE. Every worker loop, aiInvasionOrders() lists the battle groups
//      parked on their target with no hostile fleet in-system; the worker runs
//      each through the real MIL_INVASION_PLANET handler, which grinds the
//      orbit down volley by volley, lands troops, and reinforces a landing that
//      is outnumbered or has stalled. aiCommandGroundWars() fights the ground
//      war as a player does — a battle plan at the capital district and a
//      tactic each cycle — for AI attackers and AI defenders alike.
//   4c. TACTICS. Every worker loop, aiFleetTactics() works the player's fleet
//      orders: a stance (and a read) each round of a space battle, a post-
//      battle directive, MIL_COMBAT_RETREAT when outmatched; two mauled
//      battle groups home at the capital merge (MIL_MERGE_FLEETS) so the yard
//      can lay a fresh one; a battle group over its own siege bombards once
//      the shield is down (MIL_BOMBARD_PLANET, tech-gated); one carrying
//      Special Ops or Airborne raids the shield, the uplink or the guns
//      (MIL_COMMANDO_RAID); and a siege stalled past abandonStallSeconds and
//      still outnumbered is given up (MIL_LEAVE_SIEGE) while a fleet overhead
//      can lift the survivors. Not used, by choice: MIL_SPLIT_FLEET (a battle
//      group is sized to its yard plan, nothing to detach), AIR_LAUNCH_SORTIE
//      (the hull plans carry no strike craft), MIL_FLEET_STANCE (the belt AI
//      lurks its pickets through it; battle groups fight in the open).
//   5. PEACE. The AI offers peace (and accepts it — aiWarWantsPeace) when its
//      war has done what it was for: the transcendence window closed, the
//      prey is down to its last world; or when it has failed: no world taken
//      in WAR.peaceAfterDays, or its battle groups are broken.
//
// Warfleet ids end in `-war-N`: the expansion AI and the belt AI leave them
// alone (isWarfleetId), and they sort after the scout. MIL_BUILD_FLEET names a
// fleet `fleet-<faction>-<timestamp>`; the fleet builder renames it in the same
// drain, so the shell never shows up under the handler's id.

import { isCivilianFleet } from '../combat/civilian-ships';
import type { GameWorldState } from '@/lib/game-world-state';
import type { Fleet } from '@/lib/movement/types';
import { isAtWar, findActiveTreaty } from '@/lib/diplomacy/offer-service';
import { factionFleetPower } from '@/lib/diplomacy/gambit-service';
import { changeFleetCourse, isFleetOperational } from '@/lib/movement/movement-service';
import { isAIRunFaction, warEnemiesOf } from '@/lib/ai/belt-ambush-ai';
import { isTranscending } from '@/lib/victory/victory-service';
import { queueAIOrder, queueAdvisorOrder, hasQueuedAIOrder, type AIOrder } from '@/lib/ai/ai-orders';
import { isDelegated } from '@/lib/delegation/delegation-service';
import { checkOrderTechGate } from '@/lib/tech/order-gates';
import { POLITICAL_CAPITAL_COSTS } from '@/lib/actions/political-costs';
import { ACTION_DEFINITIONS } from '@/lib/actions/registry';
import { canCrossOrbit } from '@/lib/combat/siege/orbit-state';
import { isOrbitSuppressed } from '@/lib/orbital/orbital-service';
import { surfaceGuns } from '@/lib/combat/surface-guns';
import { raidersOf, type RaidTarget } from '@/lib/combat/commando-raid';
import { airDropForce, airDropMen, airDropTargets } from '@/lib/combat/siege/air-drop';
import { isPseudoEmpireId } from '@/lib/natives/natives';
import type { CombatStance, PostBattleDirective } from '@/lib/combat/combat-types';
import combatConfig from '@/lib/combat/combat-config.json';
import { fleetBuildQuote, hasPendingRecruits, hasQueuedFleetBuild, queueAIFleetBuild, queueAIFleetTopUp, yardCanLay } from '@/lib/ai/ai-fleet-orders';
import { fireNotification } from '@/lib/time/notification-hooks';
import { StrategicAIService } from '@/lib/ai/strategic-ai-service';
import { isUndergroundSeatId } from '@/lib/rebellion/rebellion-types';
import { CivilizationRegistry } from '@/lib/civilization/registry';
import type { BattlePlan } from '@/lib/combat/siege/battle-plans';
import type { Formation } from '@/lib/combat/siege/formations';
import type { Strongpoint } from '@/lib/combat/siege/strongpoints';
import { applyDefaultDefence, CAPITAL_PIECES } from '@/lib/combat/siege/defence-doctrine';
import { GENERAL_PROFILES, type GeneralTemperament, type PlayerTemperament } from '@/lib/ai/ground-general';
import { CAPITAL_SECTOR } from '@/lib/combat/siege/district-front';
import { commandGround } from '@/lib/ai/ground-general';
import { callInBlocked, queueCallIn } from '@/lib/combat/siege/call-ins';
import type { GroundMoment } from '@/lib/combat/siege/moments';
import { generateSurface } from '@/lib/planet-surface/generator';
import type { TacticalStanceId } from '@/lib/combat/siege/siege-types';

const DAY = 86400;

/** Tuning. Sim days throughout (four strategic ticks per day, 15 sim days per real day). */
export const WAR = {
    /** No AI declares in the first N sim days of a season (≈ 3 real days). */
    graceDays: 45,
    /**
     * Rivalry an AI must hold toward a target to declare. In a soak the worst
     * peacetime rivalries reach the low-to-mid 70s by day 120 (sanctions bite
     * at 60), so this is the top slice of real quarrels, not a hair trigger.
     */
    declareRivalry: 68,
    /** Militarist and Expansionist courts reach for the sword sooner. */
    hawkishDiscount: 8,
    /**
     * Opportunism. Most pairs never quarrel (a soak leaves them at the default
     * rivalry of 20 all season), so grievance alone gives a galaxy where only
     * the pariah is ever hated. A hawkish court — Militarist or Expansionist
     * posture, or a civilization whose doctrine is aggressive, mass assault or
     * decisive battle — also falls on a weak NEIGHBOUR it is not friends with,
     * no grievance needed.
     */
    preyRivalry: 20,
    /** …that close (lanes from its own worlds)… */
    preyHops: 5,
    /** …and that outmatched. */
    preyPowerAdvantage: 2,
    /**
     * Opportunism only goes after empires with colonies to lose. A one-world
     * empire — an idle player still on their capital — is never prey; it can
     * still be fought over a real grievance.
     */
    preyMinWorlds: 2,
    /** Any court will take a weak neighbour it already resents this much. */
    dovePreyRivalry: 50,
    /** Against an empire racing for Enlightenment. */
    transcendingDeclareRivalry: 50,
    /** At most this many AI courts go to war to stop one transcendence. */
    maxTranscendenceWars: 2,
    /** Its fleet power must be at least this multiple of the target's. */
    powerAdvantage: 1.3,
    /** Against a transcending empire it will fight at near parity. */
    transcendingPowerAdvantage: 0.9,
    /** Chance per tick an eligible AI actually declares (keeps the herd from moving at once). */
    declareChance: 0.25,
    /** Target must own a world within this many lanes of the AI's own space (capitals start 4-8 apart). */
    reachHops: 8,
    /** Sim days after a war ends (or starts) before the same AI declares again. */
    cooldownDays: 40,
    /** At most this many wars an AI starts itself. */
    maxOwnWars: 1,
    /** Warfleets an AI keeps at most. */
    maxWarfleets: 3,
    /** Without taking a world for this long, an AI sues for peace. */
    peaceAfterDays: 60,
    /** Days between an AI's peace offers to the same enemy. */
    peaceOfferEveryDays: 10,
    /** A warfleet below this strength breaks off and goes home. */
    retreatStrength: 0.35,
    /** Sim seconds between orbital volleys from one fleet (one per worker save, roughly). */
    volleyEverySeconds: 1800,
    /** Sim seconds between reinforcements of one AI siege from one fleet. */
    reinforceEverySeconds: 86400,
    /** A siege that gains no ground for this long is reinforced regardless. */
    stallSeconds: 2 * 86400,
    /** Reinforce while the landing holds less than this multiple of the defenders' strength. */
    reinforceBelowRatio: 1.5,
    /**
     * A relief fleet is sent to a besieged own world only when it is at
     * least this strong relative to the blockading power; nobody flies into
     * a blockade twice their size.
     */
    reliefMinPowerRatio: 0.8,
    /**
     * Sim days an AI's battle groups muster after IT declares, before they
     * sail (~5 real hours): the defender hears the declaration first and has
     * time to answer. Wars declared on the AI get no such pause.
     */
    musterDays: 3,
    /** An empire's last world is safe from AI invasion for this long into the season. */
    protectLastWorldDays: 90,
    /**
     * A siege that has gained no ground for this long, despite the daily
     * reinforcements, and whose landing is still outnumbered, is given up:
     * MIL_LEAVE_SIEGE, survivors lifted off by the fleet overhead.
     */
    abandonStallSeconds: 6 * 86400,
    /** A world given up on is not chosen as a target again for this many sim days. */
    abandonCooldownDays: 10,
    /** In a space battle, break off (MIL_COMBAT_RETREAT) below this share of the enemy's power… */
    combatRetreatRatio: 0.5,
    /** …once this many rounds have shown it is not a fluke. */
    combatRetreatAfterRounds: 2,
    /** Post-battle directive: pursue when this much stronger, orderly retreat when weaker than 1/this. */
    pursueRatio: 1.5,
    /** Two battle groups parked at the capital, both below this strength, merge into one. */
    mergeBelowStrength: 0.75,
} as const;

/** Hull mix by the capital yard's tier. Lowercase ship classes (lib/combat/ship-registry). */
const WARFLEET_BY_TIER: Array<{ tier: number; composition: Record<string, number> }> = [
    { tier: 3, composition: { cruiser: 3, battleship: 2 } },
    { tier: 2, composition: { destroyer: 4, cruiser: 3 } },
    { tier: 1, composition: { corvette: 4, destroyer: 4 } },
    // Before the Spaceyard: the starting Fleet Drydock lays only light hulls.
    { tier: 0, composition: { patrol: 4, corvette: 5 } },
];

const NON_EMPIRES = new Set(['faction-pirates', 'faction-neutral']);

export function isWarfleetId(id: string): boolean {
    return /-war-\d+$/.test(id);
}

export interface AIWarMission {
    targetPlanetId: string;
    targetSystemId: string;
    enemyId: string;
    assignedAt: number;
    lastVolleyAt?: number;
    /** Best share of the surface held in this siege, and when it was reached. */
    bestShare?: number;
    bestShareAt?: number;
    /** A relief mission: break the blockade over one of our own besieged worlds. */
    relief?: boolean;
}

interface AIWarRecord {
    /** enemyId → when this AI declared on them. */
    declared: Record<string, number>;
    /** enemyId → when the war was last seen running (to stamp its end). */
    lastAtWar: Record<string, number>;
    /** Last time any of its own wars started or ended. */
    lastWarChange: number;
    /** enemyId → last world taken from them. */
    lastCapture: Record<string, number>;
    /** enemyId → last peace offer sent. */
    lastPeaceOffer: Record<string, number>;
    /** enemyId → why this AI declared (absent for wars declared on it). */
    motive?: Record<string, WarMotive>;
    /** planetId → when this AI gave up its siege there (MIL_LEAVE_SIEGE). */
    abandoned?: Record<string, number>;
}

interface AIWarState {
    firstSeenSeconds: number;
    factions: Record<string, AIWarRecord>;
}

function warState(world: GameWorldState): AIWarState {
    const w = world as any;
    if (!w.aiWar || typeof w.aiWar !== 'object') {
        w.aiWar = { firstSeenSeconds: world.nowSeconds, factions: {} };
    }
    return w.aiWar as AIWarState;
}

function recordFor(world: GameWorldState, factionId: string): AIWarRecord {
    const state = warState(world);
    return state.factions[factionId] ??= { declared: {}, lastAtWar: {}, lastWarChange: 0, lastCapture: {}, lastPeaceOffer: {} };
}

/** Sim seconds since the season opened (or since this module first ran). */
export function seasonAgeSeconds(world: GameWorldState): number {
    const season = (world as any).activeSeason;
    const opened = season?.activatesAt ? Date.parse(season.activatesAt) / 1000 : NaN;
    const start = Number.isFinite(opened) && opened <= world.nowSeconds ? opened : warState(world).firstSeenSeconds;
    return world.nowSeconds - start;
}

function rivalry(world: GameWorldState, a: string, b: string): number {
    const r = world.rivalries.get(`rivalry-${a}-${b}`) ?? world.rivalries.get(`rivalry-${b}-${a}`);
    return r?.rivalryScore ?? 20;
}

function isEmpire(world: GameWorldState, id: string): boolean {
    return !NON_EMPIRES.has(id) && !isUndergroundSeatId(id) && world.economy.factions.has(id);
}

function planetsOf(world: GameWorldState, factionId: string): any[] {
    return [...world.construction.planets.values()].filter(p => p.ownerId === factionId);
}

/** Lanes from any system `factionId` owns a world in, by BFS — systemId → hops. */
function hopsFromTerritory(world: GameWorldState, factionId: string, maxHops: number): Map<string, number> {
    const dist = new Map<string, number>();
    let frontier = [...new Set(planetsOf(world, factionId).map(p => p.systemId).filter(Boolean))].sort();
    for (const id of frontier) dist.set(id, 0);
    for (let hop = 1; hop <= maxHops && frontier.length > 0; hop++) {
        const next: string[] = [];
        for (const id of frontier) {
            for (const n of [...(world.movement.systems.get(id)?.hyperlaneNeighbors ?? [])].sort()) {
                if (dist.has(n)) continue;
                dist.set(n, hop);
                next.push(n);
            }
        }
        frontier = next;
    }
    return dist;
}

/** What MIL_BUILD_FLEET plus the hull recruits will charge, and the finished rating (lib/ai/ai-fleet-orders). */
export function warfleetQuote(composition: Record<string, number>): { cost: Record<string, number>; power: number } {
    const { cost, power } = fleetBuildQuote(composition);
    return { cost, power };
}

function canAfford(reserves: Record<string, number> | undefined, cost: Record<string, number>, headroom: number): boolean {
    // An untracked reserve key is free, as the order handlers charge it.
    return !!reserves && Object.entries(cost).every(([k, v]) => reserves[k] === undefined || reserves[k] >= v * headroom);
}

function warfleetsOf(world: GameWorldState, factionId: string): Fleet[] {
    return [...world.movement.fleets.values()]
        .filter(f => f.factionId === factionId && isWarfleetId(f.id))
        .sort((a, b) => a.id.localeCompare(b.id));
}

/** A battle group still waiting on its hulls: it stays home and is not counted as broken. */
function isFitting(world: GameWorldState, f: Fleet): boolean {
    return hasPendingRecruits(world, f.id) || hasQueuedFleetBuild(world, f.factionId, f.id);
}

/** The biggest hull mix the capital yard can lay right now. */
function warfleetPlanFor(world: GameWorldState, factionId: string, capital: string) {
    return WARFLEET_BY_TIER.find(p => yardCanLay(world, factionId, capital, p.composition)) ?? null;
}

/**
 * Order a battle group built at the capital through the player's orders
 * (MIL_BUILD_FLEET + MIL_RECRUIT_FORMATION_UNIT). Returns the id it will
 * carry, or null when the yard cannot lay any plan or the treasury cannot
 * cover twice the price. Nothing exists until the worker drains the order.
 */
function orderWarfleet(world: GameWorldState, factionId: string): string | null {
    return commissionWarfleet(world, factionId);
}

/**
 * What a battle group would be, and cost, for this faction right now — the
 * advisors' proposal quotes it. Null when the capital yard can lay nothing.
 */
export function warfleetQuoteFor(world: GameWorldState, factionId: string): { composition: Record<string, number>; cost: Record<string, number>; power: number } | null {
    const capital = (world.economy.factions.get(factionId) as any)?.capitalSystemId;
    if (!capital || !world.movement.systems.has(capital)) return null;
    const plan = warfleetPlanFor(world, factionId, capital);
    return plan ? { composition: { ...plan.composition }, ...warfleetQuote(plan.composition) } : null;
}

/**
 * Commission a battle group through the player's own orders. `enqueue` is
 * queueAIOrder for an AI empire (the default) and queueAdvisorOrder when a
 * human approved the advisors' proposal (scripts/game-loop.ts, 'warfleet').
 */
export function commissionWarfleet(world: GameWorldState, factionId: string, enqueue: typeof queueAIOrder = queueAIOrder): string | null {
    const faction = world.economy.factions.get(factionId) as any;
    const capital = faction?.capitalSystemId;
    if (!faction || !capital || !world.movement.systems.has(capital)) return null;
    const plan = warfleetPlanFor(world, factionId, capital);
    if (!plan) return null;
    if (!canAfford(faction.reserves, warfleetQuote(plan.composition).cost, 2)) return null;

    const used = new Set(warfleetsOf(world, factionId).map(f => f.id));
    let ordinal = 1;
    while (used.has(`fleet-${factionId}-war-${ordinal}`)) ordinal++;
    const id = `fleet-${factionId}-war-${ordinal}`;
    const queued = queueAIFleetBuild(world, {
        factionId,
        fleetId: id,
        name: `${faction.name ?? factionId} Battle Group ${ordinal}`,
        composition: { ...plan.composition },
        systemId: capital,
        reason: `battle group ${ordinal}: ${Object.entries(plan.composition).map(([c, n]) => `${n} ${c}`).join(', ')}`,
        // The war AI's doctrine: offensive, and home to refit when mauled.
        shapeFleet: (fleet: any) => ({
            postureId: 'Aggressive',
            doctrine: { ...fleet.doctrine, type: 'Offensive', retreatThreshold: WAR.retreatStrength },
        }),
    }, enqueue);
    return queued ? id : null;
}

// ─── 1. Declaring ────────────────────────────────────────────────────────────

export type WarMotive = 'transcendence' | 'grievance' | 'opportunity';
export interface WarCandidate { targetId: string; rivalry: number; transcending: boolean; motive: WarMotive; ourPower: number; theirPower: number }

const HAWK_DOCTRINES = new Set(['aggressive', 'mass_assault', 'decisive_battle']);

/** Militarist/Expansionist posture, or a civilization built for offensive war. */
export function isHawkish(world: GameWorldState, factionId: string): boolean {
    const posture = String((world.movement.empirePostures.get(factionId) as any)?.current ?? '');
    if (posture === 'Militarist' || posture === 'Expansionist') return true;
    if (posture === 'Pacifist') return false;
    const civId = (world.economy.factions.get(factionId) as any)?.civilizationId;
    const military: string[] = (civId ? (CivilizationRegistry.getCivilization(civId) as any)?.doctrineBiases?.military : null) ?? [];
    return military.some(b => HAWK_DOCTRINES.has(b));
}

function friendly(world: GameWorldState, a: string, b: string): boolean {
    if (findActiveTreaty(world, a, b, 'non_aggression') || findActiveTreaty(world, a, b, 'mutual_defense')) return true;
    for (const pact of (world as any).tradePacts?.values?.() ?? []) {
        if ([pact.empireAId, pact.empireBId].includes(a) && [pact.empireAId, pact.empireBId].includes(b)) return true;
    }
    return false;
}

/** Who this AI would go to war with right now, best first. Exported for probes. */
export function warCandidates(world: GameWorldState, factionId: string): WarCandidate[] {
    const reach = hopsFromTerritory(world, factionId, WAR.reachHops);
    const hawk = isHawkish(world, factionId);
    const ourPower = factionFleetPower(world, factionId)
        + warfleetQuote(WARFLEET_BY_TIER[WARFLEET_BY_TIER.length - 1].composition).power * (canAffordAnyWarfleet(world, factionId) ? 1 : 0);
    const out: WarCandidate[] = [];
    for (const targetId of world.economy.factions.keys()) {
        if (targetId === factionId || !isEmpire(world, targetId)) continue;
        if (isAtWar(world, factionId, targetId)) continue;
        if (findActiveTreaty(world, factionId, targetId, 'non_aggression')) continue;
        const transcending = isTranscending(world, targetId);
        const score = rivalry(world, factionId, targetId);
        const theirWorlds = planetsOf(world, targetId);
        if (theirWorlds.length === 0) continue;
        const nearest = Math.min(...theirWorlds.map(p => reach.get(p.systemId) ?? Infinity));
        if (!Number.isFinite(nearest)) continue;
        const theirPower = Math.max(1, factionFleetPower(world, targetId));

        let motive: WarMotive | null = null;
        if (transcending) {
            if (score >= WAR.transcendingDeclareRivalry && ourPower >= theirPower * WAR.transcendingPowerAdvantage
                && transcendenceWarsOn(world, targetId) < WAR.maxTranscendenceWars) motive = 'transcendence';
        } else if (score >= WAR.declareRivalry - (hawk ? WAR.hawkishDiscount : 0) && ourPower >= theirPower * WAR.powerAdvantage) {
            motive = 'grievance';
        } else if (theirWorlds.length >= WAR.preyMinWorlds && nearest <= WAR.preyHops && ourPower >= theirPower * WAR.preyPowerAdvantage
            && score >= (hawk ? WAR.preyRivalry : WAR.dovePreyRivalry) && !friendly(world, factionId, targetId)) {
            motive = 'opportunity';
        }
        if (!motive) continue;
        out.push({ targetId, rivalry: score, transcending, motive, ourPower, theirPower });
    }
    const rank: Record<WarMotive, number> = { transcendence: 0, grievance: 1, opportunity: 2 };
    return out.sort((a, b) => rank[a.motive] - rank[b.motive]
        || b.rivalry - a.rivalry || a.theirPower - b.theirPower || a.targetId.localeCompare(b.targetId));
}

/** AI courts already at war with this empire to stop its transcendence. */
function transcendenceWarsOn(world: GameWorldState, targetId: string): number {
    let n = 0;
    for (const [id, rec] of Object.entries(warState(world).factions)) {
        if (rec.motive?.[targetId] === 'transcendence' && isAtWar(world, id, targetId)) n++;
    }
    return n;
}

function canAffordAnyWarfleet(world: GameWorldState, factionId: string): boolean {
    const reserves = (world.economy.factions.get(factionId) as any)?.reserves;
    return canAfford(reserves, warfleetQuote(WARFLEET_BY_TIER[WARFLEET_BY_TIER.length - 1].composition).cost, 2);
}

function nameOf(world: GameWorldState, id: string): string {
    return (world.economy.factions.get(id) as any)?.name ?? id;
}

/**
 * Per-empire war weariness: the government's own (cohesion-service) when it
 * has one, the galaxy-wide figure otherwise — the same read politics-service
 * uses. The galaxy-wide number alone made every AI court tire of every war on
 * the same tick.
 */
export function warFatigueOf(world: GameWorldState, factionId: string): number {
    const own = (world as any).government?.get?.(factionId)?.warFatigue;
    return Number.isFinite(own) ? own : Number(world.shared?.warFatigue ?? 0);
}

/**
 * Declare through the player's own DIP_DECLARE_WAR order (lib/ai/ai-orders.ts):
 * the tech gate, the Bloodmoon ceasefire, the Buthari first-strike gate, the
 * Leo-pantheri honour price, public support and both deed ledgers all apply.
 * The war AI's books and the victim's notice are written only once the handler
 * has actually put the two at war — a refused declaration leaves no trace.
 */
export function aiDeclareWar(world: GameWorldState, factionId: string, targetId: string, motive: WarMotive = 'grievance'): boolean {
    return queueAIOrder(world, {
        factionId,
        actionId: 'DIP_DECLARE_WAR',
        payload: { targetFactionId: targetId },
        reason: `war of ${motive} on ${targetId}`,
        onDone: (w: GameWorldState) => {
            if (!isAtWar(w, factionId, targetId)) {
                console.log(`[War AI] ${factionId}'s declaration on ${targetId} was refused.`);
                return;
            }
            bookDeclaration(w, factionId, targetId, motive);
        },
    });
}

function bookDeclaration(world: GameWorldState, factionId: string, targetId: string, motive: WarMotive): void {
    const rec = recordFor(world, factionId);
    rec.declared[targetId] = world.nowSeconds;
    (rec.motive ??= {})[targetId] = motive;
    rec.lastAtWar[targetId] = world.nowSeconds;
    rec.lastWarChange = world.nowSeconds;
    const stamp = new Date(world.nowSeconds * 1000).toISOString();
    fireNotification({
        id: `ai-war-${factionId}-${targetId}-${world.nowSeconds}`,
        factionId: targetId,
        category: 'military',
        priority: 'urgent',
        title: `${nameOf(world, factionId).toUpperCase()} DECLARES WAR`,
        body: `${nameOf(world, factionId)} has declared war on you. Expect their battle groups on your border; anything you park in their path will fight.`,
        createdAt: stamp,
        read: false,
        linkToTab: 'map',
        payload: { factionId },
    } as any);
    console.log(`[War AI] ${factionId} declared war on ${targetId}.`);
}

// ─── 3. Campaigning ──────────────────────────────────────────────────────────

function isCapitalWorld(world: GameWorldState, planet: any): boolean {
    if (planet.planetType === 'capital' || planet.tags?.includes?.('capital')) return true;
    const capitalSystem = (world.economy.factions.get(planet.ownerId) as any)?.capitalSystemId;
    return !!capitalSystem && planet.systemId === capitalSystem && !planet.tags?.includes?.('colony');
}

/** Nearest world an enemy holds, by lanes from `fromSystemId`. */
function nearestEnemyWorld(world: GameWorldState, fromSystemId: string, enemies: ReadonlySet<string>, factionId: string): any | null {
    const ageOk = seasonAgeSeconds(world) >= WAR.protectLastWorldDays * DAY;
    const motives = recordFor(world, factionId).motive ?? {};
    const abandoned = recordFor(world, factionId).abandoned ?? {};
    const holdings = new Map<string, any[]>();
    const worldCount = new Map<string, number>();
    for (const p of world.construction.planets.values() as Iterable<any>) {
        if (!p.ownerId || !enemies.has(p.ownerId)) continue;
        worldCount.set(p.ownerId, (worldCount.get(p.ownerId) ?? 0) + 1);
    }
    for (const p of world.construction.planets.values() as Iterable<any>) {
        if (!p.ownerId || !enemies.has(p.ownerId) || !p.systemId) continue;
        // A last world: never in a war of opportunity (that war is for
        // colonies), and in any war only once the season is old enough.
        if ((worldCount.get(p.ownerId) ?? 0) <= 1 && (!ageOk || motives[p.ownerId] === 'opportunity')) continue;
        // Colonies first: a capital is only a target once it is all they hold.
        if (isCapitalWorld(world, p) && (worldCount.get(p.ownerId) ?? 0) > 1) continue;
        if (p.siege && p.siege.attackerEmpireId && p.siege.attackerEmpireId !== factionId) continue;
        // A siege we gave up: not straight back into the same meat grinder.
        if (world.nowSeconds - (abandoned[p.id] ?? -Infinity) < WAR.abandonCooldownDays * DAY) continue;
        const list = holdings.get(p.systemId) ?? [];
        list.push(p);
        holdings.set(p.systemId, list);
    }
    if (holdings.size === 0) return null;
    const seen = new Set<string>([fromSystemId]);
    let frontier = [fromSystemId];
    for (let hop = 0; hop <= 30 && frontier.length > 0; hop++) {
        const hits = frontier.filter(id => holdings.has(id)).sort();
        if (hits.length > 0) {
            // Weakest-held world in the nearest system: fewest defences first.
            const choices = holdings.get(hits[0])!.sort((a, b) => (a.stability ?? 0) - (b.stability ?? 0) || a.id.localeCompare(b.id));
            return choices[0];
        }
        const next: string[] = [];
        for (const id of frontier) {
            for (const n of [...(world.movement.systems.get(id)?.hyperlaneNeighbors ?? [])].sort()) {
                if (seen.has(n)) continue;
                seen.add(n);
                next.push(n);
            }
        }
        frontier = next;
    }
    return null;
}

function missionOf(f: Fleet): AIWarMission | null {
    return ((f as any).aiMission as AIWarMission | undefined) ?? null;
}

function setMission(world: GameWorldState, f: Fleet, mission: AIWarMission | null): Fleet {
    const updated = { ...f } as any;
    if (mission) updated.aiMission = mission; else delete updated.aiMission;
    world.movement.fleets.set(f.id, updated);
    return updated;
}

function sendTo(world: GameWorldState, f: Fleet, systemId: string, planetId: string | null): boolean {
    if (f.currentSystemId === systemId && !f.destinationSystemId) return true;
    if (f.destinationSystemId === systemId) return true;
    let updated: Fleet;
    try {
        updated = changeFleetCourse(f, systemId, 'hyperlane', world.movement);
    } catch {
        return false;
    }
    if (updated === f) return false; // no route
    (updated as any).orbitingPlanetId = null;
    (updated as any).arrivalOrbitPlanetId = planetId;
    world.movement.fleets.set(f.id, updated);
    return true;
}

export interface WarTurn {
    factionId: string;
    declared: string | null;
    commissioned: string | null;
    missions: Array<{ fleetId: string; planetId: string }>;
    retreated: string[];
    peaceOffered: string | null;
}

/** One faction's war turn. Exported so probes can drive a single faction. */
export function aiWarTurn(world: GameWorldState, factionId: string): WarTurn {
    const turn: WarTurn = { factionId, declared: null, commissioned: null, missions: [], retreated: [], peaceOffered: null };
    const rec = recordFor(world, factionId);
    const enemies = new Set([...warEnemiesOf(world as any, factionId)].filter(id => isEmpire(world, id)));

    // Wars that ended since last turn start the cooldown.
    for (const id of Object.keys(rec.lastAtWar)) {
        if (!enemies.has(id)) {
            delete rec.lastAtWar[id];
            if (rec.motive) delete rec.motive[id];
            rec.lastWarChange = world.nowSeconds;
        }
    }
    for (const id of enemies) rec.lastAtWar[id] = world.nowSeconds;

    // ── 1. Declare ──────────────────────────────────────────────────────────
    const ownWars = Object.keys(rec.declared).filter(id => enemies.has(id)).length;
    const pastGrace = seasonAgeSeconds(world) >= WAR.graceDays * DAY;
    const offCooldown = world.nowSeconds - rec.lastWarChange >= WAR.cooldownDays * DAY || rec.lastWarChange === 0;
    let candidate: WarCandidate | undefined;
    if (pastGrace && offCooldown && ownWars < WAR.maxOwnWars && warFatigueOf(world, factionId) < 40) {
        const stance = StrategicAIService.assessStance(factionId, world).stance;
        const pool = warCandidates(world, factionId);
        // A transcending target overrides the stance check: even a court in
        // 'consolidating' shape will fight to stop the clock.
        candidate = pool.find(c => c.transcending) ?? (stance === 'normal' ? pool[0] : undefined);
        const chance = candidate?.motive === 'transcendence' ? WAR.declareChance * 2
            : candidate?.motive === 'opportunity' ? WAR.declareChance / 2 : WAR.declareChance;
        // Queued, not yet landed: the war begins when the worker drains the
        // AI orders (same strategic tick). Battle groups muster on the
        // candidate below either way, and sail only after musterDays.
        if (candidate && Math.random() < chance && aiDeclareWar(world, factionId, candidate.targetId, candidate.motive)) {
            turn.declared = candidate.targetId;
        }
    }

    // ── 2. Arm ──────────────────────────────────────────────────────────────
    const capital = (world.economy.factions.get(factionId) as any)?.capitalSystemId as string | undefined;
    let fleets = warfleetsOf(world, factionId);
    // One build in flight at a time: a battle group on the slip (or still in
    // the outbox) counts toward the cap, so nothing is ordered twice.
    const wantFleets = enemies.size > 0 ? WAR.maxWarfleets : candidate ? 1 : 0;
    const building = fleets.some(f => isFitting(world, f))
        || hasQueuedFleetBuild(world, factionId, /-war-\d+$/);
    if (fleets.length < wantFleets && !building) {
        const ordered = orderWarfleet(world, factionId);
        if (ordered) {
            turn.commissioned = ordered;
            console.log(`[War AI] ${factionId} orders ${ordered} built at its capital.`);
        }
    }
    // A battle group home at the yard with hulls missing (a refused recruit
    // left it short) is filled back up to the plan, through the same order.
    if (capital) {
        const plan = warfleetPlanFor(world, factionId, capital);
        const reserves = (world.economy.factions.get(factionId) as any)?.reserves;
        for (const f of fleets) {
            if (!plan || isFitting(world, f) || f.destinationSystemId || f.currentSystemId !== capital) continue;
            const missing: Record<string, number> = {};
            for (const [cls, n] of Object.entries(plan.composition)) {
                const short = n - Number((f.composition as any)?.[cls] ?? 0);
                if (short > 0) missing[cls] = short;
            }
            const ships = Object.values(f.composition ?? {}).reduce((a: number, n: any) => a + (Number(n) || 0), 0);
            const planned = Object.values(plan.composition).reduce((a, n) => a + n, 0);
            // Only a fleet short of the plan as a whole; a different but full mix stays as it is.
            if (ships >= planned || Object.keys(missing).length === 0) continue;
            // The quote includes a shell fee a top-up does not pay: a little caution.
            if (!canAfford(reserves, fleetBuildQuote(missing).cost, 2)) continue;
            queueAIFleetTopUp(world, factionId, f, plan.composition);
        }
    }

    // ── 3. Campaign ─────────────────────────────────────────────────────────
    // Enemies whose muster is over: anyone who declared on us at once; anyone
    // we declared on once musterDays have passed.
    const campaignEnemies = new Set([...enemies].filter(id =>
        world.nowSeconds - (rec.declared[id] ?? -Infinity) >= WAR.musterDays * DAY));

    // ── 3a. Relief ──────────────────────────────────────────────────────────
    // A besieged own world comes before any campaign: the strongest idle
    // warfleet that can match the blockade goes to break it. The ground war
    // below decides the rest — with the orbit lost the beachhead starves and
    // the garrison can be reinforced.
    const relieved = new Set<string>();
    for (const planet of planetsOf(world, factionId)) {
        const siege = planet.siege;
        if (!siege || siege.defenderEmpireId !== factionId) continue;
        const covered = fleets.some(f => (f.currentSystemId === planet.systemId && !f.destinationSystemId)
            || f.destinationSystemId === planet.systemId
            || missionOf(f)?.targetPlanetId === planet.id);
        if (covered) continue;
        const blockade = Number(siege.orbit?.attackerPower ?? 0);
        const candidates = fleets
            .filter(f => isFleetOperational(f) && !isFitting(world, f) && (f.strength ?? 1) >= WAR.retreatStrength && !f.destinationSystemId && !relieved.has(f.id))
            .filter(f => (f.basePower ?? 0) * (f.strength ?? 1) >= blockade * WAR.reliefMinPowerRatio)
            .sort((a, b) => (b.basePower ?? 0) * (b.strength ?? 1) - (a.basePower ?? 0) * (a.strength ?? 1));
        const relief = candidates[0];
        if (!relief) continue;
        const sent = setMission(world, relief, {
            targetPlanetId: planet.id,
            targetSystemId: planet.systemId,
            enemyId: siege.attackerEmpireId,
            assignedAt: world.nowSeconds,
            relief: true,
        });
        if (sendTo(world, sent, planet.systemId, planet.id)) {
            relieved.add(relief.id);
            turn.missions.push({ fleetId: relief.id, planetId: planet.id });
            console.log(`[War AI] ${factionId} sends ${(relief as any).name ?? relief.id} to relieve ${planet.name}.`);
        } else {
            setMission(world, world.movement.fleets.get(relief.id)!, null);
        }
    }
    fleets = warfleetsOf(world, factionId);

    for (const f0 of fleets) {
        let f = f0;
        if (!isFleetOperational(f)) continue;
        // Still on the slip: it sails when its last hull is laid.
        if (isFitting(world, f)) continue;
        const mission = missionOf(f);
        // A relief fleet stays on station over its world while the siege
        // lasts, whatever the campaign wants.
        if (mission?.relief) {
            const home = world.construction.planets.get(mission.targetPlanetId) as any;
            if (home?.siege && home.siege.defenderEmpireId === factionId) {
                if (!f.destinationSystemId && f.currentSystemId !== mission.targetSystemId) sendTo(world, f, mission.targetSystemId, mission.targetPlanetId);
                continue;
            }
            f = setMission(world, f, null);
        }

        // Mauled → home to refit, mission dropped.
        if ((f.strength ?? 1) < WAR.retreatStrength) {
            if (mission) f = setMission(world, f, null);
            if (capital && f.currentSystemId !== capital && f.destinationSystemId !== capital) {
                sendTo(world, f, capital, null);
                turn.retreated.push(f.id);
            }
            continue;
        }

        if (campaignEnemies.size === 0) {
            if (mission) f = setMission(world, f, null);
            if (capital && !f.destinationSystemId && f.currentSystemId !== capital) sendTo(world, f, capital, null);
            continue;
        }

        // A mission stays live while its world is still an enemy's.
        const target = mission ? world.construction.planets.get(mission.targetPlanetId) as any : null;
        if (mission && target && campaignEnemies.has(target.ownerId)) {
            if (!f.destinationSystemId && f.currentSystemId !== mission.targetSystemId) {
                if (!sendTo(world, f, mission.targetSystemId, mission.targetPlanetId)) setMission(world, f, null);
            }
            continue;
        }
        if (mission && target && target.ownerId === factionId) {
            rec.lastCapture[mission.enemyId] = world.nowSeconds;
        }
        if (f.destinationSystemId) continue; // en route somewhere; re-task on arrival

        const from = f.currentSystemId ?? capital;
        if (!from) continue;
        const goal = nearestEnemyWorld(world, from, campaignEnemies, factionId);
        if (!goal) { if (mission) setMission(world, f, null); continue; }
        f = setMission(world, f, {
            targetPlanetId: goal.id,
            targetSystemId: goal.systemId,
            enemyId: goal.ownerId,
            assignedAt: world.nowSeconds,
        });
        if (sendTo(world, f, goal.systemId, goal.id)) {
            turn.missions.push({ fleetId: f.id, planetId: goal.id });
        } else {
            setMission(world, world.movement.fleets.get(f.id)!, null);
        }
    }

    // ── 5. Peace ────────────────────────────────────────────────────────────
    for (const enemyId of [...enemies].sort()) {
        if (!aiWarWantsPeace(world, factionId, enemyId)) continue;
        const last = rec.lastPeaceOffer[enemyId] ?? 0;
        if (world.nowSeconds - last < WAR.peaceOfferEveryDays * DAY) continue;
        rec.lastPeaceOffer[enemyId] = world.nowSeconds;
        // The player's DIP_OFFER_PEACE: public support and ideology drift apply.
        if (queueAIOrder(world, { factionId, actionId: 'DIP_OFFER_PEACE', payload: { targetFactionId: enemyId }, reason: `sues ${enemyId} for peace` })) {
            turn.peaceOffered = enemyId;
        }
        break;
    }
    return turn;
}

/**
 * Whether this AI is done with a war: it has dragged on past peaceAfterDays
 * without a world taken, or the AI has no warfleet left standing. The
 * diplomatic AI accepts a peace offer on the same test.
 */
export function aiWarWantsPeace(world: GameWorldState, factionId: string, enemyId: string): boolean {
    if (!isAtWar(world, factionId, enemyId)) return false;
    const rec = recordFor(world, factionId);
    const began = rec.declared[enemyId] ?? Object.values(rec.lastAtWar).reduce((a, b) => Math.min(a, b), world.nowSeconds);
    const lastWin = Math.max(began, rec.lastCapture[enemyId] ?? 0);
    const stale = world.nowSeconds - lastWin >= WAR.peaceAfterDays * DAY;
    const motive = rec.motive?.[enemyId];
    // A war to stop a transcendence is over when the window is.
    if (motive === 'transcendence' && !isTranscending(world, enemyId)) return true;
    // A war of opportunity is over once only their last world is left.
    if (motive === 'opportunity' && planetsOf(world, enemyId).length <= 1) return true;
    const broken = warfleetsOf(world, factionId).every(f => !isFitting(world, f) && ((f.strength ?? 1) < WAR.retreatStrength || !isFleetOperational(f)))
        && world.nowSeconds - began >= 10 * DAY;
    return stale || broken;
}

/** Every AI-run faction takes its war turn. Never throws for one faction's sake. */
export function tickAIWar(world: GameWorldState): WarTurn[] {
    const turns: WarTurn[] = [];
    if (!Array.isArray((world as any).claimedFactionIds)) return turns;
    warState(world);
    for (const factionId of [...world.economy.factions.keys()].sort()) {
        if (!isAIRunFaction(world as any, factionId) || !isEmpire(world, factionId)) continue;
        try {
            turns.push(aiWarTurn(world, factionId));
        } catch (e) {
            console.error(`[War AI] ${factionId} turn failed:`, e);
        }
    }
    return turns;
}

// ─── 4. Invading (every worker loop) ─────────────────────────────────────────

export interface AIInvasionOrder { factionId: string; payload: { fleetId: string; planetId: string; systemId: string } }

/**
 * Warfleets parked on their target with the system clear of hostile fleets.
 * The worker runs each through executeOrder('MIL_INVASION_PLANET') — the
 * player's handler, so orbit, siege and capture follow the same rules. A fleet
 * fires one volley per volleyEverySeconds. Once its own siege is running it
 * only re-issues the order to reinforce (the handler lands a fresh force each
 * time), and only while the landing is outnumbered, once a sim day.
 */
export function aiInvasionOrders(world: GameWorldState): AIInvasionOrder[] {
    const out: AIInvasionOrder[] = [];
    if (!Array.isArray((world as any).claimedFactionIds)) return out;
    for (const f of world.movement.fleets.values()) {
        if (!isWarfleetId(f.id) || !isAIRunFaction(world as any, f.factionId)) continue;
        const mission = missionOf(f);
        if (!mission || f.destinationSystemId || f.currentSystemId !== mission.targetSystemId) continue;
        if (!isFleetOperational(f) || (f.strength ?? 1) < WAR.retreatStrength) continue;
        const planet = world.construction.planets.get(mission.targetPlanetId) as any;
        if (!planet || !planet.ownerId || planet.ownerId === f.factionId) continue;
        if (!isAtWar(world, f.factionId, planet.ownerId)) continue;
        if (planet.siege) {
            // Someone else's siege: stand off. Our own: reinforce it when the
            // landing is outnumbered on the board, at most once a sim day.
            if (planet.siege.attackerEmpireId !== f.factionId) continue;
            if (mission.lastVolleyAt && world.nowSeconds - mission.lastVolleyAt < WAR.reinforceEverySeconds) continue;
            // Progress is the share of the surface held; a landing that has
            // gained nothing for STALL_SECONDS is stuck (pieces that cannot
            // reach the capital count for nothing) and gets fresh troops too.
            const share = Number(planet.siege.defenderState?.occupationProgress ?? 0);
            if (mission.bestShare === undefined || share > mission.bestShare) {
                mission.bestShare = share;
                mission.bestShareAt = world.nowSeconds;
            }
            const stalled = world.nowSeconds - (mission.bestShareAt ?? world.nowSeconds) >= WAR.stallSeconds;
            if (!stalled && !siegeNeedsReinforcement(planet.siege)) continue;
            if (stalled) mission.bestShareAt = world.nowSeconds; // one reinforcement per stall
        } else if (mission.lastVolleyAt && world.nowSeconds - mission.lastVolleyAt < WAR.volleyEverySeconds) continue;
        if (hostileFleetHere(world, f)) continue;
        mission.lastVolleyAt = world.nowSeconds;
        out.push({ factionId: f.factionId, payload: { fleetId: f.id, planetId: planet.id, systemId: mission.targetSystemId } });
    }
    return out;
}

function siegeNeedsReinforcement(siege: any): boolean {
    const { attacker, defender } = siegeStrengths(siege);
    return attacker < defender * WAR.reinforceBelowRatio;
}

// ─── 4b. Commanding the ground war (every worker loop) ───────────────────────

/**
 * The ground general's dice for one side of one siege in one cycle: the same
 * world plays out the same way, so a replay or a probe is reproducible.
 */
function generalRng(planetId: string, salt: string, cycle: number): () => number {
    let h = 2166136261;
    for (const ch of `${planetId}:${salt}:${cycle}`) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619); }
    let x = h >>> 0;
    return () => { x = (Math.imul(x, 1664525) + 1013904223) >>> 0; return x / 4294967296; };
}

/** Chance per cycle that an AI commander makes a stance read. */
const AI_READ_CHANCE = 0.5;

/**
 * The ground war is positional: formations only move when ordered or assigned
 * to an executing battle plan, and a side that picks no tactic fights every
 * cycle in DEFENSIVE_HOLD. A player does both through MIL_SIEGE_PLAN and the
 * tactic order; the AI did neither, so every AI landing sat on its beachhead
 * forever and an AI defender never manned its front. Each loop, for every
 * siege with an AI-run side, the ground general (lib/ai/ground-general.ts)
 * reads the war through that side's fog and orders every formation:
 *   - attacker: masses on the one or two districts with the best odds, pins
 *     the rest of the line, pulls broken pieces back, keeps a reserve;
 *   - defender: the shared doctrine, plus counter-attacks on weak invader pieces;
 *   - both, once per cycle: a stance and read, answers to its moments, call-ins.
 */
/** The general a player gets until they pick one: the invader presses, the defender holds. */
export const DEFAULT_PLAYER_GENERAL: Record<'attacker' | 'defender', PlayerTemperament> = {
    attacker: 'aggressive',
    defender: 'defensive',
};

/**
 * Who fights a side of a ground war. AI empires, natives and camp revolts get
 * the balanced general and nothing of theirs is held back. A player gets the
 * general they picked (war.generals), who fights every piece they have not
 * ordered themselves, so a battle goes on when nobody is at the board.
 */
export function sideGeneral(world: GameWorldState, war: any, side: 'attacker' | 'defender', factionId: string | undefined): { temperament: GeneralTemperament; human: boolean } | null {
    if (!factionId) return null;
    if (isAIRunFaction(world as any, factionId) || isPseudoEmpireId(factionId)) return { temperament: 'balanced', human: false };
    return { temperament: war?.generals?.[side] ?? DEFAULT_PLAYER_GENERAL[side], human: true };
}

/**
 * A piece the player ordered stays theirs until its march is done; then the
 * general picks it up again. Plans the player set run their own pieces.
 */
function heldByPlayer(f: Formation): boolean {
    if (!f.playerHeld) return false;
    if (f.moveTo == null && !(f.path?.length) && !f.redeploying) { delete f.playerHeld; return false; }
    return true;
}

export function aiCommandGroundWars(world: GameWorldState): void {
    if (!Array.isArray((world as any).claimedFactionIds)) return;
    for (const planet of world.construction.planets.values() as Iterable<any>) {
        const siege = planet.siege;
        if (!siege) continue;
        const war = siege.districts;
        if (!war || !Array.isArray(war.formations) || war.formations.length === 0) continue;
        const sides: Array<['attacker' | 'defender', string]> = [
            ['attacker', siege.attackerEmpireId],
            ['defender', siege.defenderEmpireId],
        ];
        for (const [side, factionId] of sides) {
            // AI empires, native peoples and camp revolts fight with the balanced
            // general; a player's side with the general they picked.
            const general = sideGeneral(world, war, side, factionId);
            if (!general) continue;
            const human = general.human;
            const surface = generateSurface(planet.id, planet.planetType, planet.tags);
            const points: Strongpoint[] = war.strongpoints ?? [];
            war.plans = war.plans ?? [];

            // The defender's backbone is the shared doctrine: capital and
            // strongpoints manned, everything else on the line (the same code
            // a human defender gets until they give an order). The general
            // only adds counter-attacks on top of it.
            let pinned: Set<string> | undefined;
            // The general carries the doctrine for a player's defence too.
            if (side === 'defender' && human) war.defenderAuto = false;
            if (side === 'defender') {
                // The doctrine pins every piece standing on a post; the general
                // keeps only the post's quota (the strongest) and may use the rest.
                const doctrine = applyDefaultDefence(surface, war, war.formations, points, world.nowSeconds);
                pinned = new Set<string>();
                const onPost = new Map<number, Formation[]>();
                for (const f of war.formations as Formation[]) {
                    if (!doctrine.pinned.has(f.id)) continue;
                    const at = f.path?.length ? f.path[f.path.length - 1] : f.moveTo ?? f.sectorIndex;
                    onPost.set(at, [...(onPost.get(at) ?? []), f]);
                }
                for (const [at, forms] of onPost) {
                    const quota = at === CAPITAL_SECTOR ? CAPITAL_PIECES : 1;
                    for (const f of forms.sort((x, y) => y.strength - x.strength).slice(0, quota)) pinned.add(f.id);
                }
            }
            else if (!human) {
                // The AI attacker fights the board itself: no standing plan.
                // A player's plans are theirs and keep running their pieces.
                war.plans = war.plans.filter((p: BattlePlan) => p.side !== 'attacker');
                for (const f of war.formations as Formation[]) if (f.side === 'attacker') f.planId = null;
            }

            const plan = commandGround({
                surface, war, side,
                cycle: siege.cycleCount,
                orbitHolder: siege.orbit?.holder,
                shieldUp: siege.orbit?.shieldUp,
                strongpoints: points,
                rng: generalRng(planet.id, side, siege.cycleCount),
                idleCycles: (war as any).aiIdle?.[side] ?? 0,
                pinned,
                profile: GENERAL_PROFILES[general.temperament],
            });
            const byId = new Map((war.formations as Formation[]).map(f => [f.id, f]));
            for (const o of plan.orders) {
                const f = byId.get(o.formationId);
                if (!f) continue;
                // The player's own orders and plans outrank the general's.
                if (human && (heldByPlayer(f) || f.planId)) continue;
                f.planId = null;
                f.path = [];
                f.redeploying = false;
                f.moveTo = o.moveTo;
                if (o.stance) f.stance = o.stance;
            }

            // Once per cycle: the stance and read, the moments, the call-ins.
            // Stances persist across cycles on a positional siege, so they are
            // re-chosen every cycle rather than set once.
            const memo: Record<string, number> = (siege as any).aiCommandCycle ?? ((siege as any).aiCommandCycle = {});
            if (memo[side] === siege.cycleCount) continue;
            memo[side] = siege.cycleCount;
            const guess = generalRng(planet.id, side + ':read', siege.cycleCount)() < AI_READ_CHANCE ? plan.prediction : undefined;
            // A posture the player picked for this cycle stands.
            const playerPosture = human && (siege as any).playerTacticCycle?.[side] === siege.cycleCount;
            if (!playerPosture && side === 'attacker') {
                siege.attackerState.activeAttackerTactic = plan.tactic;
                siege.attackerState.attackerPrediction = guess;
            } else if (!playerPosture) {
                siege.defenderState.activeDefenderTactic = plan.tactic;
                siege.defenderState.defenderPrediction = guess;
            }
            for (const a of plan.moments) {
                const m = (war.moments ?? []).find((x: GroundMoment) => x.id === a.momentId);
                if (m && !m.resolved) m.chosen = a.choice;
            }
            const board = { surface, war, orbit: siege.orbit, nextCycle: siege.cycleCount + 1 };
            for (const c of plan.callIns) {
                // The general's own support runs on its cooldowns, not on command
                // points: those are for what the player does personally.
                if (!callInBlocked(board, side, c.kind, c.sector)) queueCallIn(war, side, c.kind, c.sector, siege.cycleCount + 1);
            }
            (war as any).aiIntent = { ...((war as any).aiIntent ?? {}), [side]: plan.intent };
            const idle = ((war as any).aiIdle ??= {});
            idle[side] = plan.attacked ? 0 : (idle[side] ?? 0) + 1;
        }
    }
}

// ─── 4c. Fleet tactics (every worker loop) ───────────────────────────────────

/**
 * Queue a tactical order as a player would have to issue it: the tech gate
 * (checkOrderTechGate, the table executeOrder enforces) and the political-
 * capital price (lib/actions/political-costs.ts) are checked first, as
 * lib/ai/offence-ai.ts does, so the AI never queues an order the handler
 * would only refuse.
 */
/**
 * Who fights their fleets through this file: an AI empire fully; a human
 * whose Admiralty is delegated (lib/delegation) defensively — stances,
 * directives, disengaging, merging at the yard — never bombardment, raids or
 * giving up a siege, which are theirs to order (or approve).
 */
export type FleetTacticsMode = 'full' | 'defensive';
export function fleetTacticsMode(world: GameWorldState, factionId: string | undefined): FleetTacticsMode | null {
    if (!factionId || !isEmpire(world, factionId)) return null;
    if (isAIRunFaction(world as any, factionId)) return 'full';
    return isDelegated(world as any, factionId, 'military') ? 'defensive' : null;
}

function tacticOrder(world: GameWorldState, o: AIOrder): boolean {
    if (!checkOrderTechGate(world as any, o.factionId, o.actionId).allowed) return false;
    const price = POLITICAL_CAPITAL_COSTS[o.actionId] ?? 0;
    const pc = Number((world as any).government?.get?.(o.factionId)?.politicalCapital);
    if (price > 0 && Number.isFinite(pc) && pc < price) return false;
    // The treasury charge (lib/actions/registry: ammo for a bombardment),
    // with double in hand as every AI purchase keeps — the invasions need it more.
    const cost = (ACTION_DEFINITIONS as any)[o.actionId]?.cost as Record<string, number> | undefined;
    if (cost) {
        const upper = Object.fromEntries(Object.entries(cost).map(([k, v]) => [k.toUpperCase(), v]));
        if (!canAfford((world.economy.factions.get(o.factionId) as any)?.reserves, upper, 2)) return false;
    }
    // A delegated human Admiralty queues as the player's advisors; the drain
    // lets those through for a claimed faction (lib/ai/ai-orders.ts).
    if (!isAIRunFaction(world as any, o.factionId)) return queueAdvisorOrder(world, o);
    return queueAIOrder(world, o);
}

export interface FleetTactics {
    stances: Array<{ factionId: string; combatId: string; stance: CombatStance; prediction?: CombatStance }>;
    directives: Array<{ factionId: string; combatId: string; directive: PostBattleDirective }>;
    retreats: Array<{ factionId: string; combatId: string }>;
    merges: Array<{ factionId: string; sourceFleetId: string; targetFleetId: string }>;
    bombardments: Array<{ factionId: string; fleetId: string; planetId: string }>;
    raids: Array<{ factionId: string; fleetId: string; planetId: string; target: RaidTarget }>;
    abandoned: Array<{ factionId: string; planetId: string }>;
}

const STANCE_COUNTERS = (combatConfig as any).stanceCounters as Record<string, Partial<Record<string, number>>>;
/** Stances an AI fights in. `withdraw` is for a side that means to leave; the AI leaves by MIL_COMBAT_RETREAT. */
const FIGHT_STANCES: CombatStance[] = ['shock', 'blitz', 'entrench', 'feint', 'sabotage'];
/** Chance the AI answers the enemy's last stance with its counter, rather than mixing it up. */
const COUNTER_CHANCE = 0.6;

/** The stance that does best against `enemy`; ties go to the first listed. */
export function counterStanceTo(enemy: CombatStance): CombatStance {
    let best = FIGHT_STANCES[0];
    let score = -Infinity;
    for (const s of FIGHT_STANCES) {
        const v = STANCE_COUNTERS[s]?.[enemy] ?? 0;
        if (v > score) { best = s; score = v; }
    }
    return best;
}

/** Armed power `factionId` has parked in `systemId`. */
function powerIn(world: GameWorldState, systemId: string, factionId: string): number {
    let sum = 0;
    for (const f of world.movement.fleets.values()) {
        if (f.factionId !== factionId || f.currentSystemId !== systemId || f.destinationSystemId) continue;
        if (!isFleetOperational(f) || isCivilianFleet(f)) continue;
        sum += (f.basePower ?? 0) * (f.strength ?? 1);
    }
    return sum;
}

function hostileFleetHere(world: GameWorldState, f: Fleet): boolean {
    return [...world.movement.fleets.values()].some(o =>
        o.factionId !== f.factionId && o.currentSystemId === f.currentSystemId && !o.destinationSystemId
        && isFleetOperational(o) && !isCivilianFleet(o) && isAtWar(world, f.factionId, o.factionId));
}

/** Ground strength on the board for each side of a siege. */
function siegeStrengths(siege: any): { attacker: number; defender: number } {
    const formations: any[] = siege.districts?.formations ?? [];
    if (formations.length > 0) {
        const sum = (side: string) => formations.filter(f => f.side === side).reduce((a, f) => a + (f.strength ?? 0), 0);
        return { attacker: sum('attacker'), defender: sum('defender') };
    }
    return { attacker: siege.attackerState?.totalLandedTroops ?? 0, defender: siege.defenderState?.garrisonTroops ?? 0 };
}

/** The defender still has its shield: bombardment would only splash off it. */
function shieldHolds(siege: any): boolean {
    if (siege.orbit?.shieldUp) return true;
    return (siege.districts?.strongpoints ?? []).some((p: Strongpoint) => p.kind === 'shield' && p.active && p.holder === 'defender');
}

/**
 * What a raid should hit. Before the landing: the shield (it blocks the
 * bombardment and lets the defender land), else the orbital uplink while the
 * orbit still holds (the stations go offline and the orbit falls faster),
 * else the guns (flak on the way down). During our own siege: the shield
 * strongpoint, else the guns that flak every reinforcement.
 */
function raidTargetFor(planet: any, siege: any | null): RaidTarget | null {
    if (siege) {
        if (shieldHolds(siege)) return 'shield';
    } else {
        const shield = (planet.tiles ?? []).some((t: any) => t.buildingId === 'shield_generator' && t.constructionState === 'active');
        if (shield) return 'shield';
        if (!isOrbitSuppressed(planet)) return 'uplink';
    }
    return surfaceGuns(planet, siege?.districts?.strongpoints).power > 0 ? 'guns' : null;
}

/**
 * The war AI's fleet tactics, through the player's orders (lib/ai/ai-orders
 * outbox, drained into executeOrder in the same loop). Called every worker
 * loop after aiInvasionOrders. See 4c in the header.
 */
export function aiFleetTactics(world: GameWorldState): FleetTactics {
    const out: FleetTactics = { stances: [], directives: [], retreats: [], merges: [], bombardments: [], raids: [], abandoned: [] };
    if (!Array.isArray((world as any).claimedFactionIds)) return out;
    const now = world.nowSeconds;

    // ── Space battles: a stance each round, a directive, retreat when outmatched.
    for (const combat of (world.activeCombats?.values?.() ?? []) as Iterable<any>) {
        if (combat.resolved) continue;
        const systemId: string | undefined = combat.target?.systemId;
        if (!systemId) continue;
        const pairs: Array<[any, any]> = [[combat.attacker, combat.defender], [combat.defender, combat.attacker]];
        for (const [side, enemy] of pairs) {
            const factionId: string | undefined = side?.factionId;
            if (!factionId || !fleetTacticsMode(world, factionId)) continue;
            const memo: Record<string, any> = combat.aiTactics ?? (combat.aiTactics = {});
            const m = memo[factionId] ?? (memo[factionId] = {});
            if (m.retreat) continue;
            const ours = powerIn(world, systemId, factionId);
            const theirs = powerIn(world, systemId, enemy?.factionId);
            const rounds = Number(combat.elapsedRounds ?? combat.round ?? 0);

            // Outmatched for long enough that it is no fluke: break off, as a
            // player clicks Disengage. The handler sends the fleets home.
            if (rounds >= WAR.combatRetreatAfterRounds && theirs > 0 && ours < theirs * WAR.combatRetreatRatio) {
                if (tacticOrder(world, { factionId, actionId: 'MIL_COMBAT_RETREAT', payload: { combatId: combat.id }, reason: `outmatched at ${systemId}` })) {
                    m.retreat = true;
                    out.retreats.push({ factionId, combatId: combat.id });
                    continue;
                }
            }

            // A stance for the coming round, and sometimes a read of theirs.
            // The read assumes they repeat; the stance counters what they
            // last showed — most of the time, so it cannot be farmed.
            if (m.round !== rounds) {
                const last: CombatStance | undefined = enemy?.currentStance;
                const stance = last && Math.random() < COUNTER_CHANCE
                    ? counterStanceTo(last)
                    : FIGHT_STANCES[Math.floor(Math.random() * FIGHT_STANCES.length)];
                const prediction = last && Math.random() < AI_READ_CHANCE ? last : undefined;
                if (tacticOrder(world, { factionId, actionId: 'MIL_COMBAT_STANCE', payload: { combatId: combat.id, stance, prediction }, reason: `round ${rounds} at ${systemId}` })) {
                    m.round = rounds;
                    out.stances.push({ factionId, combatId: combat.id, stance, prediction });
                }
            }

            // What to do when it ends: run them down when well ahead, fall
            // back in order when behind, otherwise hold the field.
            const directive: PostBattleDirective = ours >= theirs * WAR.pursueRatio ? 'pursue'
                : ours * WAR.pursueRatio < theirs ? 'orderly_retreat' : 'consolidate';
            if (m.directive !== directive
                && tacticOrder(world, { factionId, actionId: 'MIL_COMBAT_DIRECTIVE', payload: { combatId: combat.id, directive }, reason: `${directive} at ${systemId}` })) {
                m.directive = directive;
                out.directives.push({ factionId, combatId: combat.id, directive });
            }
        }
    }

    // ── Battle groups, by faction.
    const byFaction = new Map<string, Fleet[]>();
    for (const f of world.movement.fleets.values()) {
        if (!isWarfleetId(f.id) || !fleetTacticsMode(world, f.factionId)) continue;
        const list = byFaction.get(f.factionId) ?? [];
        list.push(f);
        byFaction.set(f.factionId, list);
    }

    for (const [factionId, fleets] of [...byFaction.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
        fleets.sort((a, b) => a.id.localeCompare(b.id));
        const mode = fleetTacticsMode(world, factionId);

        // Two mauled battle groups home at the yard become one: a full-strength
        // group is worth more than two broken ones, and the freed slot lets
        // the war AI lay a fresh one.
        const capital = (world.economy.factions.get(factionId) as any)?.capitalSystemId as string | undefined;
        if (capital && !hasQueuedAIOrder(world, factionId, 'MIL_MERGE_FLEETS')) {
            const home = fleets.filter(f => f.currentSystemId === capital && !f.destinationSystemId && isFleetOperational(f)
                && !isFitting(world, f) && !missionOf(f) && (f.strength ?? 1) < WAR.mergeBelowStrength);
            if (home.length >= 2) {
                const [target, source] = home;
                if (tacticOrder(world, { factionId, actionId: 'MIL_MERGE_FLEETS', payload: { sourceFleetId: source.id, targetFleetId: target.id }, reason: `merge ${source.id} into ${target.id}` })) {
                    out.merges.push({ factionId, sourceFleetId: source.id, targetFleetId: target.id });
                }
            }
        }

        // Over the target: raid its defences, and bombard our own siege once the shield is down.
        // A delegated human Admiralty does neither: both are the player's to order.
        if (mode !== 'full') continue;
        for (const f of fleets) {
            const mission = missionOf(f);
            if (!mission || mission.relief || f.destinationSystemId || f.currentSystemId !== mission.targetSystemId) continue;
            if (!isFleetOperational(f) || (f.strength ?? 1) < WAR.retreatStrength) continue;
            const planet = world.construction.planets.get(mission.targetPlanetId) as any;
            if (!planet?.ownerId || planet.ownerId === factionId || !isAtWar(world, factionId, planet.ownerId)) continue;
            if (hostileFleetHere(world, f)) continue;
            const siege = planet.siege?.attackerEmpireId === factionId ? planet.siege : null;
            if (planet.siege && !siege) continue; // someone else's siege: stand off

            const raiders = (f.transportedArmyIds ?? [])
                .map((id: string) => world.movement.armies?.get(id) as any)
                .find((a: any) => a && Object.keys(raidersOf(a)).length > 0 && (a.raidReadyAt ?? 0) <= now);
            if (raiders && !hasQueuedAIOrder(world, factionId, 'MIL_COMMANDO_RAID', p => p.fleetId === f.id)) {
                const target = raidTargetFor(planet, siege);
                if (target && tacticOrder(world, { factionId, actionId: 'MIL_COMMANDO_RAID', payload: { fleetId: f.id, planetId: planet.id, target }, reason: `raid ${target} on ${planet.id}` })) {
                    out.raids.push({ factionId, fleetId: f.id, planetId: planet.id, target });
                }
            } else if (siege?.districts?.formations && shieldHolds(siege) && !hasQueuedAIOrder(world, factionId, 'MIL_AIR_DROP', p => p.fleetId === f.id)) {
                // The raiders are spent or recovering and the shield still
                // holds over our siege: drop the paratroopers on it instead.
                const force = (f.transportedArmyIds ?? []).reduce((n: number, id: string) => n + airDropMen(airDropForce(world.movement.armies?.get(id) as any)), 0);
                const shield = force > 0 ? airDropTargets(generateSurface(planet.id, planet.planetType, planet.tags), siege.districts).find(p => p.kind === 'shield') : undefined;
                if (shield) tacticOrder(world, { factionId, actionId: 'MIL_AIR_DROP', payload: { fleetId: f.id, planetId: planet.id, sectorIndex: shield.sectorIndex }, reason: `air drop on the shield of ${planet.id}` });
            }

            const lastBombard = (mission as any).lastBombardAt ?? -Infinity;
            if (siege && siege.orbit?.holder === 'attacker' && !shieldHolds(siege) && now - lastBombard >= WAR.volleyEverySeconds) {
                if (tacticOrder(world, { factionId, actionId: 'MIL_BOMBARD_PLANET', payload: { fleetId: f.id, planetId: planet.id, mode: 'FORTIFICATION' }, reason: `bombard ${planet.id}` })) {
                    (mission as any).lastBombardAt = now;
                    out.bombardments.push({ factionId, fleetId: f.id, planetId: planet.id });
                }
            }
        }
    }

    // ── Sieges given up: stalled and still outnumbered (or the court wants
    // peace and the landing is losing). Only while a fleet overhead can lift
    // the survivors; without one, leaving hands them over as prisoners, and
    // a starving beachhead does that by itself anyway.
    for (const planet of world.construction.planets.values() as Iterable<any>) {
        const siege = planet.siege;
        const factionId: string | undefined = siege?.attackerEmpireId;
        if (!factionId || !isAIRunFaction(world as any, factionId) || !isEmpire(world, factionId)) continue;
        const share = Number(siege.defenderState?.occupationProgress ?? 0);
        const progress = siege.aiProgress ?? (siege.aiProgress = { share, at: now });
        if (share > progress.share) { progress.share = share; progress.at = now; }
        const { attacker, defender } = siegeStrengths(siege);
        const outnumbered = attacker < defender;
        const stalled = now - progress.at >= WAR.abandonStallSeconds;
        if (!outnumbered || !(stalled || aiWarWantsPeace(world, factionId, siege.defenderEmpireId))) continue;
        if (!canCrossOrbit(siege.orbit, 'attacker')) continue;
        const lift = [...world.movement.fleets.values()].some(f => f.factionId === factionId
            && f.currentSystemId === planet.systemId && !f.destinationSystemId && isFleetOperational(f));
        if (!lift || hasQueuedAIOrder(world, factionId, 'MIL_LEAVE_SIEGE', p => p.planetId === planet.id)) continue;
        const planetId = planet.id;
        if (tacticOrder(world, {
            factionId, actionId: 'MIL_LEAVE_SIEGE', payload: { planetId }, reason: `gives up the siege of ${planetId}`,
            onDone: (w: GameWorldState) => {
                const p = w.construction.planets.get(planetId) as any;
                if (p?.siege?.attackerEmpireId === factionId) return; // refused
                (recordFor(w, factionId).abandoned ??= {})[planetId] = w.nowSeconds;
                for (const f of w.movement.fleets.values()) {
                    if (f.factionId === factionId && missionOf(f)?.targetPlanetId === planetId) setMission(w, f, null);
                }
                console.log(`[War AI] ${factionId} gave up the siege of ${p?.name ?? planetId}.`);
            },
        })) out.abandoned.push({ factionId, planetId });
    }
    return out;
}
