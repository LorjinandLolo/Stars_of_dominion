// lib/time/tick-processor.ts
// Stars of Dominion — Strategic Tick Processor
// Orchestrates all 9 sub-systems defined in the time design spec.
// Called by tick-scheduler.ts on every 6-hour strategic tick.

import { tickCivilianShips } from '../combat/civilian-service';
import { tickStagingArmies } from '../combat/siege/contested-ground';
import { tickNatives } from '../natives/natives';
import { tickCamps, musterForged } from '../camps/labour-camp';
import { tickPlanetRuin } from '../combat/planet-ruin';
import { shipOutpostWarehouses } from '../outposts/outpost-service';
import { tickAIOutposts } from '../ai/outpost-ai';
import { getGameWorldState } from '../game-world-state-singleton';
import { tickEconomy } from '../economy/economy-service';
import { tickEmpireUpkeep } from '../government/empire-upkeep';
import { tickDevelopment } from '../development/development-service';
import { tickConstructionGlobal, getBuildingsForSystem } from '../construction/construction-service';
import { tickForwardBases } from '../movement/forward-base-service';
import { fireNotification } from './notification-hooks';
import { expireAllStaleCrises } from './crisis-engine';
import { computeVisibility } from '../movement/visibility-service';
import { advanceExploration, autoSurveyOnArrival, tickFrontierClaims } from '../exploration/exploration-service';
import { seedAnomalyPool } from '../exploration/anomaly-catalog';
import { materializeSystemBodies, systemHasBodies } from '../exploration/body-generator';
import { tickAIColonization } from '../exploration/colonize-service';
import { tickAIExpansion } from '../exploration/ai-expansion';
import { tickAIBeltAmbush } from '../ai/belt-ambush-ai';
import { tickAIWar } from '@/lib/ai/war-ai';
import { bumpMetric } from '../tech/history-ledger';
import { DEED_SYSTEMS_SURVEYED } from '../tech/deed-metrics';
import { tickVictory, enlightenmentWindowLabel } from '../victory/victory-service';
import { ACTION_DEFINITIONS } from '../actions/registry';
import { processPirateTurn } from '../ai/pirate-ai-service';
import { issueMoveOrder } from '../movement/movement-service';
import { yardRepairBonus } from '../combat/fleet-repair';
import { isSystemContested } from '../combat/war-status';
import { Fleet } from '../movement/types';
import { RNG, seedFromString } from '../trade-system/rng';
import { reconcileRaiderRosters, tickPirateMetrics, tickPirateOrganizations } from '../piracy/organization-service';
import { tickPiracyEmergence, tickPiracyOpportunity } from '../piracy/emergence-service';
import { tickPirateBases } from '../piracy/base-service';
import { tickHostages } from '../piracy/raid-service';
import { tickProtection } from '../piracy/protection-service';
// Named to avoid the collision with the espionage service's own tickShadowEconomy,
// which maintains the ShadowEconomyNode records this one turns into real bases.
import { tickShadowEconomy as tickPirateShadowEconomy } from '../piracy/black-market-service';
import { tickSponsorship } from '../piracy/sponsorship-service';
import { tickPirateSuccession } from '../piracy/succession-service';
import { tickBounties, tickInformants } from '../piracy/counter-piracy-service';
import { BUILDINGS } from '../../data/buildings';
import { tickOperations, tickShadowEconomy, tickFactionIntel } from '../espionage/espionage-service';
import { tickDiplomacy } from '../diplomacy/offer-service';
import { tickGambits } from '../diplomacy/gambit-service';
import { tickPressureDrift, tickWarFatigue } from '../diplomacy/pressure-service';
import { tickMandates } from '../diplomacy/mandate-service';
import { tickSanctions } from '../diplomacy/sanctions-service';
import { tickPromises } from '../diplomacy/promise-service';
import { tickInterventions } from '../diplomacy/intervention-service';
import { runDiplomaticAI } from '../ai/diplomatic-ai-service';
import { tickPress } from '../press-system/integration';
import { tickBlocDrift } from '../politics/politics-service';
import { tickDebates } from '../politics/debate-service';
import { tickGovernments } from '../government/government-service';
import { tickLeadership } from '../government/succession-service';
import { tickCabinets } from '../government/cabinet-service';
import { tickGovernors } from '../government/governor-service';
import { tickLeaderGrowth } from '../leadership/leader-growth';
import { tickParliament } from '../government/parliament-service';
import { tickCoups } from '../government/coup-service';
import { tickCoupCrises } from '../government/crisis';
import { tickForeignMinisters } from '../government/foreign-ministers';
import { tickPuppets } from '../ai/puppet-ai';
import { tickIdeologyDrift } from '../government/ideology-drift';
import { tickCohesion } from '../government/cohesion-service';
import { tickDefiance } from '../government/defiance-service';
import { tickSecession } from '../government/secession-service';
import { tickCivilWar } from '../government/civil-war-service';
import { getGovernmentModifiers } from '../government/modifiers';
import { tickOpportunityBoard } from '../espionage/ops-board-service';
import { processEmpireIntelligenceTurn } from '../ai/intelligence-ai-service';
import { tickAICases } from '../ai/case-ai';
import { tickAICrackdowns, tickAISponsorship } from '../ai/rebellion-ai';
import { tickMovements } from '../rebellion/movement-service';
import { refreshSeatViews } from '../rebellion/underground-service';
import { tickLostWorlds } from '../conquest/lost-worlds';
import { tickRebellion } from '../rebellion/cell-service';
import { tickSponsorships, tickCellActs } from '../rebellion/sponsor-service';
import { PopulationService } from '../construction/population-service';
import { ReputationService } from '../reputation/reputation-service';
import { LeadershipService } from '../leadership/leadership-service';
import { StrategicAIService } from '../ai/strategic-ai-service';
import { DefeatManager } from '../defeat/manager';
import { tickTitles, latchDefeatStatus } from '../titles/title-service';
import { tickSeasonModifiers } from '../seasons/season-service';
import { registry as techRegistry, applyUnlock, ticksForTech, BOOST_SHARE } from '../tech/engine';
import { checkBoosts } from '../tech/boosts';
import { fillSlotsFromQueue } from '../tech/queue';
import { CRASH_SPEED } from '../tech/crash-program';
import { getTechModifier } from '../tech/modifiers';
import { tickFactionTraits } from '../factions/traits-service';
import { cloakedSystems, revealedSystems } from '../factions/buthari-council';
import { isButhari } from '../factions/civ-ids';
import { refreshLedgerGauges, evaluateEmergentTriggers } from '../tech/emergent-service';
import { assimilateBlueprint, tickAdaptationDebt, accrueObservationFragments } from '../tech/diffusion-service';
import '../tech/techData'; // side effect: registers all tech trees
import { runDelegatedSystems } from '../delegation/delegation-runner';
import { expireProposals } from '../delegation/advisor-proposals';
import { runAdvisorDesk } from '../ai/advisor-desk';
import { tickComeback, perkName } from '../comeback/comeback-service';
import { tickRogueCompanies } from '../economy/corporate/rogue-service';
import { tickMissionServices } from '../economy/corporate/mission-services';
import { tickAssetRaids } from '../economy/corporate/asset-raids';
import { tickCharterRenewals } from '../economy/corporate/charter-renewal';
import { tickBoardControl } from '../economy/corporate/foreign-control';




// ─── Tick Delta ─────────────────────────────────────────────────────────────


/** 6 hours in seconds — the time span each tick represents. */
const TICK_DELTA_SECONDS = 6 * 60 * 60;

// ─── Main Orchestrator ────────────────────────────────────────────────────────

