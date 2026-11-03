/**
 * lib/ai/strategic-ai-service.ts
 * Strategic decision-making for NPC empires.
 */

import { GameWorldState } from '../game-world-state';
import { LeadershipService } from '../leadership/leadership-service';
import { setEmpireDoctrine } from '../doctrine/doctrine-service';
import { DoctrineDomain } from '../doctrine/types';
import { launchCatalogOperation } from '../espionage/espionage-service';
import { aiOperativeSpecies } from '../espionage/case-board';

/** Strategic black ops, heaviest first. A consolidating state keeps its head down. */
const BLACK_OPS_PREFERENCE: Record<'quiet' | 'loud', string[]> = {
    loud: ['sabotage_shipyard', 'raid_trade_route', 'disinformation_fake_fleet', 'infiltrate_military'],
    quiet: ['disinformation_fake_fleet', 'infiltrate_military'],
};

import { CivilizationRegistry } from '../civilization/registry';
import { getGovernment, getFactionStability } from '../government/government-service';
import { isFactionAtWar } from '../government/cohesion-service';
import { breakawayOrigin } from '../government/civil-war-service';
import { Resource } from '../trade-system/types';
import { startConstruction } from '../construction/construction-service';
import { RNG, seedFromString } from '../trade-system/rng';
import { TechEngine, registry } from '../tech/engine';
import { runCharterAI } from './charter-ai';
import { hasLiveOperationAgainst } from './intelligence-ai-service';
import { runPressOffice } from '@/lib/press-system/press-office';
import { answerGovernmentDesk } from '../government/caretaker';
import { runStateDesk } from './state-desk-ai';
import { runOffenceDesk } from './offence-ai';

/**
 * How an empire is playing right now. The default AI assumes a going concern
 * with room to expand and rivals to undermine; a two-world breakaway fighting
 * for its life is neither, and behaved absurdly under those assumptions.
 */
export type AIStance = 'survival' | 'consolidating' | 'normal';

export interface StanceAssessment {
    stance: AIStance;
    /** Plain-language causes, so AI behaviour is debuggable from the logs. */
    reasons: string[];
}

/** A breakaway is treated as newly founded for this long (10 sim days). */
const NEW_STATE_SECONDS = 10 * 86400;
/** Below this many worlds an empire cannot afford ambition. */
const SMALL_EMPIRE_WORLDS = 3;
/** Credits below which covert adventures are simply unaffordable. */
const ESPIONAGE_MIN_TREASURY = 5000;

/** Concurrent covert operations allowed per stance. */
const MAX_CONCURRENT_OPS: Record<AIStance, number> = {
    survival: 0,
    consolidating: 1,
    normal: 3,
};

/** How many leaders an empire in each stance tries to keep on the books. */
const LEADER_TARGET: Record<AIStance, number> = {
    survival: 4,
    consolidating: 7,
    normal: 10,
};

export class StrategicAIService {
    /**
     * Process a strategic turn for a faction.
     */
    static processEmpireTurn(factionId: string, world: GameWorldState): void {
        const { stance } = this.assessStance(factionId, world);
        this.manageLeaders(factionId, world, stance);
        this.manageDoctrines(factionId, world, stance);
        this.manageConstruction(factionId, world, stance);
        this.manageResearch(factionId, world);
        this.manageEspionage(factionId, world, stance);
        this.manageCharters(factionId, world, stance);
        this.managePress(factionId, world);
        this.manageUnrest(factionId, world);
        // Counter-intel, press defence, staffing, secession, prisoners — the
        // player's own orders, queued for the worker (lib/ai/state-desk-ai.ts).
        for (const action of runStateDesk(world, factionId)) {
            console.log('[AI] ' + factionId + ' state desk: ' + action);
        }
        // Press, diplomacy, pirates, companies, the Clan, rites, agents — the
        // offensive orders a player has (lib/ai/offence-ai.ts).
        for (const action of runOffenceDesk(world, factionId, stance)) {
            console.log('[AI] ' + factionId + ' offence: ' + action);
        }
    }