/**
 * Execute a full strategic tick.
 * Order is deterministic and must remain stable for replayability.
 *
 * @param worldOverride - The authoritative world to mutate. The multiplayer
 *   game-loop worker MUST pass its Appwrite-deserialized world here; without it
 *   the tick falls back to the in-process singleton, which in the worker process
 *   is a throwaway world that never gets saved — strategic ticks would silently
 *   do nothing for players (the original split-brain bug).
 */
export async function runStrategicTick(
    now: Date,
    tickIndex: number,
    worldOverride?: ReturnType<typeof getGameWorldState>
): Promise<void> {
    const world = worldOverride ?? getGameWorldState();
    world.nowSeconds = Math.floor(now.getTime() / 1000);
    // One clock: the movement layer's own copy was never advanced (see game-loop).
    if (world.movement) world.movement.nowSeconds = world.nowSeconds;

    console.log(`[TickProcessor] Running tick #${tickIndex} at ${now.toISOString()}`);

    // 1 & 2: Planetary production + upkeep + construction (bundled in economy service)
    step1_economy(world, TICK_DELTA_SECONDS);

    // 1b: Charter companies serve the state that chartered them — each mission
    // in kind, from the works it has standing. Before construction and research
    // so a hurried ship order or an advanced programme can complete this tick.
    try { tickMissionServices(world); } catch (e) { console.error('[TickProcessor] tickMissionServices failed:', e); }

    // 3: Construction progress (separate pass — checks build queues by wall-clock time)
    step3_construction(world);

    // 4: Research progress
    step4_research(world);

    // 4b: Emergent technology. Must run AFTER research so a tech completed this
    // tick can satisfy a trigger's prerequisites, and before the economy
    // consumers pick up modifiers next tick.
    step4b_emergentTech(world);

    // 5: Recruitment / unit production
    step5_recruitment(world);

    // 6: Trade and logistics
    step6_trade(world, TICK_DELTA_SECONDS);

    // 7: Planetary social state
    step7_socialState(world);

    // 8: Intelligence refresh
    step8_intelligence(world, TICK_DELTA_SECONDS);

    // 9: Ongoing effects (sanctions, propaganda, rebellion, seasonal)
    step9_ongoingEffects(world);

    // 9b: Diplomacy — expire lapsed offers/treaties, prune initiative cooldowns
    try { tickDiplomacy(world); } catch (e) { console.error('[TickProcessor] tickDiplomacy failed:', e); }
    try { tickCivilianShips(world); } catch (e) { console.error('[TickProcessor] tickCivilianShips failed:', e); }
    // Armies on ground they do not own dig in and live off their supply.
    try { tickStagingArmies(world); } catch (e) { console.error('[TickProcessor] tickStagingArmies failed:', e); }
    // Native peoples (lib/natives): observation, trade, uplift, neighbours' patience, revolts.
    try {
        const at = new Date(world.nowSeconds * 1000).toISOString();
        for (const [factionId, title, body] of tickNatives(world)) {
            fireNotification({ id: `natives-${factionId}-${title}-${world.nowSeconds}`, factionId, category: 'diplomacy', priority: 'normal', title, body, createdAt: at, read: false } as any);
        }
    } catch (e) { console.error('[TickProcessor] tickNatives failed:', e); }
    // Camp worlds (lib/camps): output, deaths, forged soldiers; a breakout is
    // flagged here and started as a siege by the worker's next loop.
    try {
        for (const ev of tickCamps(world)) {
            const planet: any = world.construction.planets.get(ev.planetId);
            if (!planet?.camp) continue;
            if (ev.kind === 'forged' && ev.men) musterForged(world, planet, ev.men);
            if (ev.kind === 'breakout') planet.camp.pendingBreakout = true;
        }
    } catch (e) { console.error('[TickProcessor] tickCamps failed:', e); }
    // Glassing, World Breaker builds and charges (lib/combat/planet-ruin.ts).
    try {
        const at = new Date(world.nowSeconds * 1000).toISOString();
        tickPlanetRuin(world).forEach(([factionId, title, body], i) => {
            fireNotification({ id: `ruin-${factionId}-${world.nowSeconds}-${i}`, factionId, category: 'combat', priority: 'urgent', title, body, createdAt: at, read: false } as any);
        });
    } catch (e) { console.error('[TickProcessor] tickPlanetRuin failed:', e); }
    try { shipOutpostWarehouses(world); } catch (e) { console.error('[TickProcessor] shipOutpostWarehouses failed:', e); }
    // 9c: Gambits — doctrine auto-resolve for overdue confrontations
    try { tickGambits(world); } catch (e) { console.error('[TickProcessor] tickGambits failed:', e); }
    // 9d: Organic pressure — rivalry drifts toward its ideological baseline
    try { tickPressureDrift(world); } catch (e) { console.error('[TickProcessor] tickPressureDrift failed:', e); }
    // 9e: War exhaustion accrues while wars burn, ebbs in peace
    try { tickWarFatigue(world); } catch (e) { console.error('[TickProcessor] tickWarFatigue failed:', e); }
    // 9e2: Per-faction bespoke mechanics (Bloodmoon ceasefire, and the rest as
    // they land). Placed HERE on purpose: diplomacy above has already expired
    // lapsed treaties and war fatigue has settled, so "is this faction at war"
    // is accurate — and it is still upstream of tickGovernments/tickCohesion/
    // tickDefiance/tickSecession below, so a stability penalty written now is
    // aggregated and acted on in the same tick instead of 24 real minutes later.
    try { tickFactionTraits(world); } catch (e) { console.error('[TickProcessor] tickFactionTraits failed:', e); }
    // 9f: Internal politics — bloc satisfaction finally drifts live (was
    // previously only exercised by tests) + mandate expiry
    try {
        for (const factionId of world.movement.empirePostures.keys()) {
            tickBlocDrift(factionId, world, TICK_DELTA_SECONDS);
        }
    } catch (e) { console.error('[TickProcessor] tickBlocDrift failed:', e); }
    try { tickMandates(world); } catch (e) { console.error('[TickProcessor] tickMandates failed:', e); }
    // 9f-1.5: Standing political debates — open questions fester, deadlines
    // resolve as IGNORED, AI governments answer theirs. After bloc drift and
    // mandates (this tick's satisfaction is settled), before tickGovernments,
    // so a resolution's satisfaction/legitimacy shifts land in the same tick's
    // approval computation rather than a day late.
    try { tickDebates(world); } catch (e) { console.error('[TickProcessor] tickDebates failed:', e); }
    // 9f-2: Government — approval derived from blocs + press trust, legitimacy
    // drift, political capital accrual. Runs after bloc drift so approval reads
    // this tick's satisfaction, not last tick's.
    try { tickGovernments(world, TICK_DELTA_SECONDS); } catch (e) { console.error('[TickProcessor] tickGovernments failed:', e); }
    // 9f-3: The head of state ages, wears down, and eventually is succeeded.
    // After tickGovernments so stress reads this tick's approval.
    try { tickLeadership(world, TICK_DELTA_SECONDS); } catch (e) { console.error('[TickProcessor] tickLeadership failed:', e); }
    // 9f-4: Cabinet loyalty/corruption drift and resignations; governors work
    // their worlds (stability, unrest, skimming).
    try { tickCabinets(world, TICK_DELTA_SECONDS); } catch (e) { console.error('[TickProcessor] tickCabinets failed:', e); }
    try { tickGovernors(world, TICK_DELTA_SECONDS); } catch (e) { console.error('[TickProcessor] tickGovernors failed:', e); }
    // Ministers and governors grow into the job, up to their potential.
    try { tickLeaderGrowth(world, TICK_DELTA_SECONDS); } catch (e) { console.error('[TickProcessor] tickLeaderGrowth failed:', e); }
    // 9f-5: The chamber divides on tabled bills, terms expire into elections,
    // and the officer corps decides how it feels about all of it.
    try { tickParliament(world, TICK_DELTA_SECONDS); } catch (e) { console.error('[TickProcessor] tickParliament failed:', e); }
    try { tickCoups(world, TICK_DELTA_SECONDS); } catch (e) { console.error('[TickProcessor] tickCoups failed:', e); }
    // A minister's coup in its crisis window (lib/government/crisis.ts): the
    // claims side of a resolution is the worker's (pendingCrisisOutcomes).
    try {
        for (const crisis of tickCoupCrises(world)) console.log(`[Crisis] ${crisis.factionId}: ${crisis.outcome} — ${crisis.plotterName} vs ${crisis.rulerName}`);
    } catch (e) { console.error('[TickProcessor] tickCoupCrises failed:', e); }
    // 9f-6: The empire's ideology drifts toward whoever actually holds power at
    // home. Runs last so it reads this tick's bloc satisfaction.
    try { tickIdeologyDrift(world, TICK_DELTA_SECONDS); } catch (e) { console.error('[TickProcessor] tickIdeologyDrift failed:', e); }
    // 9f-7: Empire Cohesion. Runs LAST in the political block — it reads this
    // tick's approval, corruption, governor loyalty and planetary conditions,
    // and owns the per-faction stability/warFatigue those drivers depend on.
    try { tickCohesion(world, TICK_DELTA_SECONDS); } catch (e) { console.error('[TickProcessor] tickCohesion failed:', e); }
    // 9f-8: Stage 3 of the collapse ladder — collapsed worlds refuse the centre,
    // and crises the government never answered close against it.
    try { tickDefiance(world, TICK_DELTA_SECONDS); } catch (e) { console.error('[TickProcessor] tickDefiance failed:', e); }
    // 9f-8b: Charter companies past the rogue line. Opens the founder's clock,
    // and for any whose clock ran out carries out the break — colonies into a
    // secession crisis, squadrons into a corsair band, the charter to a patron.
    // Before tickSecession so a crisis opened here is live in the same tick.
    try {
        for (const broke of tickRogueCompanies(world)) {
            console.log(`[Corporate] ${broke.companyName} broke from ${broke.founderId}: ${broke.worldsSeceding} world(s), ${broke.fleetsDefected} squadron(s), patron ${broke.patronId ?? 'none'}`);
        }
    } catch (e) { console.error('[TickProcessor] tickRogueCompanies failed:', e); }
    // 9f-8c: Charters coming up for renewal reach the desk; unanswered ones
    // renew on the board's terms. After the rogue pass, which may have removed
    // a company from the table altogether.
    try { tickCharterRenewals(world); } catch (e) { console.error('[TickProcessor] tickCharterRenewals failed:', e); }
    // 9f-8d: Who commands each company board, and since when — a foreign
    // majority starts the clock on moving the charter abroad.
    try { tickBoardControl(world); } catch (e) { console.error('[TickProcessor] tickBoardControl failed:', e); }
    // 9f-9: Stage 4 — worlds past defiance combine into regions asking to leave,
    // and regions that ran out of patience stop asking.
    try { tickSecession(world, TICK_DELTA_SECONDS); } catch (e) { console.error('[TickProcessor] tickSecession failed:', e); }
    // 9f-10: Stage 5 — regions that have held their revolt become states of
    // their own, at war with the empire they left.
    try { tickCivilWar(world, TICK_DELTA_SECONDS); } catch (e) { console.error('[TickProcessor] tickCivilWar failed:', e); }
    // 9g: Sanctions bite (coalition-scaled) and the press cycle runs
    try { tickSanctions(world); } catch (e) { console.error('[TickProcessor] tickSanctions failed:', e); }
    // 9h: Promises judged at deadline, intervention windows close
    try { tickPromises(world); } catch (e) { console.error('[TickProcessor] tickPromises failed:', e); }
    try { tickInterventions(world); } catch (e) { console.error('[TickProcessor] tickInterventions failed:', e); }
    // 9i: AI factions answer offers/gambits/interventions and act on their own
    // (claimed player factions are skipped — see world.claimedFactionIds).
    try { runDiplomaticAI(world); } catch (e) { console.error('[TickProcessor] runDiplomaticAI failed:', e); }
    try { tickPress(world, tickIndex); } catch (e) { console.error('[TickProcessor] tickPress failed:', e); }

    // 10: Visibility refresh (Fog of War)
    step10_visibility(world);
    // 10b: Exploration — survey orders complete (materializing the surveyed
    // system's bodies before anomaly attachment), frontier claims advance, and
    // AI factions found colonies on surveyed unowned worlds. After visibility
    // so a fleet parked next to a body this tick can already colonize it.
    try { step10b_exploration(world); } catch (e) { console.error('[TickProcessor] step10b_exploration failed:', e); }
    // Steps 11-15 lacked the per-step try/catch that every other step has. A single
    // throw here (e.g. a system missing hyperlaneNeighbors) propagated all the way out
    // of the scheduler, which then never advanced its marker — permanently freezing the
    // game clock. Isolate each so one bad record can't stall the whole simulation.
    // 11-pre: reconcile every band's roster against the hulls that actually
    // still exist. Raiders die before this block runs — suppression inside the
    // trade tick, combat before the strategic tick — so every pass below would
    // otherwise price ships that are already wreckage.
    try { reconcileRaiderRosters(world); } catch (e) { console.error('[TickProcessor] reconcileRaiderRosters failed:', e); }
    // 11a: pirate organization metrics — infamy and heat decay, crew loyalty
    // drift. Runs before the org pass so this tick's stage check reads the
    // metrics as they now stand.
    try { tickPirateMetrics(world, TICK_DELTA_SECONDS); } catch (e) { console.error('[TickProcessor] tickPirateMetrics failed:', e); }
    // 11b/11c: score the galaxy, ratchet lawlessness, then roll for new raiding
    // parties in the systems the score says are worth raiding. The index is
    // handed straight to emergence rather than recomputed.
    try {
        const opportunity = tickPiracyOpportunity(world, TICK_DELTA_SECONDS);
        tickPiracyEmergence(world, opportunity);
    } catch (e) { console.error('[TickProcessor] piracy emergence failed:', e); }
    // 11d: base upkeep, concealment, discovery, repair and acquisition. After
    // emergence so a band founded this tick can already buy a hideout, and
    // before the organization pass so this tick's stage check sees the network
    // as it now stands.
    try { tickPirateBases(world, TICK_DELTA_SECONDS); } catch (e) { console.error('[TickProcessor] tickPirateBases failed:', e); }
    // 11e: ransom windows close. Raiding itself is resolved inside the trade
    // tick, where the live flows are.
    try { tickHostages(world); } catch (e) { console.error('[TickProcessor] tickHostages failed:', e); }
    // 11f: protection fees, tribute, tolls, and the recomputation of who
    // actually controls which commerce. After the base tick so a network bought
    // this tick counts toward control, and before the organization pass so the
    // Stage IV gate reads the control it just earned.
    try { tickProtection(world, TICK_DELTA_SECONDS); } catch (e) { console.error('[TickProcessor] tickProtection failed:', e); }
    // 11g: grey markets restock from banked loot, smuggling premiums are
    // collected, and empires advance along the shadow ladder their own
    // black-market habits earned them.
    try { tickPirateShadowEconomy(world, TICK_DELTA_SECONDS); } catch (e) { console.error('[TickProcessor] tickPirateShadowEconomy failed:', e); }
    // 11h: sponsors pay, evidence accumulates against the ones who wanted this
    // kept quiet, and the ladder from suspicion to public exposure advances.
    // After the shadow tick so a traced payment is already on the record.
    try { tickSponsorship(world, TICK_DELTA_SECONDS); } catch (e) { console.error('[TickProcessor] tickSponsorship failed:', e); }
    // 11i: adoption of unaffiliated raiders, internal pressure drift, stage
    // promotion/demotion, dissolution. Runs after emergence so raiders created
    // this tick get an owner immediately — and BEFORE succession, because
    // succession nominates candidates from the wings this pass maintains (and
    // repairs). With the order reversed, a band whose wings were missing opened
    // a contest with no contenders in it before anyone could reseed them.
    try { tickPirateOrganizations(world, TICK_DELTA_SECONDS); } catch (e) { console.error('[TickProcessor] tickPirateOrganizations failed:', e); }
    // 11i-b: leaders die, contests settle or boil over into a split, compatible
    // neighbours combine, and bands that have won everything become states.
    // After the sponsorship tick so an exposure's damage is already priced in.
    try { tickPirateSuccession(world, TICK_DELTA_SECONDS); } catch (e) { console.error('[TickProcessor] tickPirateSuccession failed:', e); }
    try { tickInformants(world, TICK_DELTA_SECONDS); } catch (e) { console.error('[TickProcessor] tickInformants failed:', e); }
    try { tickBounties(world); } catch (e) { console.error('[TickProcessor] tickBounties failed:', e); }
    try { step12_pirateTacticalAI(world); } catch (e) { console.error('[TickProcessor] step12_pirateTacticalAI failed:', e); }
    // 12b: Corporate works within reach of a pirate band are raided; those
    // under an enemy fleet are occupied. After the bands have moved.
    try {
        for (const raid of tickAssetRaids(world)) {
            console.log(`[Corporate] ${raid.kind} on ${raid.companyId} at ${raid.systemId} by ${raid.by} (${Math.round(raid.loot)}cr)`);
        }
    } catch (e) { console.error('[TickProcessor] tickAssetRaids failed:', e); }
    try { step14_empireFleetRepair(world); } catch (e) { console.error('[TickProcessor] step14_empireFleetRepair failed:', e); }
    // step15 (legacy intelligence system) merged into step8_intelligence.
    try { tickForwardBases(world, TICK_DELTA_SECONDS); } catch (e) { console.error('[TickProcessor] tickForwardBases failed:', e); }
    step16_population(world, TICK_DELTA_SECONDS);
    step17_reputationDecay(world, TICK_DELTA_SECONDS);
    step18_leadershipXP(world);
    step19_strategicAI(world);
    step19b_delegatedSystems(world);
    step19c_comeback(world);
    step20_titlesAndSeasons(world);




    // Post-tick: expire stale crises
    await expireAllStaleCrises(now);


    // No post-tick notification: a note every 24 real minutes buried the ones
    // that actually need the player. The tick counter in TopNav is the signal.

    console.log(`[TickProcessor] Tick #${tickIndex} complete.`);
}