    /**
     * Answer worlds in defiance and regions asking to leave, and keep the
     * cabinet honest. An AI government never did any of it: a demand it could
     * not answer expired as a refusal and the first defiant world took the
     * empire down the whole ladder to civil war; a cabinet nobody policed
     * reached the corruption where scandals start and stayed there
     * (lib/government/caretaker.ts — the same answers a delegated human gets).
     */
    private static manageUnrest(factionId: string, world: GameWorldState): void {
        try {
            for (const action of answerGovernmentDesk(world, factionId)) {
                console.log(`[AI] ${factionId} government: ${action}`);
            }
        } catch (e) {
            console.error(`[AI] ${factionId} government turn failed:`, e);
        }
    }

    /**
     * Answer the press. Inquiries and media crises could only be answered by a
     * player's order, so an AI empire let every dig run to a scandal and every
     * crisis expire as a confession (lib/press-system/press-office.ts).
     */
    private static managePress(factionId: string, world: GameWorldState): void {
        try {
            for (const action of runPressOffice(world, factionId)) {
                console.log(`[AI] ${factionId} press: ${action}`);
            }
        } catch (e) {
            console.error(`[AI] ${factionId} press turn failed:`, e);
        }
    }

    /**
     * Charter companies: answer what its own companies have put on the desk,
     * and grant a charter when the empire is in a position to (charter-ai.ts).
     */
    private static manageCharters(factionId: string, world: GameWorldState, stance: AIStance): void {
        try {
            for (const action of runCharterAI(world, factionId, stance)) {
                console.log(`[AI] ${factionId} corporate: ${action}`);
            }
        } catch (e) {
            console.error(`[AI] ${factionId} corporate turn failed:`, e);
        }
    }

    /**
     * Keep the research slot warm. AI factions previously never researched at
     * all: TECH_START_RESEARCH was the only assignment path and only players
     * send orders, so every unclaimed empire's tree sat frozen at zero for a
     * whole season. Picks the lowest-tier tech the engine will accept,
     * deterministically (sorted by tier, then id).
     */
    // Public because a human faction's delegated research council runs exactly
    // this (lib/delegation/delegation-runner.ts) — one picker, not two. The
    // council passes avoidForks: a fork of no return closes part of the tree
    // for the season, and that is the player's decision, never an advisor's.
    static manageResearch(factionId: string, world: GameWorldState, opts: { avoidForks?: boolean } = {}): void {
        let techState = world.tech.get(factionId);
        if (!techState) {
            // Same lazy init the player path uses (app/actions/tech.ts) — no
            // production code ever seeds tech states up front.
            techState = TechEngine.initPlayerState(factionId);
            world.tech.set(factionId, techState);
        }
        const emptySlot = techState.activeSlots.find((s: any) => s.status === 'empty' || s.techId === null);
        if (!emptySlot) return;

        const done = new Set(techState.unlockedTechIds ?? []);
        const candidates = registry.getAll()
            .filter(t => !done.has(t.id))
            .filter(t => !(opts.avoidForks && t.mutuallyExclusiveGroup))
            .sort((a, b) => (a.tier - b.tier) || a.id.localeCompare(b.id));

        // Every candidate, not the first dozen: in a prerequisite web the
        // lowest-tier leftovers can all wait on something further down the list.
        const next = candidates.find(t => TechEngine.researchBlocker(techState!, t) === null);
        if (next) world.tech.set(factionId, TechEngine.assignResearch(techState, emptySlot.slotId, next.id, world.nowSeconds));
    }