// ─── Sub-steps ────────────────────────────────────────────────────────────────

function step1_economy(world: ReturnType<typeof getGameWorldState>, delta: number) {
    try {
        tickEconomy(world, delta);
        // What size costs: colony upkeep, heavier far out and overextended.
        try { tickEmpireUpkeep(world); } catch (e) { console.error('[TickProcessor] tickEmpireUpkeep failed:', e); }
        // The development ladder: works finishing, what the cities cost, AI raising its worlds.
        try { tickDevelopment(world); } catch (e) { console.error('[TickProcessor] tickDevelopment failed:', e); }
    } catch (e) {
        console.error('[TickProcessor] step1_economy failed:', e);
    }
}

function step3_construction(world: ReturnType<typeof getGameWorldState>) {
    try {
        tickConstructionGlobal(world);
    } catch (e) {
        console.error('[TickProcessor] step3_construction failed:', e);
    }
}

function step4_research(world: ReturnType<typeof getGameWorldState>) {
    // Research is tracked via tech state per faction.
    // For each faction with active research slots, advance ticks completed.
    try {
        for (const [factionId, techState] of world.tech) {
            if (!techState.activeSlots) continue;

            // A capable Science Ministry buys real tempo (Government Phase 3).
            let researchSpeed = 1;
            try {
                researchSpeed = Math.max(0.25, 1 + getGovernmentModifiers(world, factionId).research_speed);
            } catch { /* no government on minimal worlds */ }
            // Season legacy: last season's podium finishers carry a permanent
            // tech_mult — the other half of the previously write-only bonus map.
            const legacyTechMult = ((world as any).legacyPrestigeBonuses?.get?.(factionId) as Record<string, number> | undefined)?.tech_mult;
            if (legacyTechMult && legacyTechMult > 0) researchSpeed *= legacyTechMult;

            // Breakthroughs first, so one earned this tick counts toward it.
            const fired = checkBoosts(world as any, factionId, techState);
            // Several at once (deeds done before breakthroughs existed, or a
            // war that ticks three boxes) arrive as one notice, not a flood.
            if (fired.length > 2) {
                fireNotification({
                    id: `research-boost-${factionId}-batch-${world.nowSeconds}`,
                    factionId,
                    category: 'research',
                    priority: 'normal',
                    title: `${fired.length} breakthroughs`,
                    body: `What your empire has already done pays ${Math.round(BOOST_SHARE * 100)}% of: ${fired.map(t => t.name).join(', ')}.`,
                    createdAt: new Date().toISOString(),
                    read: false,
                    linkToTab: 'tech',
                    payload: { techIds: fired.map(t => t.id) },
                });
            }
            for (const tech of fired.length > 2 ? [] : fired) {
                fireNotification({
                    id: `research-boost-${factionId}-${tech.id}`,
                    factionId,
                    category: 'research',
                    priority: 'normal',
                    title: 'Breakthrough',
                    body: `${tech.boost!.text}: "${tech.name}" is ${Math.round(BOOST_SHARE * 100)}% researched${techState.activeSlots.some(s => s.techId === tech.id) ? '' : ' the moment you start it'}.`,
                    createdAt: new Date().toISOString(),
                    read: false,
                    linkToTab: 'tech',
                    payload: { techId: tech.id },
                });
            }

            for (const slot of techState.activeSlots) {
                if (slot.status !== 'researching') continue;

                // Repair pass: slots assigned before ticksRequired was being set
                // are stuck permanently (the completion check below never fires
                // on a falsy requirement). Derive it from the catalog so every
                // in-flight research heals on the first tick after deploy.
                if (slot.techId && !slot.ticksRequired) {
                    const stuckDef = techRegistry.get(slot.techId);
                    if (stuckDef) slot.ticksRequired = ticksForTech(stuckDef);
                }

                slot.ticksCompleted = (slot.ticksCompleted ?? 0) + researchSpeed * (slot.crash ? CRASH_SPEED : 1);
                if (slot.ticksRequired && slot.ticksCompleted >= slot.ticksRequired) {
                    const finishedId = slot.techId;

                    // Mark tech as unlocked. applyUnlock is the engine's single
                    // unlock path — it applies modifier effects AND locks out
                    // mutually exclusive siblings. This step used to re-implement
                    // the effect half inline and skipped the locking half, so
                    // identity forks were not enforced for worker completions.
                    if (finishedId) {
                        // A slot running an assimilation job unlocks the tech as
                        // a copy: same unlock, but carrying adaptation debt until
                        // the workforce catches up with the documents.
                        const wasCopied = techState.assimilating?.includes(finishedId) ?? false;
                        if (wasCopied) {
                            assimilateBlueprint(techState, finishedId);
                            techState.assimilating = techState.assimilating!.filter(id => id !== finishedId);
                        } else {
                            applyUnlock(techState, finishedId);
                        }
                    }

                    // Free the slot. TECH_START_RESEARCH looks for a slot with
                    // status 'empty' or a null techId; leaving the finished tech
                    // parked here would permanently consume the slot, and with
                    // maxSlots defaulting to 1 a faction could research exactly
                    // one technology per game.
                    slot.techId = null;
                    slot.status = 'empty';
                    slot.crash = false;
                    slot.progressHours = 0;
                    slot.ticksCompleted = 0;
                    slot.ticksRequired = 0;

                    const finishedName = finishedId
                        ? (techRegistry.get(finishedId)?.name ?? finishedId)
                        : 'Unknown';
                    fireNotification({
                        id: `research-complete-${factionId}-${finishedId}-${Date.now()}`,
                        factionId,
                        category: 'research',
                        priority: 'normal',
                        title: 'Research Complete',
                        body: `Technology "${finishedName}" has been unlocked.`,
                        createdAt: new Date().toISOString(),
                        read: false,
                        linkToTab: 'tech',
                        payload: { techId: finishedId },
                    });
                }
            }

            // The queue takes the slots that just came free.
            fillSlotsFromQueue(techState, world.nowSeconds);
        }
    } catch (e) {
        console.error('[TickProcessor] step4_research failed:', e);
    }
}

function step4b_emergentTech(world: ReturnType<typeof getGameWorldState>) {
    // Conduct as a research programme: refresh what the ledger derives, then let
    // the catalog decide what a faction's history has earned it.
    try {
        refreshLedgerGauges(world);

        // Passive diffusion. Watching a rival's technology work teaches a little
        // about it, and copied technology slowly stops being second-rate.
        accrueObservationFragments(world as any, world.nowSeconds);
        for (const techState of world.tech?.values() ?? []) {
            for (const domesticated of tickAdaptationDebt(techState)) {
                console.log(`[Tick Worker] ${techState.factionId} has fully domesticated ${domesticated}`);
            }
        }

        for (const reveal of evaluateEmergentTriggers(world)) {
            fireNotification({
                id: `emergent-${reveal.factionId}-${reveal.triggerId}-${Date.now()}`,
                factionId: reveal.factionId,
                category: 'research',
                priority: 'normal',
                title: reveal.granted ? 'Doctrine Established' : 'Doctrine Crystallizing',
                body: reveal.granted
                    ? `${reveal.narrative} "${reveal.techName}" is now ours in practice as well as in principle.`
                    : `${reveal.narrative} "${reveal.techName}" can be researched at ${Math.round((1 - reveal.discount) * 100)}% reduced cost.`,
                createdAt: new Date().toISOString(),
                read: false,
                linkToTab: 'tech',
                payload: { techId: reveal.techId, triggerId: reveal.triggerId, granted: reveal.granted },
            });
        }
    } catch (e) {
        console.error('[TickProcessor] step4b_emergentTech failed:', e);
    }
}