    /**
     * Decide how an empire should be playing. A young breakaway, a state that
     * has lost most of its worlds, or one whose civilization is coming apart is
     * not in a position to run black ops and build research labs.
     */
    static assessStance(factionId: string, world: GameWorldState): StanceAssessment {
        const reasons: string[] = [];
        const gov = getGovernment(world, factionId);
        const worlds = [...world.construction.planets.values()].filter(p => p.ownerId === factionId).length;
        const atWar = isFactionAtWar(world, factionId);
        const cohesion = gov?.cohesion ?? 70;
        const treasury = (world.economy.factions.get(factionId)?.reserves as Record<string, number> | undefined)?.[Resource.CREDITS] ?? 0;
        const origin = breakawayOrigin(world, factionId);
        const newborn = Boolean(origin && origin.ageSeconds < NEW_STATE_SECONDS);

        if (newborn) reasons.push(`newly independent from ${origin!.parentFactionId}`);
        if (atWar) reasons.push('at war');
        if (worlds <= SMALL_EMPIRE_WORLDS) reasons.push(`only ${worlds} world(s)`);
        if (cohesion < 40) reasons.push(`cohesion at ${Math.round(cohesion)}`);
        if (treasury < ESPIONAGE_MIN_TREASURY) reasons.push('treasury nearly empty');

        // Fighting for existence: small or fracturing, and under attack.
        if (atWar && (worlds <= SMALL_EMPIRE_WORLDS || cohesion < 40 || newborn)) {
            return { stance: 'survival', reasons };
        }
        // Holding together: not under immediate threat, but in no shape to reach outward.
        if (newborn || cohesion < 55 || worlds <= SMALL_EMPIRE_WORLDS || treasury < ESPIONAGE_MIN_TREASURY) {
            return { stance: 'consolidating', reasons };
        }
        return { stance: 'normal', reasons };
    }

    /**
     * AI logic for assigning and recruiting leaders.
     */
    private static manageLeaders(factionId: string, world: GameWorldState, stance: AIStance = 'normal'): void {
        const leaders = Array.from(world.leadership.leaders.values())
            .filter(l => l.factionId === factionId && l.status === 'active');

        // 1. Recruit toward the stance's target. A state fighting for its life
        //    does not staff a ten-person court.
        const recruitPool = world.leadership.recruitmentPool.filter(l => l.factionId === factionId);
        if (recruitPool.length > 0 && leaders.length < LEADER_TARGET[stance]) {
            LeadershipService.recruitLeader(world, recruitPool[0].id, factionId);
        }

        // 2. Assign unassigned leaders
        leaders.forEach(leader => {
            if (leader.assignmentId) return;

            // Governors are appointed by GOV_APPOINT_GOVERNOR (state-desk-ai.ts),
            // which sets planet.governorId. Pointing assignmentId at a planet
            // here made a 'governor' no planet knew about.
            if (leader.role === 'Admiral') {
                // Assign to strongest fleet
                const fleets = Array.from(world.movement.fleets.values())
                    .filter(f => f.factionId === factionId);
                
                if (fleets.length > 0) {
                    const target = fleets.sort((a, b) => b.strength - a.strength)[0];
                    LeadershipService.assignLeader(world, leader.id, target.id);
                }
            }
            // Other roles (IntelDirector, Diplomat, etc.) are currently "Empire-wide"
            // and don't need a specific target assignment in the current implementation level.
        });
    }