function step5_recruitment(world: ReturnType<typeof getGameWorldState>) {
    // Space-ship production is fully handled by step3 (tickConstructionGlobal ->
    // tickSpaceConstruction), which spawns the finished fleet AND fires the completion
    // notification. This step used to re-scan the same spaceBuildQueue and delete
    // completed orders WITHOUT spawning a fleet — so any order that survived step3
    // (e.g. because step3 threw and was caught) was silently destroyed here, losing the
    // ship and the resources spent on it. Leaving fleet production to step3 removes that
    // double-processing hazard. A dedicated ground/army recruitment queue can hook in here
    // later without touching the ship queue.
}

function step6_trade(world: ReturnType<typeof getGameWorldState>, delta: number) {
    // Trade flow is handled lazily inside tickEconomy.
    // Here we process tribute payments from vassal factions.
    try {
        for (const tribute of world.tributes.values()) {
            if (tribute.status !== 'active') continue;
            // Tribute is processed per tick — find vassal economy and deduct.
            const vassalEconFaction = world.economy.factions.get(tribute.vassalId);
            const overlordEconFaction = world.economy.factions.get(tribute.overlordId);
            if (vassalEconFaction && overlordEconFaction) {
                const amount = tribute.amountPerTick;
                const resourceKey = tribute.resourceType as keyof typeof vassalEconFaction.reserves;
                vassalEconFaction.reserves[resourceKey] =
                    Math.max(0, (vassalEconFaction.reserves[resourceKey] ?? 0) - amount);
                overlordEconFaction.reserves[resourceKey] =
                    (overlordEconFaction.reserves[resourceKey] ?? 0) + amount;
            }
        }
    } catch (e) {
        console.error('[TickProcessor] step6_trade failed:', e);
    }
}

function step7_socialState(world: ReturnType<typeof getGameWorldState>) {
    // Drift planet happiness and unrest toward equilibrium.
    try {
        for (const planet of world.construction.planets.values()) {
            const unrest = planet.stability < 50 ? (50 - planet.stability) * 0.5 : 0;
            let happinessDrift = 0;

            if (planet.stability < 30) {
                happinessDrift = -3;
            } else if (planet.stability > 70) {
                happinessDrift = 1;
            }

            planet.happiness = Math.min(100, Math.max(0, (planet.happiness ?? 80) + happinessDrift));

            // Unrest buildup from low stability
            if (planet.stability < 40 && Math.random() < 0.15) {
                fireNotification({
                    id: `unrest-${planet.id}-${Date.now()}`,
                    factionId: planet.ownerId ?? 'unknown',
                    category: 'politics',
                    priority: 'normal',
                    title: 'Civil Unrest Rising',
                    body: `${planet.name} stability is critically low. Secession risk increasing.`,
                    createdAt: new Date().toISOString(),
                    read: false,
                    linkToTab: 'government',
                    payload: { planetId: planet.id },
                });
            }
        }
    } catch (e) {
        console.error('[TickProcessor] step7_socialState failed:', e);
    }
}

function step16_population(world: ReturnType<typeof getGameWorldState>, delta: number) {
    try {
        PopulationService.tickPopulation(world, delta);
    } catch (e) {
        console.error('[TickProcessor] step16_population failed:', e);
    }
}

function step17_reputationDecay(world: ReturnType<typeof getGameWorldState>, delta: number) {
    try {
        ReputationService.decayReputation(world, delta);
    } catch (e) {
        console.error('[TickProcessor] step17_reputationDecay failed:', e);
    }
}

function step18_leadershipXP(world: ReturnType<typeof getGameWorldState>) {
    try {
        // Passive XP for assigned leaders
        for (const leader of world.leadership.leaders.values()) {
            if (leader.status === 'active' && leader.assignmentId) {
                LeadershipService.grantXP(world, leader.id, 50); // 50 XP per tick for being assigned
            }
        }
    } catch (e) {
        console.error('[TickProcessor] step18_leadershipXP failed:', e);
    }
}

/**
 * True when this faction should be played by the AI. Same convention as the
 * diplomatic AI (lib/ai/diplomatic-ai-service.ts): no claim list at all means
 * the worker couldn't tell us who is human, so NOBODY is treated as AI —
 * better a passive galaxy than an AI recruiting leaders, overwriting
 * doctrines, or launching covert ops in a player's name from their treasury.
 */
function isAIRunFaction(world: any, factionId: string): boolean {
    if (factionId === 'faction-pirates' || factionId === 'faction-neutral') return false;
    const claimed = (world as any).claimedFactionIds;
    if (!Array.isArray(claimed)) return false;
    return !claimed.includes(factionId);
}

function step19_strategicAI(world: ReturnType<typeof getGameWorldState>) {
    try {
        for (const factionId of world.economy.factions.keys()) {
            if (!isAIRunFaction(world, factionId)) continue;
            StrategicAIService.processEmpireTurn(factionId, world);
        }
    } catch (e) {
        console.error('[TickProcessor] step19_strategicAI failed:', e);
    }
}

/**
 * The other side of the AI gate: a HUMAN faction's delegated systems, run by
 * the same services with the conservative choice. Runs after the AI turn so the
 * world it reads is the finished one (lib/delegation/delegation-runner.ts).
 */
function step19b_delegatedSystems(world: ReturnType<typeof getGameWorldState>) {
    try {
        const done = runDelegatedSystems(world as any, TICK_DELTA_SECONDS);
        for (const entry of done) {
            console.log(`[Delegation] ${entry.factionId}/${entry.system}: ${entry.action}`);
        }
    } catch (e) {
        console.error('[TickProcessor] step19b_delegatedSystems failed:', e);
    }
    // The veto feed: unanswered proposals lapse, then the advisors write up
    // what they would do next (lib/ai/advisor-desk.ts → the daily brief).
    try {
        const lapsed = expireProposals(world as any);
        if (lapsed) console.log(`[Advisors] ${lapsed} proposal(s) lapsed unanswered`);
        for (const entry of runAdvisorDesk(world as any)) {
            if (entry.result !== 'quiet') console.log(`[Advisors] ${entry.factionId}: ${entry.advice} → ${entry.result}`);
        }
    } catch (e) {
        console.error('[TickProcessor] advisor desk failed:', e);
    }
}

/**
 * Comeback paths (casual-play Item 7): a fallen player's new state learns a
 * little every strategic tick it survives; new perks are announced.
 */
function step19c_comeback(world: ReturnType<typeof getGameWorldState>) {
    try {
        for (const { factionId, perkIds } of tickComeback(world as any)) {
            fireNotification({
                id: `comeback-perk-${factionId}-${perkIds.join('-')}`,
                factionId, category: 'military', priority: 'normal',
                title: 'GUERRILLA DOCTRINE',
                body: `Your people have learned to fight from nothing. Unlocked: ${perkIds.map(perkName).join(', ')}.`,
                createdAt: new Date(world.nowSeconds * 1000).toISOString(), read: false,
            } as any);
        }
    } catch (e) {
        console.error('[TickProcessor] step19c_comeback failed:', e);
    }
}

function step8_intelligence(world: ReturnType<typeof getGameWorldState>, delta: number) {
    // Unified espionage tick: resolve operations (also ticks agent networks),
    // advance shadow economy nodes, generate Intel, then run AI covert turns.
    // Agent network growth/decay lives in tickAgentNetworks (via tickOperations);
    // the old flat +0.01/hr growth here fought its decay logic and is gone.
    try {
        tickOperations(world, delta);
        tickShadowEconomy(world, delta);
        tickFactionIntel(world, delta);
        tickOpportunityBoard(world, delta);

        // Rebel cells (Item 13a): grievance breeds them, prosperity starves them.
        for (const cell of tickRebellion(world)) {
            console.log(`[REBELLION] a cell formed on ${cell.planetId} (${cell.cause})`);
        }
        // 13b: sponsors pay and leave traces; cells strike.
        tickSponsorships(world);
        for (const act of tickCellActs(world)) {
            console.log(`[REBELLION] ${act.cell.name} ${act.act} on ${act.cell.planetId}${act.caseId ? ` (file ${act.caseId})` : ''}`);
        }
        // 13c: long-lived strong cells come into the open as secession crises,
        // and movements follow their crisis to a settlement, defeat or a state.
        const moved = tickMovements(world);
        for (const cell of moved.rose) console.log(`[REBELLION] ${cell.name} came into the open on ${cell.planetId}`);
        for (const cell of moved.states) console.log(`[REBELLION] ${cell.name} became ${cell.breakawayFactionId}`);
        // 13d: what each person leading a cell from hiding sees.
        refreshSeatViews(world);

        // AI-run factions only: this turn SPENDS the faction's intel points
        // and launches covert operations attributed to it — run on a human's
        // faction it starts wars of espionage the player never chose.
        for (const factionId of world.economy.factions.keys()) {
            if (!isAIRunFaction(world, factionId)) continue;
            processEmpireIntelligenceTurn(factionId, world);
            // ...and works its case files: leads, accusations, leaks (item 12c).
            // ...pays rebels abroad when it is hostile enough (Item 13b)...
            const sponsored = tickAISponsorship(world, factionId);
            if (sponsored) console.log(`[REBELLION] ${factionId} ${sponsored}`);
            // ...and cracks down on cells at home, as hard as its temperament runs (13c).
            const cracked = tickAICrackdowns(world, factionId);
            if (cracked) console.log(`[REBELLION] ${factionId} ${cracked}`);
            for (const act of tickAICases(world, factionId)) {
                console.log(`[AI-CASES] ${factionId} ${act.action}${act.suspectId ? ` ${act.suspectId}` : ''}: ${act.message}`);
            }
        }

        // Attribution records are appended on every resolved operation and were
        // never pruned — with AI espionage live that is unbounded growth inside
        // the shared snapshot, rewritten to Postgres every 30s for weeks. The
        // ladder from suspicion to exposure only ever reads recent history;
        // keep the newest 500.
        const attribution = (world.espionage as any).attributionRecords;
        if (Array.isArray(attribution) && attribution.length > 500) {
            attribution.splice(0, attribution.length - 500);
        }
    } catch (e) {
        console.error('[TickProcessor] step8_intelligence failed:', e);
    }
}

function step9_ongoingEffects(world: ReturnType<typeof getGameWorldState>) {
    // Apply propaganda campaigns, sanctions, and seasonal effects.
    try {
        // Propaganda: decay credibility on active campaigns
        for (const campaign of world.propagandaCampaigns.values()) {
            if (campaign.ticksRemaining > 0) {
                // Propaganda slowly erodes if not refreshed
                campaign.ticksRemaining = Math.max(0, campaign.ticksRemaining - 1);
            }
        }

        // Sanctions: apply per-tick economic pressure via rivalry score
        for (const rivalry of world.rivalries.values()) {
            if (rivalry.activeSanctionIds && rivalry.activeSanctionIds.length > 0) {
                // Sanctions drift shared stability
                world.shared.stability = Math.max(0, world.shared.stability - 0.005);
            }
        }
    } catch (e) {
        console.error('[TickProcessor] step9_ongoingEffects failed:', e);
    }
}

function step10_visibility(world: ReturnType<typeof getGameWorldState>) {
    // Recompute visibility for all active factions
    try {
        // Barra's veil hides a system from everyone but its owner; Rahla's
        // sight opens one to the Buthari alone. Resolved here so the visibility
        // service never has to know which faction is doing it.
        const veiled = cloakedSystems(world);
        for (const factionId of world.economy.factions.keys()) {
            const hidden = veiled.size && !isButhari(world, factionId) ? veiled : undefined;
            const revealed = isButhari(world, factionId) ? revealedSystems(world, factionId) : undefined;
            const override = (hidden || revealed?.size)
                ? { hidden, revealed: revealed?.size ? revealed : undefined }
                : undefined;
            const visibility = computeVisibility(factionId, world.movement, override);
            world.movement.factionVisibility.set(factionId, visibility);
        }
    } catch (e) {
        console.error('[TickProcessor] step10_visibility failed:', e);
    }
}

/**
 * Step 11 (pirate spawning) now lives in lib/piracy/emergence-service.ts.
 *
 * The version that used to sit here rolled a flat chance in every system in the
 * galaxy against local security alone: it produced raiders in empty voids, never
 * noticed a fat undefended trade lane, and gave a victim nothing to investigate.
 * See docs/pirate-system/emergence.md.
 */


/**
 * Step 12: Pirate Tactical AI
 * Processes autonomous behavior for all pirate-faction fleets.
 */