    /**
     * AI logic for doctrine selection based on current needs and civilization biases.
     */
    private static manageDoctrines(factionId: string, world: GameWorldState, stance: AIStance = 'normal'): void {
        const faction = world.economy.factions.get(factionId);
        const civId = faction?.civilizationId;
        const civ = civId ? CivilizationRegistry.getCivilization(civId) : null;
        const biases = civ?.doctrineBiases;

        const posture = world.movement.empirePostures.get(factionId);
        if (!posture) return;

        // A state under existential threat holds what it has, whatever its
        // civilization's temperament says it would prefer to do.
        const besieged = stance === 'survival';

        // 1. Military Doctrine
        let milDoctrine = 'doctrine_military_balanced';
        const milBiases = biases?.military || [];
        if (besieged) {
            milDoctrine = 'doctrine_military_defensive';
        } else if (posture.current === 'Militarist' || milBiases.includes('aggressive') || milBiases.includes('mass_assault') || milBiases.includes('decisive_battle')) {
            milDoctrine = 'doctrine_military_offensive';
        } else if (posture.current === 'Pacifist' || milBiases.includes('defensive') || milBiases.includes('guerilla_warfare') || milBiases.includes('active_defense')) {
            milDoctrine = 'doctrine_military_defensive';
        }
        setEmpireDoctrine(world, factionId, 'military', milDoctrine);

        // 2. Economic Doctrine
        let ecoDoctrine = 'doctrine_economic_balanced';
        const ecoBiases = biases?.economic || [];
        if (stance !== 'normal') {
            // Consolidate before expanding — there is nothing to expand with.
            ecoDoctrine = 'doctrine_economic_consolidation';
        } else if (posture.current === 'Expansionist' || ecoBiases.includes('expansionist') || ecoBiases.includes('biological_extraction')) {
            ecoDoctrine = 'doctrine_economic_expansion';
        } else if (posture.current === 'Consolidating' || ecoBiases.includes('mercantile') || ecoBiases.includes('free_market') || ecoBiases.includes('resource_tribute')) {
            ecoDoctrine = 'doctrine_economic_consolidation';
        }
        setEmpireDoctrine(world, factionId, 'economic', ecoDoctrine);

        // 3. Intelligence Doctrine
        let intelDoctrine = 'doctrine_intel_balanced';
        const intelBiases = biases?.intelligence || [];
        // Per-faction stability, not the galaxy-wide scalar: since Government
        // Phase 6.1 an empire's own stability is a real number, and reading the
        // shared one made every AI react to everyone else's problems.
        const ownStability = getFactionStability(world, factionId);
        if (stance !== 'normal' || ownStability < 60 || intelBiases.includes('defensive') || intelBiases.includes('internal_security')) {
            intelDoctrine = 'doctrine_intel_defensive';
        } else if (intelBiases.includes('aggressive') || intelBiases.includes('synaptic_infiltration') || intelBiases.includes('corporate_espionage') || intelBiases.includes('covert_ops')) {
            intelDoctrine = 'doctrine_intel_aggressive';
        }
        setEmpireDoctrine(world, factionId, 'intelligence', intelDoctrine);
    }

    /**
     * AI logic for constructing buildings on owned planets (Hard Mode macro).
     */
    /** Public: a delegated human "Works" desk runs this too (lib/delegation/delegation-runner.ts). */
    static manageConstruction(factionId: string, world: GameWorldState, stance: AIStance = 'normal'): void {
        const planets = Array.from(world.construction.planets.values()).filter(p => p.ownerId === factionId);
        // A besieged state builds one thing at a time, and builds it to hold on.
        const queueDepth = stance === 'survival' ? 1 : 2;

        planets.forEach(planet => {
            if (planet.buildQueue.length >= queueDepth) return;

            // The old version fabricated tileIds (`tile-<random>`) that match no
            // real tile and pushed straight onto buildQueue, bypassing
            // startConstruction — so completeConstruction rejected every order
            // and AI factions finished exactly zero buildings, silently, ever.
            // Now: pick a real empty tile and go through the same entry point
            // players use. Building choice is seeded — no Math.random in sim.
            const emptyTile = planet.tiles.find(t => t.constructionState === 'empty' && !t.buildingId);
            if (!emptyTile) return;

            const rng = new RNG(seedFromString(`ai-build|${factionId}|${planet.id}|${Math.floor(world.nowSeconds / 3600)}`));
            let buildingId = 'planetary_factory';
            if (stance === 'survival' || planet.stability < 50) {
                // Order first, industry later. Research labs do not hold worlds.
                buildingId = 'security_bureau';
            } else if (stance === 'consolidating') {
                buildingId = 'planetary_factory';
            } else if (rng.next() > 0.4) {
                buildingId = 'research_lab';
            }

            const result = startConstruction(planet, emptyTile.tileId, buildingId, world.nowSeconds, world);
            if (!result.success) {
                // Missing infrastructure tier, district mismatch — fall back to
                // the mine every world can dig.
                startConstruction(planet, emptyTile.tileId, 'metal_mine', world.nowSeconds, world);
            }
        });
    }

    /**
     * AI logic for espionage (Hard Mode aggression).
     * Automatically attempts to sabotage or subvert rivals.
     */
    private static manageEspionage(factionId: string, world: GameWorldState, stance: AIStance = 'normal'): void {
        // Covert adventures are the first thing a state in trouble gives up.
        const opCap = MAX_CONCURRENT_OPS[stance];
        if (opCap === 0) return;

        // A per-stance cap and a treasury floor on top of the catalog's own
        // Intel, credit and capacity checks. The old launch path enforced
        // nothing, and an AI at war ran unlimited free operations every tick —
        // which is exactly what a fresh breakaway did. A state in trouble
        // should still stop sooner than its spy budget says it must.
        const activeOps = [...world.espionage.operations.values()]
            .filter(op => op.actorFactionId === factionId && op.status === 'active').length;
        if (activeOps >= opCap) return;

        const treasury = (world.economy.factions.get(factionId)?.reserves as Record<string, number> | undefined)?.[Resource.CREDITS] ?? 0;
        if (treasury < ESPIONAGE_MIN_TREASURY) return;

        const chance = stance === 'consolidating' ? 0.1 : 0.25;

        // If tension is high, launch black ops — against ANY rival it is high
        // with, not the first one in the list. Walking the rivalry map in order
        // and stopping at the first hit sent every AI in the galaxy after the
        // same empire (whichever sorts first), which then sat under saturated
        // covert pressure all season while most others were never touched.
        const hostile = Array.from(world.rivalries.values())
            .filter(r => (r.empireAId === factionId || r.empireBId === factionId) && r.escalationLevel > 3)
            // ...and one operation per rival at a time (either launch path).
            .filter(r => !hasLiveOperationAgainst(world, factionId, r.empireAId === factionId ? r.empireBId : r.empireAId));
        if (hostile.length === 0 || Math.random() >= chance) return;
        const rival = hostile[Math.floor(Math.random() * hostile.length)];
        const targetId = rival.empireAId === factionId ? rival.empireBId : rival.empireAId;

        // Find a system the target actually holds. The original lookup asked
        // the PLANET map for a SYSTEM id, which never matched, so AI espionage
        // silently never fired at all. Planet ownership is the authoritative
        // source; system.ownerFactionId is a derived field the worker
        // recomputes, so it is only a fallback.
        const targetPlanet = Array.from(world.construction.planets.values())
            .find(p => p.ownerId === targetId);
        const targetSystemId = targetPlanet?.systemId
            ?? Array.from(world.movement.systems.values()).find(s => s.ownerFactionId === targetId)?.id;
        const targetSystem = targetSystemId ? world.movement.systems.get(targetSystemId) : undefined;
        if (!targetSystem) return;

        // One operation per turn, whatever the stance. Heaviest first: the
        // network-stage gate decides which one this rival allows yet, so a
        // young network runs reconnaissance and a mature one burns shipyards.
        // Each refused attempt costs nothing (launchCatalogOperation checks
        // before it charges).
        for (const opId of BLACK_OPS_PREFERENCE[stance === 'consolidating' ? 'quiet' : 'loud']) {
            if (launchCatalogOperation(factionId, targetId, targetSystem.id, opId, world, null, { operativeSpecies: aiOperativeSpecies(world, factionId) }).success) break;
        }
    }
}