/**
 * Exploration on the worker's own loop, not only at the strategic tick. A ping
 * takes 30 sim seconds and a survey a few real minutes, but orders were only
 * resolved every strategic tick (24 real minutes), so every ping sat on
 * 'pinging' for up to that long. The worker calls this each cycle; the
 * strategic tick still runs it too (idempotent: only orders already due land).
 */
export function advanceExplorationNow(world: ReturnType<typeof getGameWorldState>): void {
    // Orders are stamped and resolved on the movement clock; keep it on the game clock.
    world.movement.nowSeconds = world.nowSeconds;
    try {
        autoSurveyOnArrival(world.movement);
    } catch (e) {
        console.error('[TickProcessor] autoSurveyOnArrival failed:', e);
    }
    resolveExplorationOrders(world);
}

/**
 * Land every exploration order that is due, with its notices, refunds,
 * anomalies and the first-survey deed. Only this: the AI expansion that
 * shares the strategic step must keep the strategic cadence.
 */
function resolveExplorationOrders(world: ReturnType<typeof getGameWorldState>): void {
    seedAnomalyPool(world.movement);
    advanceExploration(
        world.movement,
        TICK_DELTA_SECONDS,
        (systemId) => materializeSystemBodies(world, systemId),
        // Scout died mid-order: refund what the order cost and say so — the
        // alternative was a silent 500cr hole and a button that just reappears.
        (order) => {
            const factionId = order.factionId;
            if (!factionId) return;
            const reserves = world.economy.factions.get(factionId)?.reserves as Record<string, number> | undefined;
            // An arrival survey cost nothing, so a lost one refunds nothing.
            const cost = order.source === 'arrival' ? {} : (ACTION_DEFINITIONS as any).EXPLORE_ISSUE_ORDER?.cost ?? {};
            if (reserves) {
                for (const [res, amt] of Object.entries(cost)) {
                    const key = res.toUpperCase();
                    if (reserves[key] === undefined) continue;
                    reserves[key] = (reserves[key] ?? 0) + (amt as number);
                }
            }
            fireNotification({
                id: `explore-lost-${order.fleetId}-${order.targetSystemId}-${world.nowSeconds}`,
                factionId,
                category: 'military',
                priority: 'normal',
                title: 'SURVEY MISSION LOST',
                body: `The fleet conducting the ${order.mode} of ${world.movement.systems.get(order.targetSystemId)?.name ?? order.targetSystemId} no longer exists.${order.source === 'arrival' ? '' : ' The order fee has been refunded.'}`,
                createdAt: new Date(world.nowSeconds * 1000).toISOString(),
                read: false,
                linkToTab: 'map',
                payload: { systemId: order.targetSystemId },
            } as any);
        },
        // A discovery nobody hears about is not a discovery.
        (systemId, factionId, anomaly) => {
            fireNotification({
                id: `anomaly-${anomaly.id}-${systemId}`,
                factionId,
                category: 'system',
                priority: 'urgent',
                title: `ANOMALY DISCOVERED: ${anomaly.name.toUpperCase()}`,
                body: anomaly.description,
                createdAt: new Date(world.nowSeconds * 1000).toISOString(),
                read: false,
                linkToTab: 'map',
                payload: { systemId, anomalyId: anomaly.id },
            } as any);
        },
        // The reveal itself: tell whoever ordered it that the map changed.
        // Doctrine automation stays quiet — it would fire every few ticks.
        (order, factionId, stage, prevStage) => {
            // The saga: a system charted the first time THIS faction brings it
            // to surveyed. Re-surveys, pings and scans do not count. Automated
            // surveys still do — the map changed either way.
            if (stage === 'surveyed' && prevStage !== 'surveyed') {
                bumpMetric(world, factionId, DEED_SYSTEMS_SURVEYED);
            }
            if (order.isAutomated) return;
            const name = world.movement.systems.get(order.targetSystemId)?.name ?? order.targetSystemId;
            const verb = order.mode === 'ping' ? 'PINGED' : order.mode === 'scan' ? 'SCANNED' : 'SURVEYED';
            const via = order.source === 'relay'
                ? `Relayed from ${world.movement.systems.get(order.relayFromSystemId ?? '')?.name ?? 'your sensor net'}${order.creditsPaid ? ` for ${order.creditsPaid} credits` : ''}.`
                : `Reported by ${world.movement.fleets.get(order.fleetId)?.name ?? 'the fleet'}.`;
            const next = stage === 'pinged'
                ? ' Send your exploration ship there: it surveys the moment it arrives.'
                : stage === 'scanned' ? ' Survey it to map its worlds.' : ' Its worlds are mapped — colonizable ones can be settled.';
            fireNotification({
                id: `explore-done-${factionId}-${order.targetSystemId}-${order.mode}-${world.nowSeconds}`,
                factionId,
                category: 'military',
                priority: 'normal',
                title: `${name.toUpperCase()} ${verb}`,
                body: `${via}${next}`,
                createdAt: new Date(world.nowSeconds * 1000).toISOString(),
                read: false,
                linkToTab: 'map',
                payload: { systemId: order.targetSystemId },
            } as any);
        }
    );
}

function step10b_exploration(world: ReturnType<typeof getGameWorldState>) {
    // Older snapshots predate the anomaly catalog — seed once, idempotent.
    seedAnomalyPool(world.movement);
    resolveExplorationOrders(world);
    tickFrontierClaims(world.movement, TICK_DELTA_SECONDS);
    // A system can reach 'surveyed' without a survey ORDER — passive sensor
    // strength ≥ 0.8 (visibility-service) or the Buthari council override write
    // the stage directly. Materialize bodies for every such system too, or they
    // become permanently body-less dead ends (the explore button hides at
    // 'surveyed', so no order could ever be issued again). Idempotent and
    // deterministic, so re-running for 0-body systems is a cheap no-op.
    const surveyedSystems = new Set<string>();
    for (const factionVis of world.movement.factionVisibility.values()) {
        for (const [sysId, entry] of Object.entries(factionVis)) {
            if ((entry as any)?.revealStage === 'surveyed') surveyedSystems.add(sysId);
        }
    }
    for (const sysId of surveyedSystems) {
        if (!systemHasBodies(world, sysId)) materializeSystemBodies(world, sysId);
    }
    // Mirror anomaly attachments onto the construction record so the client
    // (which only syncs construction planets) can render the discovery.
    for (const node of world.movement.planets.values()) {
        if (node.anomalyIds.length === 0) continue;
        const constr = world.construction.planets.get(node.id);
        if (constr && !constr.tags.includes('anomaly')) constr.tags.push('anomaly');
    }
    tickAIColonization(world);
    // AI factions scout and survey their way outward — colonization above can
    // only settle what a faction can SEE, and before this nothing ever widened
    // an AI's visibility past its home system.
    try { tickAIExpansion(world); } catch (e) { console.error('[TickProcessor] tickAIExpansion failed:', e); }
    // And plant outposts on what colonisation skips (lib/ai/outpost-ai.ts).
    try { tickAIOutposts(world); } catch (e) { console.error('[TickProcessor] tickAIOutposts failed:', e); }
    // AI factions at war lay belt ambushes on the lanes an invader must use.
    try { tickAIBeltAmbush(world as any); } catch (e) { console.error('[TickProcessor] tickAIBeltAmbush failed:', e); }
    // AI empires declare wars, raise battle groups and send them at enemy
    // worlds; the worker lands the troops (aiInvasionOrders, every loop).
    try { tickAIWar(world); } catch (e) { console.error('[TickProcessor] tickAIWar failed:', e); }
    // A sitting ruler in another court: war between the two blows the
    // persona; a court that fell to them fights their wars and pays tribute.
    try {
        for (const line of tickForeignMinisters(world)) console.log(`[Seats] ${line}`);
        for (const turn of tickPuppets(world)) {
            if (turn.joinedWarsOn.length || turn.tribute) console.log(`[Puppet] ${turn.puppetFactionId}: wars on ${turn.joinedWarsOn.join(', ') || 'nobody'}, tribute ${turn.tribute}`);
        }
    } catch (e) { console.error('[TickProcessor] foreign ministers / puppets failed:', e); }
}

function step12_pirateTacticalAI(world: ReturnType<typeof getGameWorldState>) {
    for (const [fleetId, fleet] of world.movement.fleets) {
        if (fleet.factionId !== 'faction-pirates') continue;

        const order = processPirateTurn(fleet, world);
        if (order) {
            if (order.type === 'move') {
                const updated = issueMoveOrder(fleet, order.targetSystemId, 'hyperlane', world.movement);
                world.movement.fleets.set(fleetId, updated);
            } else {
                // For blockade or withdraw, we directly update orders for now
                // In a more robust system, movement-service would handle this.
                fleet.orders = [...fleet.orders, order as any].slice(-5);
            }
        }
    }
}

/**
 * Step 13 (pirate safe-havens) is gone.
 *
 * Its lawlessness progression moved to the opportunity pass in
 * lib/piracy/emergence-service.ts, which drives it from the Piracy Opportunity
 * Index rather than a border-and-security heuristic. Its repair moved to
 * lib/piracy/base-service.ts, where a raider recovers at a base its own
 * organization owns and paid for — not on any system that happens to carry a
 * `corsair_den` tag. Taking the shipyard now makes an enemy's losses permanent.
 * See docs/pirate-system/bases.md.
 */

/**
 * Step 14: Empire Fleet Repair
 * Non-pirate fleets recover strength in owned systems, faster near spaceyards.
 */
function step14_empireFleetRepair(world: ReturnType<typeof getGameWorldState>) {
    for (const fleet of world.movement.fleets.values()) {
        // Only non-pirate fleets use this standard dock repair
        if (fleet.factionId === 'faction-pirates') continue;
        if (!fleet.currentSystemId) continue;

        const currentSys = world.movement.systems.get(fleet.currentSystemId);
        if (!currentSys || currentSys.ownerFactionId !== fleet.factionId) continue;

        // If we are already full strength, skip
        if (fleet.strength >= 1.0) continue;

        // No repair while an enemy fleet holds the system (lib/combat/war-status.ts).
        if (isSystemContested(world, fleet.currentSystemId, fleet.factionId)) continue;

        // Base repair: 0.05
        let repairRate = 0.05;

        // Check for Spaceyard/Drydock (Production buildings)
        const { buildings } = getBuildingsForSystem(fleet.currentSystemId, world.construction);
        const hasSpaceyard = buildings.some(pb => {
            const def = BUILDINGS.find(b => b.id === pb.buildingId);
            return def?.tags.includes('production') || def?.tags.includes('advanced');
        });

        if (hasSpaceyard) {
            repairRate = 0.15;
        }

        // Orbital yards: the best fleet_repair_rate among this faction's
        // planets here. Was summed into OrbitalRatings and read by nobody.
        repairRate += yardRepairBonus(world.construction?.planets?.values?.(), fleet.factionId, fleet.currentSystemId, world.nowSeconds ?? 0);

        // Repair doctrine research scales dock throughput.
        repairRate *= getTechModifier(world, fleet.factionId, 'mil_repair_rate_mult');

        fleet.strength = Math.min(1.0, fleet.strength + repairRate);
        
        if (fleet.strength >= 1.0) {
            console.log(`[REPAIR] Fleet ${fleet.id} fully repaired at ${currentSys.name}`);
        }
    }
}

function step20_titlesAndSeasons(world: ReturnType<typeof getGameWorldState>) {
    // Item 14a: who lost which world, before anyone's fall is diagnosed, so a
    // fallen empire's last loss is on the ledger the tick it falls.
    try { tickLostWorlds(world); } catch (e) { console.error('[TickProcessor] tickLostWorlds failed:', e); }
    try {
        // 1. Diagnose collapse. This is a *status*, never a game-over: a faction
        //    at ELIMINATED is a faction with zero planets, and the same systems
        //    that reduced it offer the road back. Latched, so a sustained
        //    condition announces once instead of every tick.
        for (const factionId of world.economy.factions.keys()) {
            if (factionId === 'faction-pirates' || factionId === 'faction-neutral') continue;

            const defeat = DefeatManager.checkDefeatConditions(factionId, world);
            if (!latchDefeatStatus(world, factionId, defeat.status)) continue;
            if (defeat.status === 'ALIVE') continue;

            fireNotification({
                id: `defeat-${factionId}-${defeat.status}-${world.nowSeconds}`,
                factionId,
                category: 'politics',
                priority: 'urgent',
                title: defeat.status === 'ELIMINATED' ? 'FACTION ELIMINATED' : 'STRATEGIC COLLAPSE',
                body: defeat.active_defeats[0]?.message || 'Your faction has collapsed.',
                createdAt: new Date(world.nowSeconds * 1000).toISOString(),
                read: false,
                linkToTab: 'dashboard',
                payload: { defeatStatus: defeat.status }
            });
        }

        // 1b. Victory evaluators — conquest detection, enlightenment progress,
        //     post-victory transitions. Designed as season-title phase 3 and
        //     never invoked until now; the machinery only ever ran in its own
        //     test file. Before tickTitles so a feat completed this tick is in
        //     the ledger the same strategic cycle.
        try {
            // One notification per event: two empires completing on the same
            // tick used to collapse into a single note naming whichever the
            // Map visited last.
            for (const ev of tickVictory(world, TICK_DELTA_SECONDS)) {
                const name = world.economy.factions.get(ev.factionId)?.name ?? ev.factionId;
                const window = enlightenmentWindowLabel();
                const note = {
                    conquest: { title: 'THE GALAXY HAS A CONQUEROR', body: `${name} has achieved conquest victory. The post-victory era begins.`, priority: 'urgent' },
                    enlightenment_transcending: { title: 'AN EMPIRE BEGINS TO TRANSCEND', body: `${name} has held its people together long enough to begin Transcendence. If it stays whole for ${window} more, it ascends.`, priority: 'urgent' },
                    enlightenment_interrupted: { title: 'TRANSCENDENCE BROKEN', body: `${name} lost its footing and its Transcendence has failed. It must begin again.`, priority: 'normal' },
                    enlightenment_achieved: { title: 'TRANSCENDENCE ACHIEVED', body: `${name} has achieved Enlightenment. Its rivals' own people look on and wonder.`, priority: 'urgent' },
                }[ev.kind];
                fireNotification({
                    id: `victory-${ev.kind}-${ev.factionId}-${world.nowSeconds}`,
                    factionId: 'all',
                    category: 'system',
                    priority: note.priority,
                    title: note.title,
                    body: note.body,
                    createdAt: new Date(world.nowSeconds * 1000).toISOString(),
                    read: false,
                    linkToTab: ev.kind === 'conquest' ? 'dashboard' : 'saga',
                    payload: { victoryEvent: ev.kind, factionId: ev.factionId },
                } as any);
            }
        } catch (e) { console.error('[TickProcessor] tickVictory failed:', e); }

        // 2. Titles: drain triggers, evaluate galactic firsts, migrate any
        //    legacy world.milestones entries into the ledger.
        tickTitles(world);

        // 3. Seasonal cycle. One call does the lot: starts a season if none is
        //    in flight, advances phases, applies modifier pressure, and closes
        //    on the clock through the single unified closer.
        tickSeasonModifiers(world, TICK_DELTA_SECONDS);

    } catch (e) {
        console.error('[TickProcessor] step20_titlesAndSeasons failed:', e);
    }
}




