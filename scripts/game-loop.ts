import * as dotenv from 'dotenv';
import * as path from 'path';
import { pathToFileURL } from 'node:url';
import { deserializeWorld, serializeWorld, cleanWorldForSave, extractFactionShard, injectFactionShard, serializePiracyState, applyPiracySnapshot } from '../lib/persistence/save-service';
import { advanceFleet, issueMoveOrder, changeFleetCourse, isFleetOperational } from '../lib/movement/movement-service';
import { ensureLaneGraph } from '../lib/movement/lane-graph';
import { runStrategicTick, advanceExplorationNow } from '../lib/time/tick-processor';
import { seizeCiviliansOnPirateGround } from '../lib/piracy/pirate-ground-strikes';
import * as chronicle from '../lib/narrative/chronicle';
import { flushChronicle } from '../lib/narrative/chronicle-flush';
import { peekBuffer } from '../lib/narrative/chronicle';
import { runCharacterArcs } from '../lib/government/arcs';
import { bufferWorkerEvent, flushWorkerTelemetry } from '../lib/telemetry/telemetry-store';
import { TechEngine } from '../lib/tech/engine';
import { hasTechFlag } from '../lib/tech/flags';
import { checkOrderTechGate } from '../lib/tech/order-gates';
import { bumpMetric } from '../lib/tech/history-ledger';
import { DEED_WARS_DECLARED, DEED_WARS_DECLARED_ON_US, DEED_FLEETS_DESTROYED, DEED_FLEETS_LOST, DEED_ENVOYS_SENT, DEED_RESEARCH_STARTED, DEED_POLICIES_PROPOSED } from '../lib/tech/deed-metrics';
import { registry as techRegistryForOrders } from '../lib/tech/engine';
import {
    addBlueprint,
    getBlueprint,
    findBlueprintById,
    canAssimilate,
    assimilationTicks,
    absorbConqueredTechnology,
} from '../lib/tech/diffusion-service';
import { stageForInfiltration } from '../lib/espionage/network-stages';

/** Infiltration needed before documents can be lifted at all (embedded network). */
const STEAL_MIN_INFILTRATION = 35;
import { LeadershipService } from '../lib/leadership/leadership-service';
import { processSectorCombats, withdrawFleetHome } from '../lib/combat/combat-manager';
import { dockRepairPerCycle, yardRefitBonus } from '../lib/combat/fleet-repair';
import { blendSpeedBonus, shipCountOf } from '../lib/combat/fleet-speed';
import { CIVILIAN_SHIPS, civilianCount, isCivilianFleet, isCivilianShip, EXPLORER_TIME_FACTOR } from '../lib/combat/civilian-ships';
import { foundOutpost, newCivilianFleet, refreshDockedCivilians, settleWorld } from '../lib/combat/civilian-service';
import { grantStarterKits } from '../lib/start/starter-kit';
import { CRASH_SPEED, crashCost } from '../lib/tech/crash-program';
import { MAX_QUEUE, fillSlotsFromQueue, researchPath } from '../lib/tech/queue';
import { REFORM_COHESION_SHOCK, applyReform } from '../lib/tech/reform';
import { PLAYER_TEMPERAMENTS } from '../lib/ai/ground-general';
import { GROUND_HANDS_ON, fastForward, isAway, markHandsOn, markReady, shouldResolveEarly, sideOf } from '../lib/combat/siege/ready';
import {
    RESERVE_HABITS, WILL_RESERVE_IN, allPieces, autoReserve, cancelCommit, commitBlocked, hold, holdBlocked, landReserves,
    orderCommit, unhold, type ReserveLanding,
} from '../lib/combat/siege/reserves';
import { pruneRecon, reconBlocked, scout } from '../lib/combat/siege/recon';
import { setEdges } from '../lib/combat/siege/edges';
import { groundEdge, hasPerk } from '../lib/tech/perk-readers';
import { buildStory, logRound, type BattleLog } from '../lib/combat/siege/battle-story';
import { devEffects, tierOf } from '../lib/development/ladder';
import { finishDevelopmentWorks, raiseSummary, raiseWorld } from '../lib/development/development-service';
import { WILL_PER_LOSS_SHARE, isBroken, nextWill, openingWill, willChange, type Commander, type SiegeWill, type WillCycle } from '../lib/combat/siege/will';
import {
    COMMAND_HABITS, COMMAND_LABEL, autoOrders, cancelOrder, commandBlocked, commandBuffs, gaveOrders, placeOrder,
    resolveCommand, spendPoint, takeCommand, type CommandKind, type CommandReveal,
} from '../lib/combat/siege/command-orders';
import {
    MOVE_CAPITAL_COHESION_SHOCK, SECTOR_CAPITAL_FORTIFICATION, capitalRank, foundSectorCapitalBlocked, isSeat,
    moveCapitalBlocked, moveSeat, relocateFallenSeat,
} from '../lib/government/capitals';
import { FIRST_WARSHIP_SECONDS } from '../lib/construction/build-time';
import { DEED_AGENTS_RECRUITED, DEED_OPS_LAUNCHED } from '../lib/tech/deed-metrics';
import { outpostBombarded, outpostCaptured, outpostOrder, surfaceLocked, tickOutposts } from '../lib/outposts/outpost-service';
import { tickAIOutpostManagement } from '../lib/ai/outpost-ai';
import { tickSabotageRecovery } from '../lib/espionage/defence-sabotage';
import { commandoRaid, RAID_TARGET_LABEL, type RaidTarget } from '../lib/combat/commando-raid';
import { terrorBombard, startGlassing, stopGlassing, startWorldBreaker, startCrack, powerOver, type RuinNotice } from '../lib/combat/planet-ruin';
import { airDropForce, airDropMen, canDropOn } from '../lib/combat/siege/air-drop';
import { nativeAction, nativesResist, nativeComposition, nativesIdFor, isNativesId, isPseudoEmpireId, type NativeAction } from '../lib/natives/natives';
import {
    designateCamp, setCampMode, purge as campPurge, deport as campDeport, draft as campDraft, campFor, admit as campAdmit,
    inmatesIdFor, isInmatesId, campBuildSpeed, CAMP_BUILD_SPEED, type CampMode,
} from '../lib/camps/labour-camp';
import { blendExperience } from '../lib/combat/veterancy';

/** Rating of a freshly commissioned, empty task force (MIL_BUILD_FLEET). */
const FLEET_SHELL_POWER = 10;
import { initializeFactionHomeWorld } from '../lib/economy/services/initialization-service';
import { issueExploreOrder, issueRelayPing } from '../lib/exploration/exploration-service';
import { hasAsteroidBelt, findBeltAmbusher, ambushedFleet } from '../lib/movement/belts';
import { fireNotification } from '../lib/time/notification-hooks';
import { quoteRelayPing } from '../lib/exploration/ping-cost';
import { drainNotifications } from '../lib/time/notification-hooks';
import { sendPushAlerts } from '../lib/push/push-alerts';
import { registerFactionLabels } from '../lib/time/notification-names';
import { setDelegation, isDelegatedSystem, isDelegated } from '../lib/delegation/delegation-service';
import { resolveProposal, revokeAutoApprove } from '../lib/delegation/advisor-proposals';
import { syncHumanMinisters } from '../lib/government/human-ministers';
import { startPlot, soundOut, answerInvitation, abandonPlot, noteSeat } from '../lib/government/plots';
import { strikePlot, openCrisis, secureActor, arrestActor, seizeCapital, fleeToFleet, chooseSide } from '../lib/government/crisis';
import { applyCrisisOutcomes, persistSeatExposures } from '../lib/breakaway/coup-claims';
import { queueAdvisorOrder } from '../lib/ai/ai-orders';
import { commissionWarfleet } from '../lib/ai/war-ai';

/**
 * Advisor proposals that are a chain of orders rather than one (the
 * `replay` field in lib/delegation/advisor-proposals.ts). Each queues into
 * the AI order outbox as the player's advisors; the drain below runs them
 * through executeOrder like any other.
 */
const ADVISOR_REPLAYS: Record<string, (world: any, factionId: string) => boolean> = {
    warfleet: (world, factionId) => commissionWarfleet(world, factionId, queueAdvisorOrder) !== null,
};
import { CAMPAIGN_MANDATE_CAPITAL, completedGoals, skipCampaign, tickFirstWeekGoals } from '../lib/goals/first-week-goals';
import { tickCampaignRaids } from '../lib/goals/campaign-raid';
import { unlocksForGoal } from '../lib/goals/dock-unlocks';
import { GroundSiegeEngine } from '../lib/combat/siege/siege-engine';
import {
    saveDesign as saveShipDesign,
    deleteDesign as deleteShipDesign,
    resolveRecruitSpec,
    factionDesigns,
    unlockedTechSet,
    type RecruitSpec,
} from '../lib/combat/ship-design-service';
import { mergeBooks, reconcileBooks, refittable, rosterByHull, splitRoster } from '../lib/combat/fleet-roster';
import { isSystemContested } from '../lib/combat/war-status';
import {
    addProfile as addDesignProfile,
    scaleProfile as scaleDesignProfile,
    isShipClass,
    normalizeComposition,
    normalizeUnitKey,
    resolveDesign as resolveShipDesign,
    quoteRefit,
    REFIT_MAX_PER_ORDER,
    unitConfigFor,
} from '../lib/combat/ship-registry';
import { checkShipyardGate, planetYardSource } from '../lib/combat/shipyard-gate';
import { foldSurfaceYards, seedStarterDrydock } from '../lib/orbital/orbital-service';
import {
    initDistrictWar,
    advanceFront,
    occupationShare,
    capitalTaken,
    frontDefenseMultiplier,
    computeFront,
    controllerOf,
    digIn,
    CAPITAL_SECTOR,
    CAPITAL_FALL_CYCLES,
    isPassable,
} from '../lib/combat/siege/district-front';
import { nextMorale } from '../lib/combat/siege/army-morale';
import { defaultGarrison, DEFAULT_GARRISON_TROOPS } from '../lib/combat/siege/garrison';
import { isEmptyWorld, armiesOnGround, groundHolder, digInFortification, payContestUpkeep } from '../lib/combat/siege/contested-ground';
import { blockadeRunGetsThrough } from '../lib/combat/siege/blockade-runners';
import { canSeeSystem } from '../lib/exploration/colonize-service';
import { pacing } from '../lib/combat/siege/siege-pacing';
import { orbitState, orbitalFireFor, canCrossOrbit, skyContested, BLOCKADE_GRACE_CYCLES, BLOCKADE_PHASEOUT_CYCLES } from '../lib/combat/siege/orbit-state';
import { surfaceGuns, gunTargetOf, flakLoss, bombardmentScreen, returnFire, takeLandingLosses, CONTESTED_LANDING_LOSS, GUN_TARGETS, GUN_TARGET_LABEL, type GunTarget } from '../lib/combat/surface-guns';
import {
    computeStrongpoints, entrenchmentBonus, fortificationLevelFor, heldBy, strongpointSectors,
    DEFENDER_MORALE_FLOOR_HALL, LEVY_PER_CYCLE, LEVY_MAX_PER_CYCLE, LEVY_MAX_TOTAL, LEVY_KINDS,
    SAPPER_CYCLES, SAPPER_KINDS, STRONGPOINT_BUILDINGS,
    type Strongpoint,
} from '../lib/combat/siege/strongpoints';
import { reportSiegeEvent } from '../lib/combat/siege/siege-events';
import { applyDefaultDefence } from '../lib/combat/siege/defence-doctrine';
import { isAIRunFaction } from '../lib/ai/belt-ambush-ai';
import { STARVE_SURRENDER_CYCLES } from '../lib/combat/siege/orbit-state';
import {
    capturedFromLosses,
    resolveDisposition,
    ensureLedger,
    type PrisonerDisposition,
} from '../lib/combat/siege/prisoners';
import {
    seedFormations,
    resolveMoves,
    mergeStragglers,
    STRAGGLER_BELOW,
    updateSupply,
    contestedDistricts,
    pruneFormations,
    legalMoves,
    claimUndefended,
    recoverOrganization,
    redeployRoute,
    musterDistrict,
    tallySide,
    type Formation,
} from '../lib/combat/siege/formations';
import { resolveDistrictBattle } from '../lib/combat/siege/district-battle';
import { districtReport, type BattleFactor, type DistrictReport } from '../lib/combat/siege/battle-beats';
import { rollWeather, weatherMultiplier, rollPreMoveChaos, rollPostBattleChaos, WEATHER_EFFECT, WEATHER_LABEL, type ChaosEvent, type WeatherKind } from '../lib/combat/siege/chaos';
import { applyMoments, detectMoments, type DistrictBuff } from '../lib/combat/siege/moments';
import { applyCallIns, callInBlocked, queueCallIn, CALL_INS, type CallInKind } from '../lib/combat/siege/call-ins';
import {
    createPlan,
    tickPlan,
    planningBonus,
    assignedTo,
    type BattlePlan,
} from '../lib/combat/siege/battle-plans';
import { RecruitmentService } from '../lib/combat/recruitment-service';
import { capacityRefusal, reserveFleets, shipCapacity, shipsHeld, troopCapacity, troopsHeld } from '../lib/military/reserve';
import { tickConstructionGlobal, startConstruction, repairBuilding, empireBuildingState } from '../lib/construction/construction-service';
import { BUILDINGS } from '../data/buildings';
import { generateSurface, autoPlaceBuilding } from '../lib/planet-surface/generator';
import { SURFACE_SECTOR_COUNT } from '../lib/planet-surface/types';
import { computeSectorOccupancy } from '../lib/planet-surface/occupancy';
import { roadLinkKeys } from '../lib/planet-surface/roads';
// Static imports for order handlers. These used to be fire-and-forget dynamic
// `import().then(...)` calls inside executeOrder — the mutation could land AFTER
// saveWorldState() had already serialized the world, silently losing the order.
import { launchCatalogOperation } from '../lib/espionage/espionage-service';
import { createOffer, respondToOffer, withdrawOffer, breakTreaty, registerActOfWar, ensureDiplomacyState, shiftRivalry, isAtWar } from '../lib/diplomacy/offer-service';
import { launchGambit, respondToGambit } from '../lib/diplomacy/gambit-service';
import { evaluateSupportAndApply } from '../lib/diplomacy/mandate-service';
import { ensureEmpirePostures } from '../lib/politics/posture-bootstrap';
import { ensureGovernments, grantPoliticalCapital, spendPoliticalCapital, getGovernment } from '../lib/government/government-service';
import { enactPolicy, repealPolicy } from '../lib/government/policy-service';
import { ensureHeadsOfState } from '../lib/government/succession-service';
import { ensureCabinets, appointMinister, dismissMinister, getMinister, APPOINT_MINISTER_COST, DISMISS_MINISTER_COST } from '../lib/government/cabinet-service';
import { ensureGovernors, appointGovernor, APPOINT_GOVERNOR_COST } from '../lib/government/governor-service';
import { lobbyParty, decreePolicy } from '../lib/government/parliament-service';
import { ensureCohesion } from '../lib/government/cohesion-service';
import { repairApprovalCollapse } from '../lib/government/approval-repair';
import { repairFleetShellPower } from '../lib/combat/fleet-power-repair';
import { answerDefiance } from '../lib/government/defiance-service';
import { grantConcession, suppressSecession } from '../lib/government/secession-service';
import { recognizeBreakaway, guaranteeBreakaway } from '../lib/government/foreign-interference-service';
import { purgeOfficers } from '../lib/government/coup-service';
import { recordPoliticalEvent } from '../lib/government/ideology-drift';
import { imposeSanctions, liftSanctions } from '../lib/diplomacy/sanctions-service';
import { makePromise, fulfillPromise } from '../lib/diplomacy/promise-service';
import { intervene, plantRumor } from '../lib/diplomacy/intervention-service';
import { ensurePressState, pushWorldStory } from '../lib/press-system/integration';
import { answerCrisis, reactToCrisis } from '../lib/press-system/crisis';
import { CrisisChoice, StorySource, StoryTruth, CampaignObjective } from '../lib/press-system/types';
import {
    CampaignConfig,
    counterCampaign,
    traceCampaign,
    accuseCampaign,
} from '../lib/press-system/campaigns';
import {
    respondCooperate,
    respondObstruct,
    respondSacrificeOfficial,
    respondPublishFirst,
} from '../lib/press-system/investigations';
import { RNG as PressRNG } from '../lib/press-system/utils';

/**
 * Seed a press RNG per order. Seeding purely from world.nowSeconds gave every
 * order resolved in the same worker cycle an identical roll, so a player could
 * batch actions and get correlated outcomes.
 */
function pressRngFor(world: any, ...parts: string[]): PressRNG {
    let hash = 0;
    for (const part of parts.join('|')) {
        hash = (Math.imul(hash, 31) + part.charCodeAt(0)) | 0;
    }
    return new PressRNG((world.nowSeconds | 0) ^ hash);
}
import { ACTION_DEFINITIONS } from '../lib/actions/registry';
import { deployAgent, recruitAgent, recallAgent } from '../lib/espionage/agent-service';
import { recruitCostForTraits, isValidRecruitTraitList } from '../lib/espionage/agent-types';
import { isKnownSpecies } from '../lib/espionage/dossier';
import { validateCounterIntelPlan, setCounterIntelPlan } from '../lib/espionage/counter-intel';
import { fileAccusation, leakCase, pursueLead } from '../lib/espionage/case-board';
import { crackdownBlocker, CRACKDOWN_CAPITAL } from '../lib/rebellion/cell-service';
import { crackdownWithPrisoners, sponsorCell, cutSponsorship as cutCellSponsorship } from '../lib/rebellion/sponsor-service';
import { declareMovement, orderCellAct, orderGear, orderJobChoice, orderJobStart, orderPlan, orderRecon, refuseSponsor, releaseOrphanSeats, setLyingLow } from '../lib/rebellion/underground-service';
import { answerSanctuaryOrder, demandHandoverOrder, orderCrewJoin, orderCrewLeave, orderJobCommit, orderSanctuaryAsk, orderSanctuaryLeave } from '../lib/rebellion/underground-service';
import { isUndergroundSeatId } from '../lib/rebellion/rebellion-types';
import { seizeOpportunity } from '../lib/espionage/ops-board-service';
import { executeMarketOrder } from '../lib/economy/economy-service';
import { aiInvasionOrders, aiCommandGroundWars, aiFleetTactics, sideGeneral } from '../lib/ai/war-ai';
import { drainAIOrders } from '../lib/ai/ai-orders';
import { POLITICAL_CAPITAL_COSTS } from '../lib/actions/political-costs';
import { checkCeasefireGate, recordTrophyKill } from '../lib/factions/kaerruun';
import { administerSerum, checkSerumGate, infrastructureSpeedFor, recordConquest } from '../lib/factions/sarrak';
import { checkAggressionGate, recordGrievance } from '../lib/factions/buthari';
import { deployChampion, isPlanetScorched, ZUGHRA_ATTRITION } from '../lib/factions/buthari-council';
import {
    captureResistance,
    painMultiplier,
    recordDetonation,
    canRaiseElder,
    chargeElder,
    ELDER_UNIT_TYPE,
} from '../lib/factions/infernoid';
import { terrainCostFor } from '../lib/factions/terrain-affinity';
import { orderBudget, recordDeferred, isUnderFafo } from '../lib/factions/movanite';
import { chargeUnjustifiedWar, chargeHonorLock, isWarDeclaration } from '../lib/factions/leopantheri';
import { shouldDeliberate, recordDeliberation } from '../lib/factions/rhimetals';
import { capacolaSurge, declareVendetta } from '../lib/factions/gabagoon';
import { issueSovereignLoan, forecloseOn } from '../lib/factions/banking-clan';
import { openDebate, resolveDebate } from '../lib/politics/debate-service';
import { ensurePlanetDemographics, refreshPlanetDemographics } from '../lib/galaxy/population-composition';
import { districtTraitsFor } from '../lib/factions/traits-service';
import { ensureFactionTraits } from '../lib/factions/traits-service';
import {
    charterNewCompany,
    getOrCreateFactionState,
    ensureCorporateState,
} from '../lib/economy/corporate/company-registry';
import { issueNewShares, grantMonopolyRight, commandPrivateers, collectCorporateTax } from '../lib/economy/corporate/company-service';
import { CharterPower } from '../lib/economy/corporate/company-types';
import {
    derivePowersFromRights,
    computeInfluence,
    computeStanding,
} from '../lib/economy/corporate/charter-service';
import type { CharterTerms, CorporateRight, RenewalResponse } from '../lib/economy/corporate/charter-types';
import { resolveRenewal } from '../lib/economy/corporate/charter-renewal';
import { reflagCharter } from '../lib/economy/corporate/foreign-control';
import { revokeAgainstRogue } from '../lib/economy/corporate/rogue-service';
import { drawStateLoan } from '../lib/economy/corporate/mission-services';
import { grantCharter, nationalizeCompany } from '../lib/economy/corporate/charter-orders';
import { RIGHT_DEFS } from '../lib/economy/corporate/charter-catalog';
import { resolveDemand, setHostPolicy, type DemandResponse } from '../lib/economy/corporate/corporate-politics';
import {
    resolveCorporateCrisis,
    respondToMegaproject,
    type ProposalResponse,
} from '../lib/economy/corporate/corporate-events';
import {
    buyShares,
    sellShares,
    hostileTakeover,
    mergeCompanies,
} from '../lib/economy/corporate/shareholder-service';
import { advanceSorties } from '../lib/combat/air-mission-service';
import { LOGISTICS_PRIORITIES } from '../lib/logistics/distribution-types';
import {
    startOrbitalConstruction,
    cancelOrbitalConstruction,
    canBuildOrbital,
    orbitalStructureCharge,
    orbitalChargeShortfall,
    applyOrbitalDamage,
    isOrbitSuppressed,
    ensureOrbitalState,
} from '../lib/orbital/orbital-service';
import { ORBITAL_STRUCTURE_BY_ID } from '../data/orbital-structures';
import {
    canUpgradeTrack,
    startTrackUpgrade,
    cancelTrackUpgrade,
    damageInfrastructure,
} from '../lib/infrastructure/infrastructure-service';
import { INFRASTRUCTURE_TRACK_IDS } from '../lib/infrastructure/infrastructure-types';
import {
    canDeclareSpecialization,
    declareSpecialization,
    clearSpecialization,
} from '../lib/specialization/specialization-service';

/**
 * Fleet basePower converts to orbital volley damage at this rate. Tuned so a
 * mid-sized fleet needs several passes to break a fortified orbit, and a token
 * raider needs many.
 */
const ORBITAL_ASSAULT_POWER_FACTOR = 4;
import type { GroundSiegeState, PlanetaryDefenseState, GroundUnitType, TacticalStanceId } from '../lib/combat/siege/siege-types';
import type { GameWorldState } from '../lib/game-world-state';

// Ensure environment variables are loaded BEFORE the db module reads them.
dotenv.config({ path: path.resolve(process.cwd(), '.env.local') });

// Imported dynamically-after-dotenv would be cleaner, but lib/db reads
// DATABASE_URL lazily on first query, so a static import is safe here.
import { prisma } from '../lib/db';
import { loadRecentMessages } from '../lib/messages/message-service';
import { handleLobbyOrder, LOBBY_TAKE_BREAKAWAY } from '../lib/breakaway/seat-service';
import { groupMessagesByFaction } from '../lib/messages/message-rules';
import { ensurePiracyState, playedOrganization } from '../lib/piracy/organization-service';
import { establishBase } from '../lib/piracy/base-service';
import { canLegitimize, legitimize } from '../lib/piracy/succession-service';
import {
    backSuccessor,
    cutSponsorship,
    issueMarque,
    negotiate,
    openSponsorship,
    revokeMarque,
    setOperation,
} from '../lib/piracy/sponsorship-service';
import { signProtectionContract } from '../lib/piracy/protection-service';
import {
    buyFromBlackMarket,
    enforceCustoms,
    sellIntel,
    sellToBlackMarket,
} from '../lib/piracy/black-market-service';
import {
    disposeCapture,
    offerAmnesty,
    postBounty,
} from '../lib/piracy/counter-piracy-service';

const SESSION_DOC_ID = 'default-session';
// Authoritative pirate state, kept out of the snapshot the sync API serves.
const PIRACY_DOC_ID = 'default-session-piracy';

/**
 * What actually comes ashore when a fleet lands troops.
 *
 * This used to be fabricated on the spot — `{ INFANTRY: basePower * 4, ARMOR:
 * basePower * 1 }` — which meant `fleet.transportedArmyIds` was maintained by
 * the embark handler, rendered by the UI, and then thrown away at the beachhead.
 * No unit type outside those two could ever reach an invasion, no matter what
 * was loaded, which is what blocked Elder Infernoids and would have blocked any
 * other bespoke ground unit.
 *
 * The fallback is NOT vestigial and must stay: armies are created at exactly one
 * site (the MIL_RAISE_ARMY handler), so the AI never has any embarked. Removing
 * it would silently reduce every AI invasion to zero troops.
 *
 * Landed armies are CONSUMED — their composition moves to the beachhead and the
 * army record is removed from the fleet and the world. Leaving them aboard would
 * let the same titans land twice, and would double-count them in the Elder cap.
 */
function landingComposition(
    world: GameWorldState,
    fleet: any,
): { composition: Partial<Record<GroundUnitType, number>>; troops: number; consumedArmyIds: string[]; derived: boolean } {
    const composition: Partial<Record<GroundUnitType, number>> = {};
    const consumedArmyIds: string[] = [];
    let troops = 0;

    for (const armyId of (fleet.transportedArmyIds ?? [])) {
        const army = (world as any).movement?.armies?.get?.(armyId);
        if (!army || army.factionId !== fleet.factionId) continue;
        for (const [type, n] of Object.entries(army.composition ?? {})) {
            const count = Math.max(0, Math.floor(Number(n) || 0));
            if (count <= 0) continue;
            composition[type as GroundUnitType] = (composition[type as GroundUnitType] ?? 0) + count;
            troops += count;
        }
        consumedArmyIds.push(armyId);
    }

    if (troops > 0) return { composition, troops, consumedArmyIds, derived: true };

    // Nothing aboard — the pre-existing fabrication, unchanged.
    const fabricated: Partial<Record<GroundUnitType, number>> = {
        INFANTRY: fleet.basePower * 4,
        ARMOR: fleet.basePower * 1,
    };
    return { composition: fabricated, troops: fleet.basePower * 5, consumedArmyIds: [], derived: false };
}

/**
 * Men lost coming down (lib/combat/surface-guns.ts): an invader landing under
 * the defender's surface guns loses men to flak, and anyone landing under a
 * contested sky loses men to the enemy's ships. Takes them from
 * `composition` in place and tells the lander. Returns the men lost.
 */
function landUnderFire(world: GameWorldState, planet: any, factionId: string, side: 'attacker' | 'defender', composition: Record<string, number>): number {
    const flak = side === 'attacker' && planet.ownerId && planet.ownerId !== factionId
        ? flakLoss(surfaceGuns(planet, planet.siege?.districts?.strongpoints)) : 0;
    const contested = skyContested(planet.siege?.orbit) ? CONTESTED_LANDING_LOSS : 0;
    const lost = takeLandingLosses(composition, flak + contested);
    if (lost > 0) {
        const why = [flak ? 'flak from the guns below' : '', contested ? 'enemy ships in a contested sky' : ''].filter(Boolean).join(' and ');
        console.log(`[Tick Worker] ${lost} of ${factionId}'s troops lost landing on ${planet.name} (${why}).`);
        try {
            fireNotification({ id: `landing-fire-${planet.id}-${factionId}-${world.nowSeconds}`, factionId, category: 'combat', priority: 'normal',
                title: `${planet.name}: losses on the way down`, body: `${lost} of our troops were lost landing to ${why}.`,
                createdAt: new Date(world.nowSeconds * 1000).toISOString(), read: false } as any);
        } catch { /* probes run without the queue */ }
    }
    return lost;
}

/** Removes armies that have gone ashore, so nothing lands twice. */
function consumeLandedArmies(world: GameWorldState, fleet: any, armyIds: string[]): void {
    if (!armyIds.length) return;
    for (const armyId of armyIds) {
        (world as any).movement?.armies?.delete?.(armyId);
    }
    fleet.transportedArmyIds = (fleet.transportedArmyIds ?? []).filter((id: string) => !armyIds.includes(id));
}

const POLL_INTERVAL_MS = 5000; // Run every 5 seconds
// Game clock: 75 game-seconds per 5s tick (15x real time). This used to be a
// 15s advance at the top of the tick plus a hidden extra 60s right before the
// save ("demo speed") — consolidated here so the speed is stated exactly once.
const TIME_STEP_SECONDS = 75;
// Fleet physics keep the old top-of-tick 15s step: raising this to
// TIME_STEP_SECONDS would make every fleet arrive 5x sooner and change pacing.
const FLEET_STEP_SECONDS = 15;

// The full-world snapshot is only written every Nth tick (30s), or immediately
// on any tick that processed player orders or ran a strategic tick. Faction
// shards are dirty-checked every tick and written only when changed.
const SNAPSHOT_SAVE_EVERY_TICKS = 6;

// Worker lease (split-brain guard). The world now lives in worker memory
// between ticks, so two workers pointed at the same database would silently
// corrupt state racing each other's saves — a second worker must refuse to
// start while another holds the lease. The lease is a tiny extra doc in the
// sessions collection (reusing its existing `snapshot` attribute), so no
// schema change is needed and clients never see it (they subscribe to the
// session document channel, not the collection).
const LEASE_DOC_ID = 'worker-lease';
const LEASE_TTL_MS = 15 * 60 * 1000;
const LEASE_RENEW_INTERVAL_MS = 5 * 60 * 1000;
const WORKER_ID = `worker-${process.pid}-${Math.random().toString(36).slice(2, 8)}`;

// Overlap guard: a cycle that takes longer than POLL_INTERVAL_MS (big snapshot
// serialize, slow network) used to overlap the next setInterval firing — two
// concurrent cycles double-advancing time and racing each other's saves.
let cycleInProgress = false;

// In-memory authoritative world. Loaded once, mutated in place every tick;
// re-loaded from the last saved snapshot only after an error leaves it suspect.
let cachedWorld: GameWorldState | null = null;
let tickCounter = 0;
let lastLeaseRenewal = 0;

// Dirty-tracking: last serialized strings actually written to the database.
// Writes are skipped while the serialized form is unchanged.
let lastSnapshotKey = '';
const lastShardSaved = new Map<string, string>();

// Every faction id that has (or had) a shard row. A fleet-only faction (e.g.
// the Genthouli raiders — no economy/tech record) drops out of the
// fleet-owner save set the moment its last fleet dies; without one final
// shard write, the stale shard would resurrect the dead fleet on reload.
const knownShardFactionIds = new Set<string>();

// Order-queue polling backs off to every 4th tick (20s) once the queue has
// been empty for ~2 minutes; any order found snaps it back to every tick.
const IDLE_ORDER_POLL_EVERY = 4;
const IDLE_ORDER_POLL_AFTER_EMPTY = 24;
let emptyOrderPolls = 0;
let orderPollSkip = 0;

/**
 * Order ids the Rhimetal hive has already deliberated over.
 *
 * Deliberation delays an unprovoked strike by exactly one poll, so an id is
 * recorded on the tick it is held and executed on the next — without this latch
 * the same order would be deferred forever and the doctrine would read as a
 * silent refusal rather than a delay. In-memory on purpose: a worker restart
 * simply lets the order through, which fails toward acting rather than toward
 * an order the player can never issue.
 */
const deliberatedOrders = new Set<string>();

/**
 * Loads the authoritative world from the session snapshot + faction shards
 * and normalizes legacy data. Called once at startup and after any tick error.
 */
// Exported for dev staging scripts (scripts/stage-ground-test.ts), which load,
// edit and save the world while no worker is running.
export async function loadWorld(): Promise<GameWorldState> {
    const doc = await prisma.multiplayerSession.findUniqueOrThrow({ where: { id: SESSION_DOC_ID } });
    const world = deserializeWorld(doc.snapshot);

    // Pirate state lives in its own row, deliberately absent from the snapshot
    // clients poll. Restore it before anything reads world.piracy.
    try {
        const piracyDoc = await prisma.multiplayerSession.findUnique({ where: { id: PIRACY_DOC_ID } });
        applyPiracySnapshot(world, piracyDoc?.snapshot);
    } catch (err) {
        console.log('[Tick Worker] No stored pirate state; starting from what the snapshot carries.');
    }

    // Phase 4: Reconstruct World from Shards
    try {
        // No take limit and a stable order: shards are the ONLY copy of each
        // faction's fleets, economy and tech (cleanWorldForSave clears them from
        // the snapshot), and Postgres gives no ordering without ORDER BY — so a
        // cap silently dropped whichever factions fell outside it, differently
        // on each restart. Rows are never deleted, so the count only grows.
        const factionDocs = await prisma.gameFactionShard.findMany({ orderBy: { id: 'asc' } });
        for (const fDoc of factionDocs) {
            injectFactionShard(world, fDoc.data);
            knownShardFactionIds.add(fDoc.factionId || fDoc.id);
        }
    } catch (err) {
        console.log('[Tick Worker] Could not load game_factions shards, proceeding with main session.');
    }

    // Ensure collections required for combat exist (for 1.0 migration)
    if (!world.activeCombats) world.activeCombats = new Map();
    if (!world.rivalries) world.rivalries = new Map();
    ensureDiplomacyState(world);
    // Seed empire postures + blocs (internal politics) for factions lacking
    // them — pre-Phase-3 worlds never created any.
    try { ensureEmpirePostures(world); } catch (e) { console.error('[Tick Worker] Posture bootstrap failed:', e); }
    try { ensurePressState(world); } catch (e) { console.error('[Tick Worker] Press bootstrap failed:', e); }
    // Per-faction government state. Runs AFTER postures — it reads the posture's
    // governmentId to pick the profile in data/governments.
    try { ensureGovernments(world); } catch (e) { console.error('[Tick Worker] Government bootstrap failed:', e); }
    // Seat a head of state per government and stock the recruitment pools —
    // nothing had ever created a Leader, so the pool was permanently empty.
    try { ensureHeadsOfState(world); } catch (e) { console.error('[Tick Worker] Head-of-state bootstrap failed:', e); }
    // Cabinet seats and planetary governors (the planet record's governorId has
    // existed since the construction pillar and nothing ever set it).
    try { ensureCabinets(world); } catch (e) { console.error('[Tick Worker] Cabinet bootstrap failed:', e); }
    try { ensureGovernors(world); } catch (e) { console.error('[Tick Worker] Governor bootstrap failed:', e); }
    // Cohesion records for every owned world. Runs after governors — governor
    // loyalty is one of the drivers it reads.
    try { ensureCohesion(world); } catch (e) { console.error('[Tick Worker] Cohesion bootstrap failed:', e); }
    // One-off: a galaxy that ran under the approval collapse gets the stocks
    // the bug destroyed put back (lib/government/approval-repair.ts). After the
    // bootstraps above — it reads postures, press, governments and cohesion —
    // and a no-op on every load after the first, and on a healthy galaxy.
    try {
        const repair = repairApprovalCollapse(world);
        if (repair.applied) {
            for (const line of repair.lines) console.log(`[Tick Worker] Approval repair: ${line}`);
        }
    } catch (e) { console.error('[Tick Worker] Approval repair failed:', e); }
    // One-off: fleets commissioned while an empty shell still rated 100 power
    // carry the extra 90 into every battle (lib/combat/fleet-power-repair.ts).
    // Fleets come from the faction shards, restored above.
    try {
        const repair = repairFleetShellPower(world as any);
        for (const f of repair.fixed) console.log(`[Tick Worker] Fleet power repair: ${f.name} (${f.fleetId}) ${f.from} -> ${f.to}`);
    } catch (e) { console.error('[Tick Worker] Fleet power repair failed:', e); }
    // Charter Corporations: the political ledgers plus per-company backfill for
    // snapshots written before companies had charters, personalities or a board.
    try { ensureCorporateState(world); } catch (e) { console.error('[Tick Worker] Corporate bootstrap failed:', e); }
    // Per-faction bespoke mechanics. After the shard restore above, because it
    // reads economy.factions — those records come from shards, not the snapshot.
    try { ensureFactionTraits(world); } catch (e) { console.error('[Tick Worker] Faction-traits bootstrap failed:', e); }
    // Who lives on each world. After faction traits, because a Sarrak slave
    // world renders its conquered population as unfree rather than resident.
    try { ensurePlanetDemographics(world); } catch (e) { console.error('[Tick Worker] Demographics bootstrap failed:', e); }
    if (!world.movement.sorties) world.movement.sorties = new Map();

    // Normalize snapshot data: systems saved by older snapshots can be missing
    // array fields, which crashes tick steps that iterate them
    // (`hyperlaneNeighbors is not iterable`, `tags.includes` throws, etc.).
    for (const sys of world.movement.systems.values()) {
        if (!Array.isArray((sys as any).hyperlaneNeighbors)) (sys as any).hyperlaneNeighbors = [];
        if (!Array.isArray((sys as any).tags)) (sys as any).tags = [];
    }

    // Every snapshot written so far saved an EMPTY lane graph (the loader never
    // read the link list), which left fleets on deep-space crossings and every
    // BFS consumer — sensors, cohesion, press, border detection — looking at a
    // galaxy of isolated systems. Rebuild it once; later saves carry the lanes.
    try { ensureLaneGraph(world.movement.systems); } catch (e) { console.error('[Tick Worker] Lane graph bootstrap failed:', e); }

    return world;
}

/**
 * Acquires or renews the worker lease. Returns false if another live worker
 * holds it. Read-then-write, so a narrow race window exists — this guards the
 * realistic failure mode (a forgotten worker on another machine), not
 * adversarial concurrency.
 */
async function acquireLease(): Promise<boolean> {
    const now = Date.now();
    const leasePayload = {
        snapshot: JSON.stringify({ holderId: WORKER_ID, expiresAt: now + LEASE_TTL_MS }),
        lastTickAt: new Date(now).toISOString(),
    };
    const doc = await prisma.multiplayerSession.findUnique({ where: { id: LEASE_DOC_ID } });
    if (!doc) {
        await prisma.multiplayerSession.create({ data: { id: LEASE_DOC_ID, ...leasePayload } });
        lastLeaseRenewal = now;
        return true;
    }
    let holder: { holderId: string; expiresAt: number } | null = null;
    try { holder = JSON.parse(doc.snapshot); } catch { holder = null; }
    if (holder && holder.holderId !== WORKER_ID && holder.expiresAt > now) {
        // The lease says someone holds it — but is the holder ALIVE? A healthy
        // worker force-saves the session snapshot at least every 30 seconds
        // (SNAPSHOT_SAVE_EVERY_TICKS), so a session row untouched for minutes
        // means the holder is gone (OOM-kill, power loss, laptop sleep) and its
        // unexpired lease is a corpse. This used to freeze the game for up to
        // 15 minutes after every hard crash and made scripts/clear-lease.ts a
        // routine ops chore; now the replacement takes over on its own.
        const HOLDER_DEAD_AFTER_MS = 3 * 60 * 1000;
        try {
            const session = await prisma.multiplayerSession.findUnique({ where: { id: SESSION_DOC_ID } });
            const lastSaveMs = session?.updatedAt?.getTime() ?? 0;
            if (lastSaveMs && now - lastSaveMs < HOLDER_DEAD_AFTER_MS) {
                return false; // holder demonstrably alive — back off
            }
            console.warn(`[Tick Worker] Lease held by ${holder.holderId} but the session has not been saved for ${Math.round((now - lastSaveMs) / 1000)}s — holder presumed dead, taking over.`);
        } catch {
            return false; // can't verify liveness — err on the side of not split-braining
        }
    }
    await prisma.multiplayerSession.update({ where: { id: LEASE_DOC_ID }, data: leasePayload });
    lastLeaseRenewal = now;
    return true;
}

/** Marks the lease expired so a replacement worker can start immediately. */
async function releaseLease(): Promise<void> {
    try {
        await prisma.multiplayerSession.update({
            where: { id: LEASE_DOC_ID },
            data: {
                snapshot: JSON.stringify({ holderId: WORKER_ID, expiresAt: 0 }),
                lastTickAt: new Date().toISOString(),
            },
        });
    } catch { /* best effort */ }
}

async function runGameTick() {
    if (cycleInProgress) {
        console.warn('[Tick Worker] Previous cycle still running — skipping this interval.');
        return;
    }
    cycleInProgress = true;
    cycleStartedAtMs = Date.now();

    try {
        // Lease renewal — 2 tiny ops per 5 minutes. If another worker has taken
        // over (our lease expired while this process was suspended), stop
        // rather than fight over the world.
        if (Date.now() - lastLeaseRenewal > LEASE_RENEW_INTERVAL_MS) {
            if (!(await acquireLease())) {
                console.error('[Tick Worker] Lost the worker lease to another process — shutting down.');
                process.exit(1);
            }
        }

        // 1. Authoritative world lives in memory across ticks. The worker is
        // the only writer, so re-reading its own writes every 5s (session doc
        // + all faction shards, ~35k reads/day) was pure waste.
        if (!cachedWorld) cachedWorld = await loadWorld();
        let world = cachedWorld;
        tickCounter++;

        // 2. Advance Simulation Time
        const oldNow = world.nowSeconds;
        world.nowSeconds += TIME_STEP_SECONDS;
        // The movement layer keeps its own clock, and nothing advanced it: it sat
        // at the galaxy's creation date, so every ping, scan and survey was stamped
        // and resolved on a frozen clock and never landed. One clock, every cycle.
        if (world.movement) world.movement.nowSeconds = world.nowSeconds;

        // 3a. Grave-sweep: failed orders are kept as processed=true rows (their
        // failure reason already reached the player via lastOrderError), and
        // nothing ever deleted them — weeks of 14 players' rejected clicks grow
        // the table monotonically. Hourly, drop rows older than a day.
        if (tickCounter % 720 === 1) {
            prisma.gameOrder.deleteMany({
                where: { processed: true, createdAt: { lt: new Date(Date.now() - 24 * 3600 * 1000) } },
            }).then(r => {
                if (r.count > 0) console.log(`[Tick Worker] Pruned ${r.count} processed order row(s).`);
            }).catch(() => { /* retried next hour */ });
        }

        // 3. Process Pending Player Orders (server-side filter on processed=false;
        // executed orders are deleted, so the queue can never starve).
        let pendingOrders: any[] = [];
        if (emptyOrderPolls >= IDLE_ORDER_POLL_AFTER_EMPTY && orderPollSkip < IDLE_ORDER_POLL_EVERY - 1) {
            // Queue has been empty for ~2 min — back off to a 20s poll cadence.
            orderPollSkip++;
        } else {
            orderPollSkip = 0;
            pendingOrders = await prisma.gameOrder.findMany({
                where: { processed: false },
                orderBy: { createdAt: 'asc' },
                take: 100,
            });
            if (pendingOrders.length > 0) emptyOrderPolls = 0;
            else emptyOrderPolls++;
        }

        if (pendingOrders.length > 0) {
            console.log(`[Tick Worker] Executing ${pendingOrders.length} player orders...`);
            // Movanite command bottleneck: a per-faction ceiling on how many
            // orders clear the subcommittees this tick. Infinity for everyone
            // else, so this loop is unchanged for them by construction.
            //
            // Over-budget orders are DEFERRED, never dropped: we skip execution
            // and leave the row `processed: false`, so the very next poll picks
            // it up, still in createdAt order. A dropped order would be a silent
            // failure — the exact shape this codebase keeps producing.
            const orderBudgets = new Map<string, number>();
            const deferredByFaction = new Map<string, number>();
            for (const orderDoc of pendingOrders) {
                // A seat in a breakaway state (casual-play Item 7). Written only
                // by lib/breakaway/seat-service.ts, never by the player order
                // path; handled here because it changes the world and writes the
                // claim. Not retried: the lobby shows the outcome and can ask again.
                if (orderDoc.actionId === LOBBY_TAKE_BREAKAWAY) {
                    try {
                        const outcome = await handleLobbyOrder(world, JSON.parse(orderDoc.payload));
                        console.log(`[Tick Worker] Breakaway seat: ${outcome.message}`);
                    } catch (e: any) {
                        console.error('[Tick Worker] Breakaway seat failed:', e?.message ?? e);
                    }
                    await prisma.gameOrder.delete({ where: { id: orderDoc.id } }).catch(() => {});
                    continue;
                }
                const fid = orderDoc.factionId;
                if (!orderBudgets.has(fid)) orderBudgets.set(fid, orderBudget(world, fid));
                const left = orderBudgets.get(fid)!;
                if (left <= 0) {
                    deferredByFaction.set(fid, (deferredByFaction.get(fid) ?? 0) + 1);
                    continue;
                }
                // Rhimetal doctrine of delay. Reuses the same defer-not-drop
                // machinery: the hive discusses an unprovoked strike for a tick,
                // and the order lands one tick late rather than being refused.
                // Distinct from the Buthari (gated) and Leo-pantheri (priced) —
                // the source says the doctrine may DELAY aggressive action.
                if (!deliberatedOrders.has(orderDoc.id)) {
                    try {
                        const payloadPeek = JSON.parse(orderDoc.payload);
                        const target = resolveOrderTargetFaction(world, orderDoc.actionId, payloadPeek);
                        if (shouldDeliberate(world, fid, orderDoc.actionId, target)) {
                            deliberatedOrders.add(orderDoc.id);
                            recordDeliberation(world, fid);
                            console.log(`[Tick Worker] ${fid}: the collective deliberates ${orderDoc.actionId}.`);
                            continue;
                        }
                    } catch { /* malformed payload falls through to the normal path */ }
                }
                orderBudgets.set(fid, left - 1);
                try {
                    const payload = JSON.parse(orderDoc.payload);
                    // Who gave the order, for handlers that care (a minister's
                    // plot is the minister's). Stripped from nothing: the
                    // payload is consumed here and never written back.
                    if (orderDoc.seatId) payload.__issuer = { userId: orderDoc.issuedBy, seatId: orderDoc.seatId };
                    executeOrder(world, orderDoc.actionId, payload, orderDoc.factionId);
                    // Delete on success — keeps the queue table empty so it can
                    // never starve, and avoids unbounded growth.
                    await prisma.gameOrder.delete({ where: { id: orderDoc.id } });
                } catch (e) {
                    console.error(`[Tick Worker] Order ${orderDoc.id} failed:`, e);
                    // Mark failed orders processed so they aren't retried in a loop.
                    try {
                        await prisma.gameOrder.update({ where: { id: orderDoc.id }, data: { processed: true } });
                    } catch {
                        // Marking failed — delete instead, so a poisoned order
                        // can't be retried forever.
                        try { await prisma.gameOrder.delete({ where: { id: orderDoc.id } }); } catch { /* best effort */ }
                    }
                }
            }
            for (const [fid, count] of deferredByFaction) {
                recordDeferred(world, fid, count);
                console.log(`[Tick Worker] ${fid}: ${count} order(s) held over by bureaucratic gridlock.`);
            }
        }

        // 4. Real-time Physics: Fleet Movement
        let fleetsMoved = 0;
        for (const [fleetId, fleet] of world.movement.fleets) {
            if (fleet.destinationSystemId) {
                const updated = advanceFleet(fleet, FLEET_STEP_SECONDS, world.movement);
                // Belt ambush: the moment a fleet completes a hop INTO a system
                // (arriving or just passing through), a belt-lurking fleet of a
                // faction at war with it springs. The mover is dragged out of
                // transit and parked here; the combat manager engages them this
                // same tick and reads the ambush stamp for the opening round.
                const arrivedAt = updated.currentSystemId && !fleet.currentSystemId ? updated.currentSystemId : null;
                const passingThrough = !updated.currentSystemId && updated.plannedPath.length > 1 && updated.plannedPath[0] !== fleet.plannedPath[0]
                    ? updated.plannedPath[0] : null;
                const entered = arrivedAt ?? passingThrough;
                const ambusher = entered ? findBeltAmbusher(world, updated, entered) : null;
                if (entered && ambusher) {
                    const stopped = ambushedFleet(updated, entered, ambusher, world.nowSeconds);
                    world.movement.fleets.set(fleetId, stopped);
                    const where = world.movement.systems.get(entered)?.name ?? entered;
                    const stamp = new Date(world.nowSeconds * 1000).toISOString();
                    fireNotification({
                        id: `ambush-${entered}-${fleetId}-${world.nowSeconds}`,
                        factionId: stopped.factionId,
                        category: 'military', priority: 'urgent',
                        title: `AMBUSHED AT ${where.toUpperCase()}`,
                        body: `${stopped.name ?? fleetId} was jumped from the asteroid belt by ${ambusher.name ?? ambusher.id}. The fleet is held in-system and fighting.`,
                        createdAt: stamp, read: false, linkToTab: 'map', payload: { systemId: entered },
                    } as any);
                    fireNotification({
                        id: `ambush-sprung-${entered}-${ambusher.id}-${world.nowSeconds}`,
                        factionId: ambusher.factionId,
                        category: 'military', priority: 'urgent',
                        title: `AMBUSH SPRUNG AT ${where.toUpperCase()}`,
                        body: `${ambusher.name ?? ambusher.id} struck ${stopped.name ?? fleetId} from the belt. They open shaken; press it.`,
                        createdAt: stamp, read: false, linkToTab: 'map', payload: { systemId: entered },
                    } as any);
                    console.log(`[Tick Worker] AMBUSH at ${entered}: ${ambusher.factionId} (${ambusher.id}) sprang on ${stopped.factionId} (${fleetId}).`);
                } else {
                    world.movement.fleets.set(fleetId, updated);
                }
                fleetsMoved++;
            }
        }
        if (fleetsMoved > 0) console.log(`[Tick Worker] Advanced ${fleetsMoved} fleets in transit.`);

        // 4.5. Real-time Conflict: Sector Combats & Air Sorties
        processSectorCombats(world);

        // 4.54. Outposts run their shifts (lib/outposts).
        try { tickOutposts(world); } catch (e: any) { console.warn('[Tick Worker] tickOutposts failed:', e.message); }
        // Camp breakouts flagged by the strategic tick become sieges here (lib/camps).
        for (const p of world.construction.planets.values() as Iterable<any>) {
            if (p.camp?.pendingBreakout) { delete p.camp.pendingBreakout; try { startCampBreakout(world, p); } catch (e: any) { console.warn('[Tick Worker] startCampBreakout failed:', e.message); } }
        }
        // Sabotaged defences whose time is up come back (lib/espionage/defence-sabotage.ts).
        try { tickSabotageRecovery(world); } catch (e: any) { console.warn('[Tick Worker] tickSabotageRecovery failed:', e.message); }
        try { tickAIOutpostManagement(world); } catch (e: any) { console.warn('[Tick Worker] tickAIOutpostManagement failed:', e.message); }

        // 4.55. Civilian ships: who is docked where, and what spy ships see.
        try { refreshDockedCivilians(world); } catch (e: any) { console.warn('[Tick Worker] refreshDockedCivilians failed:', e.message); }

        // 4.6. AI battle groups parked on an enemy world press the invasion
        // through the player's own handler (lib/ai/war-ai.ts decides where).
        for (const order of aiInvasionOrders(world)) {
            try {
                executeOrder(world, 'MIL_INVASION_PLANET', order.payload, order.factionId);
            } catch (e: any) {
                console.warn(`[Tick Worker] AI invasion by ${order.factionId} failed:`, e.message);
            }
        }
        // ...and command both sides' ground wars where a side is AI-run.
        try { aiCommandGroundWars(world); } catch (e: any) { console.warn('[Tick Worker] AI ground command failed:', e.message); }
        // ...and fight their fleets as a player does: battle stances, retreats,
        // merges, bombardment, raids, giving up a lost siege (queued, drained below).
        try { aiFleetTactics(world); } catch (e: any) { console.warn('[Tick Worker] AI fleet tactics failed:', e.message); }
        // 4.7. Orders AI empires queued (lib/ai/ai-orders.ts) run through the
        // player's own handlers: same gates, same charges, same deed counters.
        try { drainAIOrders(world, executeOrder, orderBudget); } catch (e: any) { console.warn('[Tick Worker] AI order drain failed:', e.message); }
        
        // 4. Process Construction
        tickConstructionGlobal(world);

        // 5. Process Ground Recruitment
        RecruitmentService.tick(world);

        // 5.5. Exploration resolves every cycle, not only at the strategic tick:
        // pings land in seconds and an exploration ship surveys where it
        // arrives (lib/time/tick-processor.ts advanceExplorationNow).
        try { advanceExplorationNow(world); } catch (e: any) { console.warn('[Tick Worker] exploration step failed:', e.message); }
        // 5.6. Pirates on their own ground take unescorted unarmed ships
        // (armed visitors they outgun are fought by processSectorCombats).
        try {
            for (const s of seizeCiviliansOnPirateGround(world)) console.log(`[Piracy] ${s.fleetName} (${s.factionId}) seized at ${s.systemId}.`);
        } catch (e: any) { console.warn('[Tick Worker] pirate ground step failed:', e.message); }

        // 6. Advance air sorties (static import — runs before the save, always)
        try {
            advanceSorties(world);
        } catch (e: any) {
            console.warn('[Tick Worker] advanceSorties failed:', e.message);
        }

        // 5. Strategic Tick check (6-hour windows)
        const currentTickWindow = Math.floor(world.nowSeconds / (6 * 3600));
        const lastTickWindow = Math.floor(oldNow / (6 * 3600));

        const strategicFired = currentTickWindow > lastTickWindow;
        // Who is human. The diplomatic AI must never answer for a player, the
        // advisors (lib/delegation) and first-week goals only exist for players,
        // so the list has to be there from the first cycle after boot and pick
        // up a new claim within a minute — not wait up to 24 minutes for the
        // next strategic tick. One small table, read once a minute.
        const claimsStale = strategicFired
            || !Array.isArray((world as any).claimedFactionIds)
            || tickCounter % 12 === 1;
        if (claimsStale) {
            try {
                const claims = await prisma.playerProfile.findMany({ select: { factionId: true, displayName: true } });
                // An underground seat (Item 13d) is not an empire until its
                // state exists: kept off the list every AI and player-only system
                // reads, and handed to its cell instead. A seat whose holder let
                // go frees the cell.
                const ids = claims.map(c => c.factionId).filter(Boolean) as string[];
                releaseOrphanSeats(world, ids);
                (world as any).claimedFactionIds = ids.filter(id => !isUndergroundSeatId(id) || world.economy.factions.has(id));

                // Same pass feeds the notification rewriter below: who holds
                // which empire, so a note can say "played by <name>".
                const heldBy: Record<string, string> = {};
                for (const c of claims) {
                    if (c.factionId && c.displayName && (!isUndergroundSeatId(c.factionId) || world.economy.factions.has(c.factionId))) heldBy[c.factionId] = c.displayName;
                }
                (world as any).factionPlayerNames = heldBy;
            } catch {
                // Table unreadable — keep the previous list rather than letting
                // the AI speak for humans.
            }
            // New empires and new claims get their first ships and quick builds.
            for (const id of grantStarterKits(world)) console.log(`[Start] Starter kit granted to ${id}.`);
            // Friends in cabinets (lib/government/human-ministers.ts): the
            // seat table is mirrored into the governments on the same cadence.
            try {
                const seats = await prisma.factionSeat.findMany({ select: { id: true, userId: true, factionId: true, portfolio: true, persona: true, exposed: true } });
                const sync = syncHumanMinisters(world as any, seats.map(({ userId: _u, ...s }) => s));
                for (const id of sync.seated) console.log(`[Seats] seated ${id}`);
                for (const id of sync.vacated) console.log(`[Seats] vacated ${id}`);
                // Whom each holder truly serves (lib/government/foreign-ministers.ts):
                // worker-only knowledge, copied onto the public seat record once exposed.
                const byUser = new Map((await prisma.playerProfile.findMany({ select: { userId: true, factionId: true } })).map(p => [p.userId, p.factionId]));
                const allegiances = new Map<string, string>();
                for (const s of seats) {
                    const own = byUser.get(s.userId);
                    if (own && own !== s.factionId && !isUndergroundSeatId(own)) allegiances.set(s.id, own);
                }
                (world as any).seatAllegiances = allegiances;
                for (const s of (world as any).seats ?? []) if (s.exposed) s.exposedAs = allegiances.get(s.id);
            } catch (e: any) {
                console.warn('[Tick Worker] seat sync failed:', e?.message ?? e);
            }
        }

        // Messages between players (lib/messages). The table is the truth and
        // /api/messages writes it; the worker only sorts each empire's own
        // correspondence into `world.empireMessages`, which extractFactionShard
        // puts in that empire's shard and cleanWorldForSave keeps out of the
        // shared snapshot. Read every cycle (one small indexed query), so a
        // message reaches its reader within a poll or two of being sent.
        try {
            world.empireMessages = groupMessagesByFaction(await loadRecentMessages());
        } catch (e: any) {
            // Unreadable this cycle: keep what the shards already say.
            console.warn('[Tick Worker] message load failed:', e.message);
        }

        if (strategicFired) {
            console.log(`[Tick Worker] STRATEGIC TICK TRIGGERED (#${currentTickWindow})`);
            // CRITICAL: pass `world` — without it the tick processor mutates the
            // worker's local singleton, and every strategic-tick result (economy,
            // research, population...) was thrown away instead of saved/synced.
            await runStrategicTick(new Date(world.nowSeconds * 1000), currentTickWindow, world);
            // AI deciders in the strategic tick queue orders; run them before the
            // round-trip below so the outbox is empty when the world is normalized.
            try { drainAIOrders(world, executeOrder, orderBudget); } catch (e: any) { console.warn('[Tick Worker] AI order drain failed:', e.message); }
            // A coup crisis that resolved this tick changes who logs in as what
            // (lib/breakaway/coup-claims.ts): written now, before the save.
            try {
                for (const done of await applyCrisisOutcomes(world)) console.log(`[Crisis] ${done.crisisId} ${done.outcome}: ${done.notes.join('; ')}`);
                const exposed = await persistSeatExposures(world);
                if (exposed) console.log(`[Seats] ${exposed} persona(s) exposed, persisted`);
            } catch (e: any) { console.warn('[Tick Worker] crisis claims failed:', e?.message ?? e); }

            // Round-trip normalize (~every 24 real minutes): the old code
            // re-serialized and re-parsed the whole world every tick, which
            // coerced Dates to ISO strings and dropped undefined fields. Sim
            // code may rely on that shape, so keep the normalization at
            // strategic-tick cadence now that the per-tick round-trip is gone.
            world = deserializeWorld(serializeWorld(world));
            cachedWorld = world;
        }

        // 5.5. Faction Initialization Check (Ensures homeworlds exist for all players)
        // We run this every tick to catch new claimants or fresh game starts
        world.economy.factions.forEach((f, id) => {
            initializeFactionHomeWorld(world, id);
        });

        // 5.6. Home-system flavor bodies — every faction capital gets its two
        // authored orbital bodies, UNOWNED. They used to be seeded as owned
        // extras, which silently negated the one-owned-capital start the
        // explore/expand design depends on: planets are earned by colonization
        // (PLANET_CLAIM via lib/exploration/colonize-service.ts) or invasion,
        // never granted here. Moons stay dead matter; everything else is a
        // colonizable prize sitting in the faction's own front yard.
        // Keyed by FACTION, not by system id — a placeholder capital gets nothing.
        const SECONDARY_PLANET_SPECS: Record<string, Array<{ name: string; planetType: string; tags: string[] }>> = {
            'faction-aurelian': [
                { name: 'Aurel Minor',  planetType: 'industrial',   tags: ['mining_world'] },
                { name: 'Aurel Prime II', planetType: 'agricultural', tags: ['fertile_soil'] },
            ],
            'faction-vektori': [
                { name: 'Vek Station',  planetType: 'fortress',     tags: ['fortified'] },
                { name: 'Vek Fringe',   planetType: 'moon',         tags: ['barren'] },
            ],
            'faction-null-syndicate': [
                { name: 'Node-7',       planetType: 'research',     tags: ['research_hub'] },
                { name: 'Null Drift',   planetType: 'standard',     tags: ['arid'] },
            ],
            'faction-covenant': [
                { name: 'Sanctum II',   planetType: 'standard',     tags: ['holy_world'] },
                { name: 'The Void Eye', planetType: 'moon',         tags: ['anomaly'] },
            ],
            'nexulan_convergence': [
                { name: 'Compute Node Theta', planetType: 'research', tags: ['research_hub'] },
                { name: 'Refinery Moon',   planetType: 'moon',       tags: ['barren'] },
            ],
            'banking_clan': [
                { name: 'The Depository',  planetType: 'industrial', tags: ['trade_hub'] },
                { name: 'Free Port',       planetType: 'standard',   tags: ['trade_hub'] },
            ],
            'faction-rhimetals': [
                { name: 'Updraft Spire',   planetType: 'research',   tags: ['research_hub'] },
                { name: 'Storm Shelf',     planetType: 'moon',       tags: ['barren'] },
            ],
            'faction-gabagoonians': [
                { name: 'Capacola Terrace', planetType: 'agricultural', tags: ['fertile_soil'] },
                { name: 'Canteen Moon',    planetType: 'moon',       tags: ['barren'] },
            ],
            'faction-infernoids': [
                { name: 'The Cinder Yards', planetType: 'industrial', tags: ['mining_world'] },
                { name: 'Ashfall',         planetType: 'moon',       tags: ['barren'] },
            ],
            'faction-movanites': [
                { name: 'Deep Canyon Works', planetType: 'industrial', tags: ['mining_world'] },
                { name: 'The Overflow',    planetType: 'standard',   tags: ['arid'] },
            ],
            'faction-leopantheri': [
                { name: 'Starlit Mesa',    planetType: 'research',   tags: ['research_hub'] },
                { name: 'The Duelling Ground', planetType: 'standard', tags: ['holy_world'] },
            ],
            'faction-buthari': [
                { name: 'Terrace Farms',   planetType: 'agricultural', tags: ['fertile_soil'] },
                { name: 'The High Altar',  planetType: 'fortress',   tags: ['fortified'] },
            ],
            'faction-sarrak': [
                { name: 'The Mud Arenas',  planetType: 'fortress',   tags: ['fortified'] },
                { name: 'Rootworks',       planetType: 'agricultural', tags: ['fertile_soil'] },
            ],
            'faction-kaerruun': [
                { name: 'The Hunting Range', planetType: 'fortress', tags: ['fortified'] },
                { name: 'Trophy Moon',     planetType: 'moon',       tags: ['barren'] },
            ],
        };

        for (const [specFactionId, specs] of Object.entries(SECONDARY_PLANET_SPECS)) {
            const systemId = (world.economy.factions.get(specFactionId) as any)?.capitalSystemId;
            // A faction whose capital does not resolve gets nothing — seeding it
            // is what produced the orphan-planet pile in the first place.
            if (!systemId || !world.movement.systems.has(systemId)) continue;
            for (let i = 0; i < specs.length; i++) {
                const planetId = `planet-${systemId}-orbit-${i + 2}`;
                if (!world.construction.planets.has(planetId)) {
                    const spec = specs[i];
                    const deadMatter = spec.planetType === 'moon';
                    world.construction.planets.set(planetId, {
                        id: planetId,
                        name: spec.name,
                        ownerId: '',
                        systemId,
                        planetType: spec.planetType as any,
                        infrastructureLevel: 0,
                        stability: 100,
                        happiness: 50,
                        specialization: null,
                        maxTiles: 6,
                        tiles: [
                            { tileId: `${planetId}-t1`, districtType: 'any', buildingId: null, constructionState: 'empty', constructionCompleteAt: null },
                            { tileId: `${planetId}-t2`, districtType: 'any', buildingId: null, constructionState: 'empty', constructionCompleteAt: null },
                        ],
                        buildQueue: [],
                        activeModifiers: [],
                        tags: [...spec.tags, deadMatter ? 'dead_matter' : 'colonizable'],
                        population: 0,
                        popCapacity: deadMatter ? 0 : 50,
                        popGrowth: 0,
                        unrest: 0,
                        isOccupied: false,
                        demographics: [],
                    });
                    console.log(`[Tick Worker] Seeded unowned flavor body "${spec.name}" in system ${systemId}.`);
                }
            }
        }


        // 5.6b One shipyard ladder: ground yards still standing move into orbit.
        for (const p of world.construction.planets.values()) {
            if (foldSurfaceYards(p as any)) console.log(`[Tick Worker] Moved ${(p as any).name}'s ground shipyard into orbit`);
        }

        // 5.7 Starter Infrastructure — every capital gets a working shipyard and
        // barracks so the core loop (commission ships, recruit troops, repair)
        // functions out of the box. Idempotent: skips planets that have them.
        for (const [fId, f] of world.economy.factions) {
            const capSys = (f as any).capitalSystemId;
            if (!capSys) continue;
            const capPlanet = Array.from(world.construction.planets.values())
                .find((p: any) => p.systemId === capSys && p.ownerId === fId);
            if (!capPlanet) continue;
            // The shipyard lives in orbit: a capital with no light yard gets a
            // Fleet Drydock (patrol craft, corvettes); the Spaceyard is built later.
            if (planetYardSource(capPlanet as any, world.nowSeconds).light < 1 && seedStarterDrydock(capPlanet as any)) {
                console.log(`[Tick Worker] Seeded starter Fleet Drydock in orbit of ${capPlanet.name} (${fId})`);
            }
            for (const bId of ['barracks']) {
                if (!Array.isArray((capPlanet as any).tiles)) (capPlanet as any).tiles = [];
                const has = (capPlanet as any).tiles.some((t: any) => t.buildingId === bId);
                if (!has) {
                    (capPlanet as any).tiles.push({
                        tileId: `${capPlanet.id}-starter-${bId}`,
                        districtType: 'any',
                        buildingId: bId,
                        constructionState: 'active',
                        constructionCompleteAt: null,
                    });
                    console.log(`[Tick Worker] Seeded starter ${bId} on ${capPlanet.name} (${fId})`);
                }
            }
        }

        // 5.8 Continuous dock repair — fleets holding (not moving) in a system
        // they own patch up every cycle, and an orbital Spaceyard's
        // fleet_repair_rate stacks on top (lib/combat/fleet-repair.ts). The old
        // repair only ran on the 6-hour strategic tick (~24 real minutes), far
        // too slow to matter.
        for (const fleet of world.movement.fleets.values()) {
            if (fleet.factionId === 'faction-pirates') continue;
            if ((fleet.strength ?? 1) >= 1.0) continue;
            const rate = dockRepairPerCycle(world, fleet);
            if (rate <= 0) continue;
            fleet.strength = Math.min(1.0, (fleet.strength ?? 0) + rate);
            if (fleet.strength >= 1.0) {
                const sys = world.movement.systems.get(fleet.currentSystemId!);
                console.log(`[REPAIR] ${fleet.name || fleet.id} fully repaired at ${sys?.name ?? fleet.currentSystemId}`);
            }
        }

        // 5.9 Genthouli raiders — a hostile NPC battle group guarding Genthouli.
        // Spawned exactly once (flag survives in the snapshot), so destroying it
        // is permanent — no respawn loop. The raider faction is at war with every
        // empire, so any fleet arriving in-system auto-engages via
        // processSectorCombats the same cycle.
        seedGenthouliRaiders(world);

        // 4. Seeding & Administrative recalculations ────────────────────────
        processSieges(world);
        // The development ladder: place worlds on it, finish works that are due.
        finishDevelopmentWorks(world);
        recalculateSystemControl(world);

        // First-week goals (Item 4 of the casual-play spec): read each human
        // player's deed ledger and move them to their next goal. Every cycle,
        // so completing one in the UI shows the next on the following sync.
        // Before the notification drain below, so the "done" note goes out now.
        try {
            tickCampaignRaids(world);
            for (const advance of tickFirstWeekGoals(world)) {
                const next = advance.next;
                // What this goal opened on the dock (Item 5), said once, here.
                const unlocked = unlocksForGoal(advance.completed.id).map(u => u.label);
                const unlockLine = unlocked.length ? `Unlocked: ${unlocked.join(' and ')}. ` : '';
                // The first week ends here; the three next steps follow.
                const weekLine = next?.phase === 'next' && advance.completed.phase !== 'next'
                    ? 'The campaign is done. ' : '';
                // A first mandate: political capital starts at nothing, and the
                // policy step would otherwise wait on a strategic tick or two.
                if (weekLine) {
                    try { grantPoliticalCapital(world, advance.factionId, CAMPAIGN_MANDATE_CAPITAL, 'the campaign is done'); } catch { /* no government */ }
                }
                fireNotification({
                    id: `goal-${advance.factionId}-${advance.completed.id}`,
                    factionId: advance.factionId,
                    category: 'system',
                    priority: 'normal',
                    title: `Goal complete: ${advance.completed.title}`,
                    body: unlockLine + weekLine + (next ? `Next: ${next.title}. ${next.hint}` : 'Every goal is done. The galaxy is yours to shape.'),
                    createdAt: new Date(world.nowSeconds * 1000).toISOString(),
                    read: false,
                });
                console.log(`[Goals] ${advance.factionId} completed ${advance.completed.id}${next ? ` → ${next.id}` : ' (all done)'}`);
            }
        } catch (e: any) {
            console.error('[Tick Worker] first-week goals failed:', e.message);
        }

        // Deliver notifications. fireNotification pushes to an in-memory queue
        // in THIS process, but /api/notifications drains the Next.js server's
        // own (empty) queue — season endings and eliminations were being
        // announced into the void. Drain the worker queue onto each faction's
        // record instead: the record rides the faction shard, which is the
        // per-faction private sync channel, and the client feeds it into the
        // notification store (which dedupes by id). 'all' broadcasts are
        // copied to every faction — the old queue deleted them on first drain,
        // so at most one of the 14 players would ever have seen a season close.
        try {
            // Names first, so the drain below can rewrite `faction-*` ids in
            // notification text into empire names (and the player holding one).
            const heldBy: Record<string, string> = (world as any).factionPlayerNames ?? {};
            const labels: Record<string, { name: string; player?: string }> = {};
            const names: Record<string, string> = {};
            for (const [id, rec] of world.economy.factions) {
                const name = (rec as any)?.name;
                if (name) {
                    labels[id] = { name, player: heldBy[id] };
                    names[id] = name;
                }
            }
            registerFactionLabels(labels);
            // Empire names are public (the lobby prints them) and the shared
            // snapshot drops economy.factions on save, so anything server-side
            // that has only the snapshot — the daily brief — has no other way to
            // turn an id into a name. Ride along here.
            (world as any).factionNames = names;

            const pendingNotes = drainNotifications();
            for (const note of pendingNotes) {
                const targets = note.factionId === 'all'
                    ? [...world.economy.factions.keys()]
                    : [note.factionId];
                for (const target of targets) {
                    const rec = world.economy.factions.get(target) as any;
                    if (!rec) continue;
                    const buf: any[] = (rec.pendingNotifications ??= []);
                    buf.push(note.factionId === 'all' ? { ...note, factionId: target } : note);
                    if (buf.length > 100) buf.splice(0, buf.length - 100);
                }
            }
            // Not awaited: a slow push service must not stall the tick.
            void sendPushAlerts(pendingNotes, [...world.economy.factions.keys()])
                .catch((e: any) => console.error('[Tick Worker] push alerts failed:', e.message));
        } catch (e: any) {
            console.error('[Tick Worker] notification delivery failed:', e.message);
        }
        
        // Finalize state — persist only what changed. Orders and strategic
        // ticks save immediately (an executed order's doc is already deleted,
        // so its effects must not sit unsaved in memory); everything else
        // batches to the 30s cadence.
        const forceSave = pendingOrders.length > 0 || strategicFired
            || (tickCounter % SNAPSHOT_SAVE_EVERY_TICKS === 0);
        const snapshotSaved = await saveWorldState(world, forceSave);

        // Save Faction Shards — dirty-checked, written only when changed.
        // These run EVERY tick, unlike the snapshot: cleanWorldForSave strips
        // fleets from the snapshot, so shards are not merely the durability
        // store, they are the client's only live channel for fleet position,
        // strength, economy and espionage state (/api/game/sync returns shard
        // rows by `updatedAt`, and useGameSync rebuilds fleets from them).
        // Moving them to the snapshot's 30s cadence freezes fleet markers on
        // the galaxy map between writes — do not gate this on forceSave.
        // knownShardFactionIds keeps factions with an existing shard in the set
        // even after their last fleet dies, so the emptied shard gets written
        // once instead of the stale one resurrecting dead fleets on reload.
        const factionsToSave = new Set([
            ...world.economy.factions.keys(),
            ...world.tech.keys(),
            ...Array.from(world.movement.fleets.values()).map(f => f.factionId),
            ...knownShardFactionIds,
        ]);

        let shardsWritten = 0;
        for (const fId of factionsToSave) {
            if (!fId || fId === 'faction-neutral') continue;
            const shardStr = extractFactionShard(world, fId);
            if (lastShardSaved.get(fId) === shardStr) continue;
            try {
                await prisma.gameFactionShard.upsert({
                    where: { id: fId },
                    update: { factionId: fId, data: shardStr },
                    create: { id: fId, factionId: fId, data: shardStr },
                });
            } catch (e: any) {
                console.error(`[Tick Worker] Shard save failed for ${fId}:`, e.message);
                continue; // not recorded as saved — retried next tick
            }
            lastShardSaved.set(fId, shardStr);
            knownShardFactionIds.add(fId);
            shardsWritten++;
        }

        // Chronicle flush — AFTER the snapshot and shards are committed, so the
        // galaxy's history can never claim something the saved world does not
        // show. A failed flush keeps its rows buffered and retries next cycle;
        // the chronicle is allowed to lag, never to lie. See
        // docs/narrative-system/README.md, Invariant 2.
        // The written ministers read the cycle's events before they are flushed
        // (lib/government/arcs.ts): one look at each event, never two. What they
        // do lands in the next snapshot.
        try {
            for (const r of runCharacterArcs(world, [...peekBuffer()])) console.log(`[Cast] ${r.name} (${r.factionId}): ${r.from} → ${r.to}${r.did.length ? ` (${r.did.join(', ')})` : ''}`);
        } catch (e: any) { console.error('[Tick Worker] character arcs failed:', e?.message ?? e); }
        const eventsWritten = await flushChronicle();
        // How players are getting on: orders the worker refused this cycle.
        await flushWorkerTelemetry();

        // Idle ticks stay silent; log only when something actually happened.
        if (eventsWritten > 0) {
            console.log(`[Chronicle] Recorded ${eventsWritten} event(s).`);
        }
        if (snapshotSaved || shardsWritten > 0 || pendingOrders.length > 0 || strategicFired) {
            console.log(`[Tick Worker] Cycle ${tickCounter}: orders=${pendingOrders.length}, snapshot=${snapshotSaved ? 'saved' : 'clean'}, shards=${shardsWritten}/${factionsToSave.size}.`);
        }

    } catch (err: any) {
        console.error('[Tick Worker] Fatal loop error:', err.message);
        // The in-memory world may be half-mutated or out of sync with the DB —
        // discard it and reload from the last saved snapshot next tick, and
        // forget dirty-tracking so everything is re-synced once after reload.
        cachedWorld = null;
        lastSnapshotKey = '';
        lastShardSaved.clear();
    } finally {
        cycleInProgress = false;
    }
}

/**
 * Persists the world snapshot, skipping the write when nothing but the clock
 * has moved since the last save. Returns true if a write happened.
 * `force` gates real changes to the 30s cadence (or order/strategic ticks);
 * without it, changed state stays in memory until the next cadence tick.
 */
export async function saveWorldState(world: any, force: boolean): Promise<boolean> {
    // Off-cadence ticks return before serializing: the clone + stringify of the
    // full world costs more than everything else in an idle tick combined.
    if (!force) return false;
    // Authoritative pirate state goes to its own row. cleanWorldForSave reduces
    // world.piracy to a public projection for the shared snapshot every client
    // polls, so this is the only place the real thing survives a restart.
    try {
        const piracySnapshot = serializePiracyState(world);
        await prisma.multiplayerSession.upsert({
            where: { id: PIRACY_DOC_ID },
            create: { id: PIRACY_DOC_ID, snapshot: piracySnapshot, lastTickAt: new Date().toISOString() },
            update: { snapshot: piracySnapshot, lastTickAt: new Date().toISOString() },
        });
    } catch (err) {
        console.error('[Tick Worker] Failed to persist pirate state:', err);
    }

    const cleanWorld = cleanWorldForSave(world);
    const newSnapshot = serializeWorld(cleanWorld);
    // The clock advances every tick, so it must not count as a "real" change.
    const comparisonKey = newSnapshot.replace(/"nowSeconds":\d+(\.\d+)?/g, '"nowSeconds":0');
    if (comparisonKey === lastSnapshotKey) return false;
    await prisma.multiplayerSession.update({
        where: { id: SESSION_DOC_ID },
        data: {
            snapshot: newSnapshot,
            lastTickAt: new Date().toISOString()
        }
    });
    lastSnapshotKey = comparisonKey;
    return true;
}

// ─── Genthouli raiders (hostile NPC battle group) ────────────────────────────

const GENTHOULI_SYSTEM_ID = 'alpha-fe1c7b05cd1af6875424';
const RAIDER_FACTION_ID = 'faction-crimson-raiders';
const RAIDER_FLEET_ID = 'fleet-genthouli-raiders';

/**
 * Spawn the Crimson Raider Vanguard in Genthouli (once) and keep it on guard
 * duty. Persistence rides the existing faction-shard sync: the shard-save loop
 * includes every factionId that owns a fleet, so the raiders get their own
 * `game_factions` shard without needing an economy record (same as pirates).
 */
function seedGenthouliRaiders(world: any) {
    if (!world.movement.systems.has(GENTHOULI_SYSTEM_ID)) return;

    if (!world.genthouliRaidersSpawned) {
        world.movement.fleets.set(RAIDER_FLEET_ID, {
            id: RAIDER_FLEET_ID,
            factionId: RAIDER_FACTION_ID,
            name: 'Crimson Raider Vanguard',
            currentSystemId: GENTHOULI_SYSTEM_ID,
            destinationSystemId: null,
            originSystemId: null,
            activeLayer: null,
            transitProgress: 0,
            etaSeconds: 0,
            plannedPath: [],
            orders: [],
            doctrine: {
                type: 'Defensive',
                deviationFromPosture: 0,
                preferredLayers: ['hyperlane'],
                retreatThreshold: 0.15,
                logisticsStrain: 0,
                moraleDrift: 0,
                supplyLevel: 1.0,
            },
            postureId: 'Defensive',
            strength: 1.0,
            basePower: 120,
            composition: { interceptor: 6, destroyer: 4, cruiser: 2 },
            hyperdriveProfile: {
                hyperlane: { speedMultiplier: 1.0, detectabilityMultiplier: 1.0, supplyStrainMultiplier: 1.0 },
                trade: { speedMultiplier: 1.0, detectabilityMultiplier: 1.2, supplyStrainMultiplier: 1.0 },
                corridor: { speedMultiplier: 1.0, detectabilityMultiplier: 1.0, supplyStrainMultiplier: 1.0 },
                gate: { speedMultiplier: 1.0, detectabilityMultiplier: 1.0, supplyStrainMultiplier: 1.0 },
                deepSpace: { speedMultiplier: 0.6, detectabilityMultiplier: 0.4, supplyStrainMultiplier: 1.0 },
            },
            isDetectable: true,
            transportedArmyIds: [],
            leaderId: undefined,
        });

        // Standing state of war with every empire — escalationLevel 7 is the
        // threshold combat-manager's areAtWar() checks, so co-presence in
        // Genthouli is enough to start the battle (no attack order needed).
        for (const empireId of world.economy.factions.keys()) {
            if (empireId === RAIDER_FACTION_ID) continue;
            const idAB = `rivalry-${RAIDER_FACTION_ID}-${empireId}`;
            const idBA = `rivalry-${empireId}-${RAIDER_FACTION_ID}`;
            const warState = {
                id: idAB,
                empireAId: RAIDER_FACTION_ID,
                empireBId: empireId,
                rivalryScore: 100,
                escalationLevel: 7,
                activeSanctionIds: [],
                proxyConflictsInvolved: [],
                detenteActive: false,
            };
            if (!world.rivalries.has(idAB)) world.rivalries.set(idAB, warState);
            if (!world.rivalries.has(idBA)) {
                world.rivalries.set(idBA, { ...warState, id: idBA, empireAId: empireId, empireBId: RAIDER_FACTION_ID });
            }
        }

        world.genthouliRaidersSpawned = true;
        console.log('[Tick Worker] Spawned Crimson Raider Vanguard guarding Genthouli.');
    }

    // Guard-post AI: if the vanguard ever ends up parked outside Genthouli
    // (stranded-fleet recovery, retreat mechanics), order it back home.
    const raiders = world.movement.fleets.get(RAIDER_FLEET_ID);
    if (raiders && raiders.currentSystemId && !raiders.destinationSystemId
        && raiders.currentSystemId !== GENTHOULI_SYSTEM_ID) {
        const updated = issueMoveOrder(raiders, GENTHOULI_SYSTEM_ID, 'hyperlane', world.movement);
        world.movement.fleets.set(RAIDER_FLEET_ID, updated);
        console.log('[Tick Worker] Crimson Raider Vanguard returning to guard Genthouli.');
    }
}

/**
 * Recalculates star system ownership based on the ownership of its constituent planets.
 */
/**
 * File a planet falling to a ground siege. Distinct from the system-level
 * capture recorded in recalculateSystemControl: a system with several worlds
 * changes hands once, but each world it loses is its own battle and its own
 * story. Both share the system as their location so the narrator can group them.
 */
function recordSiegeCapture(
    world: any,
    planet: any,
    siege: any,
    surfaceHeld: number,
    manner: 'capital_district' | 'occupation' | 'capitulation',
): void {
    chronicle.record(world, {
        type: 'battle_resolved',
        actorIds: [siege.attackerEmpireId],
        targetIds: [siege.defenderEmpireId].filter(Boolean),
        location: planet.systemId ?? planet.id,
        facts: {
            planetName: planet.name,
            manner,
            surfaceHeld: Math.round(surfaceHeld),
            siegeCycles: siege.cycleCount ?? 0,
            devastation: Math.round(siege.attackerState?.devastationCaused ?? 0),
            isCapital: planet.isCapital === true || planet.isHomeworld === true,
            decisive: true,
        },
        coalesceKey: `siege:${planet.id}`,
    });
}

function recalculateSystemControl(world: any) {
    const systemToPlanets = new Map<string, any[]>();

    // Group all planets by their system
    for (const planet of world.construction.planets.values()) {
        const list = systemToPlanets.get(planet.systemId) || [];
        list.push(planet);
        systemToPlanets.set(planet.systemId, list);
    }

    // Process each system
    for (const [sysId, system] of world.movement.systems) {
        const planets = systemToPlanets.get(sysId) || [];
        // Remembered before the reassignments below so a change of hands can be
        // written to the chronicle — this function is the only place system
        // ownership is decided, so it is the only place that can see the flip.
        const previousOwner: string | undefined = system.ownerFactionId;
        if (planets.length === 0) {
            system.ownerFactionId = undefined;
            system.isContested = false;
            continue;
        }

        const owners = new Set<string>();
        for (const p of planets) {
            if (p.ownerId && p.ownerId !== 'faction-neutral') {
                owners.add(p.ownerId);
            }
        }

        if (owners.size === 0) {
            system.ownerFactionId = undefined;
            system.isContested = false;
        } else if (owners.size === 1) {
            system.ownerFactionId = Array.from(owners)[0];
            system.isContested = false;
        } else {
            system.ownerFactionId = undefined;
            system.isContested = true;
        }

        if (system.ownerFactionId && system.ownerFactionId !== previousOwner) {
            const isCapital = planets.some((p: any) => p.isCapital === true || p.isHomeworld === true);
            chronicle.record(world, {
                // A system going from unowned to owned is settlement; from one
                // empire to another it is conquest, and the galaxy cares far more.
                type: previousOwner ? (isCapital ? 'capital_captured' : 'system_captured') : 'colony_founded',
                actorIds: [system.ownerFactionId],
                targetIds: previousOwner ? [previousOwner] : [],
                location: sysId,
                facts: {
                    systemName: system.name ?? sysId,
                    planetCount: planets.length,
                    isCapital,
                },
            });
        }
    }
}


/**
 * Check & deduct an action's cost from the faction's LIVE economy reserves —
 * the same numbers the player's resource bar shows. Resources the economy
 * doesn't track yet (influence, manpower, intel...) are free for now.
 * Returns the reason (and skips the order) when an enforced resource is short; null when paid.
 */
function chargeOrderCost(world: any, factionId: string, actionId: string): string | null {
    const def = (ACTION_DEFINITIONS as any)[actionId];
    const cost = def?.cost;
    if (!cost || Object.keys(cost).length === 0) return null;

    const econFaction = world.economy?.factions?.get?.(factionId);
    const reserves = econFaction?.reserves;
    if (!reserves) return null; // no economy record — don't block gameplay

    const charges: Array<[string, number]> = [];
    for (const [res, amt] of Object.entries(cost)) {
        const key = res.toUpperCase(); // Resource enum keys: CREDITS, METALS, ...
        if (reserves[key] === undefined) continue; // untracked resource → free
        if ((reserves[key] ?? 0) < (amt as number)) {
            console.warn(`[Order] ${factionId} cannot afford ${actionId}: needs ${amt} ${res}, has ${Math.floor(reserves[key] ?? 0)}`);
            // Name the shortfall: since ammo became a real reserve (2026-10-12),
            // 'not enough ammo' is the usual reason an attack is refused.
            return `Not enough ${res.toLowerCase()}: needs ${amt}, the treasury holds ${Math.floor(reserves[key] ?? 0)}.`;
        }
        charges.push([key, amt as number]);
    }
    charges.forEach(([key, amt]) => { reserves[key] = (reserves[key] ?? 0) - amt; });
    return null;
}

/**
 * Charge per-unit recruitment costs (config-priced, count-scaled). Returns
 * false — after recording the failure for the player — when the faction can't
 * pay. Untracked reserve keys are free, mirroring chargeOrderCost.
 */
function chargeUnitCost(world: any, factionId: string, unitType: string, count: number, actionId: string): boolean {
    return chargePerUnitCost(world, factionId, RecruitmentService.unitCost(unitType), count, actionId, unitType);
}

/**
 * Charge an explicit per-unit price map (CREDITS/METALS/...), count-scaled.
 * This is what design-priced ship recruits go through: the price comes from
 * lib/combat/ship-registry.ts#summarizeDesign, not the unit config.
 */
function chargePerUnitCost(
    world: any,
    factionId: string,
    perUnit: Record<string, number>,
    count: number,
    actionId: string,
    label: string,
): boolean {
    const shortfall = perUnitShortfall(world, factionId, perUnit, count, label);
    if (shortfall) {
        recordOrderFailure(world, factionId, actionId, shortfall);
        return false;
    }
    const reserves = world.economy.factions.get(factionId)?.reserves as Record<string, number> | undefined;
    if (!reserves) return true;
    const n = Math.max(1, Math.floor(Number(count) || 0));
    for (const [key, amt] of Object.entries(perUnit)) {
        if (reserves[key] === undefined) continue;
        reserves[key] = (reserves[key] ?? 0) - amt * n;
    }
    return true;
}

/**
 * Non-mutating half of chargePerUnitCost: the failure reason if the faction
 * cannot pay `count` units at `perUnit`, else null. Lets a handler refuse
 * BEFORE it creates anything (MIL_BUILD_FLEET checks the chained hull here
 * so an unaffordable ship never leaves a paid empty task force behind).
 */
function perUnitShortfall(
    world: any,
    factionId: string,
    perUnit: Record<string, number>,
    count: number,
    label: string,
): string | null {
    const reserves = world.economy.factions.get(factionId)?.reserves as Record<string, number> | undefined;
    if (!reserves || Object.keys(perUnit).length === 0) return null;
    const n = Math.max(1, Math.floor(Number(count) || 0));
    for (const [key, amt] of Object.entries(perUnit)) {
        if (reserves[key] === undefined) continue;
        if ((reserves[key] ?? 0) < amt * n) {
            return `Cannot afford ${n}x ${label}: needs ${amt * n} ${key.toLowerCase()}, has ${Math.floor(reserves[key] ?? 0)}.`;
        }
    }
    return null;
}

/**
 * Queue a formation recruit priced by a resolved RecruitSpec. Shared by the
 * one-click MIL_BUILD_FLEET chain and MIL_RECRUIT_FORMATION_UNIT so the two
 * cannot drift on how a ship is charged, timed, or tagged.
 */
function queueFormationRecruit(
    world: any,
    factionId: string,
    formationId: string,
    isFleet: boolean,
    spec: RecruitSpec,
    count: number,
): void {
    const job = RecruitmentService.createJob(
        `formation-${formationId}`, // formationId as planetId spoof
        factionId,
        spec.unitType as GroundUnitType,
        count,
        world.nowSeconds,
        {
            buildTimePerUnit: spec.buildTime,
            designId: spec.designId,
            designName: spec.designName,
            classKey: spec.classKey,
            unitPower: spec.unitPower,
            unitProfile: spec.unitProfile,
            unitSpeedMult: spec.unitSpeedMult,
        },
    );
    job.targetFormationId = formationId;
    job.isFleet = isFleet;
    // A player's first warship is rushed: the campaign has a raid waiting on it.
    if (isFleet && !isCivilianShip(spec.classKey ?? '') && ((world as any).claimedFactionIds ?? []).includes(factionId)
        && !completedGoals(world, factionId).includes('commission_ships')) {
        job.completesAt = Math.min(job.completesAt, world.nowSeconds + FIRST_WARSHIP_SECONDS);
    }
    // Built at a camp world's yard: the labour gangs (lib/camps).
    {
        const formation: any = isFleet ? world.movement.fleets.get(formationId) : world.movement.armies?.get(formationId);
        const sys = formation?.currentSystemId;
        const camp = sys ? [...world.construction.planets.values()].find((p: any) => p.systemId === sys && p.ownerId === factionId && p.camp && !p.camp.revolt) : null;
        if (camp) job.completesAt = job.startedAt + (job.completesAt - job.startedAt) / CAMP_BUILD_SPEED;
    }
    if (!world.combat) world.combat = {};
    if (!world.combat.recruitmentJobs) world.combat.recruitmentJobs = [];
    world.combat.recruitmentJobs.push(job);
}

/**
 * Reverse exactly what chargeOrderCost deducted for this action. A refused
 * order must never be billed — every handler that rejects after the central
 * charge must call this before returning. Mirrors chargeOrderCost's rules
 * (untracked resource keys were never charged, so they are never refunded —
 * refunding unconditionally would MINT resources for sparse-reserve factions
 * like pirate-successor states).
 */
function refundOrderCost(world: any, factionId: string, actionId: string): void {
    const def = (ACTION_DEFINITIONS as any)[actionId];
    const cost = def?.cost ?? {};
    const reserves = world.economy?.factions?.get?.(factionId)?.reserves ?? {};
    for (const [res, amt] of Object.entries(cost)) {
        const key = res.toUpperCase();
        if (reserves[key] === undefined) continue; // was never charged
        reserves[key] = (reserves[key] ?? 0) + (amt as number);
    }
    refundPoliticalCapital(world, factionId, actionId);
}

/**
 * The political capital the authority gate took for the order being executed,
 * so a failed order can give it back exactly once (refundOrderCost or
 * recordOrderFailure, whichever runs first). Reset by executeOrder.
 */
let pendingPoliticalCharge: { factionId: string; actionId: string; amount: number } | null = null;

function refundPoliticalCapital(world: any, factionId: string, actionId: string): void {
    const charge = pendingPoliticalCharge;
    if (!charge || charge.factionId !== factionId || charge.actionId !== actionId) return;
    pendingPoliticalCharge = null;
    const gov = getGovernment(world, factionId);
    if (gov) gov.politicalCapital = Math.min(gov.politicalCapitalCap ?? Infinity, (gov.politicalCapital ?? 0) + charge.amount);
}

/**
 * Persist a human-readable failure reason onto the faction's economy record.
 * It rides the existing faction-shard sync back to the client (see
 * extractFactionShard → game_factions → useGameSync), which surfaces it in the
 * notification feed. The client dedupes by `id`, so re-writing the same failure
 * on later ticks is harmless. Without this, a rejected order was a bare `return`
 * and the queue loop deleted it as if it had succeeded — the player saw nothing.
 */
/** Display name for a system in failure reasons; falls back to the id. */
function systemNameFor(world: any, systemId: string | null | undefined): string | null {
    if (!systemId) return null;
    return world.movement?.systems?.get?.(systemId)?.name ?? systemId;
}

function recordOrderFailure(world: any, factionId: string, actionId: string, reason: string): void {
    // A refused order costs no political capital.
    refundPoliticalCapital(world, factionId, actionId);
    const econFaction = world.economy?.factions?.get?.(factionId);
    if (!econFaction) return;
    econFaction.lastOrderError = {
        id: `ofail-${world.nowSeconds}-${actionId}-${Math.random().toString(36).slice(2, 7)}`,
        actionId,
        reason,
        at: new Date(world.nowSeconds * 1000).toISOString(),
    };
    console.warn(`[Order] ${factionId} order ${actionId} failed: ${reason}`);
    bufferWorkerEvent(world, 'order_failed', factionId, { actionId, reason });
}


/**
 * Maps database orders to in-memory world state mutations.
 * includes server-side validation to ensure players only control their own assets.
 */
/**
 * Best-effort "who is this order aimed at", for gates that must be per-target.
 *
 * Most payloads name a planet or a fleet rather than a faction, so this returns
 * undefined more often than not — callers must treat that as "unknown", not as
 * "nobody". Cheap lookups only; no pathfinding, no scans.
 */
function resolveOrderTargetFaction(world: any, actionId: string, payload: any): string | undefined {
    if (!payload) return undefined;
    if (payload.targetFactionId) return payload.targetFactionId;
    if (payload.enemyFactionId) return payload.enemyFactionId;

    const planetId = payload.planetId ?? payload.targetPlanetId;
    if (planetId) {
        const owner = world.construction?.planets?.get(planetId)?.ownerId;
        if (owner) return owner;
    }
    const fleetId = payload.targetFleetId ?? payload.enemyFleetId;
    if (fleetId) {
        const owner = world.movement?.fleets?.get(fleetId)?.factionId;
        if (owner) return owner;
    }
    return undefined;
}

export function executeOrder(world: any, actionId: string, payload: any, factionId: string) {
    console.log(`[Order] Validating ${actionId} for ${factionId}`);

    // A ground order shows its sender is at the board (lib/combat/siege/ready.ts).
    if (GROUND_HANDS_ON.has(actionId)) {
        const handsOnSiege = world.construction.planets.get(payload?.planetId)?.siege;
        const handsOnSide = handsOnSiege ? sideOf(handsOnSiege, factionId) : null;
        if (handsOnSide) markHandsOn(handsOnSiege, handsOnSide);
    }

    // Technology gate runs FIRST — ahead of the treasury and political-capital
    // charges below, so an order the faction cannot legally issue is never
    // billed for. Table and semantics live in lib/tech/order-gates.ts.
    const gate = checkOrderTechGate(world, factionId, actionId);
    if (!gate.allowed) {
        recordOrderFailure(world, factionId, actionId, gate.reason!);
        return;
    }

    // Faction rite gate — the Kaer'Ruun Bloodmoon forbids acts of war outright
    // for the duration. Runs alongside the tech gate, ahead of any charge, for
    // the same reason: a refused order must never be billed.
    const rite = checkCeasefireGate(world, factionId, actionId);
    if (!rite.allowed) {
        recordOrderFailure(world, factionId, actionId, rite.reason!);
        return;
    }

    // Sarrak Divine Serum: refuses non-Sarrak, and refuses a host still coming
    // down from the last dose. Ahead of the charge for the same reason.
    const serum = checkSerumGate(world, factionId, actionId);
    if (!serum.allowed) {
        recordOrderFailure(world, factionId, actionId, serum.reason!);
        return;
    }

    // The Buthari never strike first. Kinetic verbs only — their espionage,
    // sanctions and pirate proxies stay open, which is the whole point: this is
    // a redirect, not a mute button. Resolve the target where the payload makes
    // it cheap, so a grievance against one faction does not license a war on a
    // bystander.
    const orderTarget = resolveOrderTargetFaction(world, actionId, payload);
    const aggression = checkAggressionGate(world, factionId, actionId, orderTarget);
    if (!aggression.allowed) {
        recordOrderFailure(world, factionId, actionId, aggression.reason!);
        return;
    }

    // Affordability gate — deducts from the live economy on success.
    const costShortfall = chargeOrderCost(world, factionId, actionId);
    if (costShortfall) {
        recordOrderFailure(world, factionId, actionId, costShortfall);
        return;
    }

    // The Leo-pantheri pay in honour, not permission. Charged HERE — after the
    // affordability gate, so an order that never happened costs them nothing,
    // and at the one chokepoint every act of war and every underhanded order
    // passes through, rather than at three separate handlers.
    //
    // Deliberately a price and not a gate: unlike the Buthari they CAN strike
    // first. War is their last resort, not an impossibility, so a player who
    // decides the price is worth paying is playing them correctly.
    if (isWarDeclaration(actionId)) chargeUnjustifiedWar(world, factionId, orderTarget);
    chargeHonorLock(world, factionId, actionId);

    // Authority gate — acts of state cost political capital, not credits.
    // Factions without a government (AI shells, pirates) are never gated.
    pendingPoliticalCharge = null;
    const politicalCost = POLITICAL_CAPITAL_COSTS[actionId];
    if (politicalCost) {
        const hadGovernment = !!getGovernment(world, factionId);
        if (!spendPoliticalCapital(world, factionId, politicalCost, `order ${actionId}`)) {
            const held = Math.floor(getGovernment(world, factionId)?.politicalCapital ?? 0);
            recordOrderFailure(
                world,
                factionId,
                actionId,
                `Needs ${politicalCost} political capital; the government holds ${held}.`
            );
            return;
        }
        if (hadGovernment) pendingPoliticalCharge = { factionId, actionId, amount: politicalCost };
    }

    switch (actionId) {
        case 'MIL_MOVE_FLEET': {
            const fleet = world.movement.fleets.get(payload.fleetId);
            if (!fleet) return;
            if (fleet.factionId !== factionId) {
                console.error(`[Security] Unauthorized MOVE from ${factionId} on fleet ${payload.fleetId} (Owner: ${fleet.factionId})`);
                return;
            }

            // Game rule: a fleet needs at least one ship aboard — or an assigned
            // Admiral — to operate. Empty shells (commission-then-recruit flow)
            // may exist, but movement orders are rejected. This also covers
            // return-to-origin, which reuses MIL_MOVE_FLEET.
            if (!isFleetOperational(fleet)) {
                recordOrderFailure(world, factionId, actionId, 'Fleet has no ships — recruit units first.');
                return;
            }

            // Dedupe: already heading there, or already parked there — no-op.
            if (fleet.destinationSystemId === payload.destinationId) {
                console.log(`[Order] Fleet ${payload.fleetId} already en route to ${payload.destinationId} — duplicate order skipped.`);
                return;
            }
            // Orbit on arrival: the world to park over once the fleet gets there.
            // Optional in the payload; validated here so the arrival step can
            // trust it blindly.
            const orbitPlanetId: string | null = payload.orbitPlanetId ?? null;
            if (orbitPlanetId) {
                const orbitTarget = world.construction.planets.get(orbitPlanetId);
                if (!orbitTarget || orbitTarget.systemId !== payload.destinationId) {
                    recordOrderFailure(world, factionId, actionId, 'That world is not in the target system.');
                    return;
                }
            }
            if (!fleet.destinationSystemId && fleet.currentSystemId === payload.destinationId) {
                if (orbitPlanetId) {
                    // Already parked here: just take the orbit.
                    fleet.orbitingPlanetId = orbitPlanetId;
                    console.log(`[Order] Fleet ${payload.fleetId} already at ${payload.destinationId} — took orbit over ${orbitPlanetId}.`);
                    return;
                }
                console.log(`[Order] Fleet ${payload.fleetId} is already at ${payload.destinationId} — order skipped.`);
                return;
            }

            // changeFleetCourse handles both the parked case (plain move order)
            // and the mid-transit course change (finish current hop, then reroute
            // from that waypoint) — including return-to-origin, which is just a
            // move order targeting the fleet's recorded originSystemId.
            const updated = changeFleetCourse(fleet, payload.destinationId, 'hyperlane', world.movement);
            if (updated === fleet) {
                // Reference unchanged → no route could be plotted; the order had no
                // effect. Surface it instead of deleting it as a silent success.
                recordOrderFailure(world, factionId, actionId, `No route from the fleet's position to the target system.`);
                return;
            }
            updated.orbitingPlanetId = null;
            updated.arrivalOrbitPlanetId = orbitPlanetId;
            world.movement.fleets.set(payload.fleetId, updated);
            if (orbitPlanetId) {
                console.log(`[Order] Fleet ${payload.fleetId} → ${payload.destinationId}, will orbit ${orbitPlanetId} on arrival.`);
            }
            if (!fleet.currentSystemId) {
                console.log(`[Order] Fleet ${payload.fleetId} rerouted mid-transit → ${payload.destinationId}.`);
            }
            break;
        }

        case 'CAMP_ORDER': {
            // payload: { action: 'designate' | 'mode' | 'purge' | 'deport' | 'draft', planetId, mode?, fromPlanetId? } — lib/camps/labour-camp.ts
            const p = payload ?? {};
            const r = p.action === 'designate' ? designateCamp(world, factionId, p.planetId)
                : p.action === 'mode' ? setCampMode(world, factionId, p.planetId, p.mode as CampMode)
                : p.action === 'purge' ? campPurge(world, factionId, p.planetId, p.fromPlanetId)
                : p.action === 'deport' ? campDeport(world, factionId, p.planetId, p.fromPlanetId)
                : p.action === 'draft' ? campDraft(world, factionId, p.planetId)
                : { ok: false, reason: 'Unknown camp order.' };
            if (!r.ok) { recordOrderFailure(world, factionId, actionId, r.reason!); break; }
            const camp: any = world.construction.planets.get(p.planetId) ?? campFor(world, factionId);
            if (r.draft && camp) standAsArmy(world, camp, factionId, { MILITIA: r.draft }, `Penal Battalion of ${camp.name}`);
            notifyContest(world, camp ?? { id: p.planetId }, factionId, '', `${camp?.name ?? 'Camp'}`, r.message ?? 'Done.', '');
            console.log(`[Order] ${factionId} CAMP_ORDER ${p.action} on ${camp?.name ?? p.planetId}`);
            break;
        }

        case 'NATIVE_ACTION': {
            // payload: { planetId, action } — lib/natives/natives.ts
            const r = nativeAction(world, factionId, payload.planetId, payload.action as NativeAction);
            if (!r.ok) { recordOrderFailure(world, factionId, actionId, r.reason!); break; }
            const planet: any = world.construction.planets.get(payload.planetId);
            notifyContest(world, planet, factionId, '', `${planet.name}: the ${planet.natives.speciesName}`, r.message ?? 'Done.', '');
            console.log(`[Order] ${factionId} NATIVE_ACTION ${payload.action} on ${planet.name}`);
            break;
        }

        case 'MIL_AIR_DROP': {
            // payload: { fleetId, planetId, sectorIndex } — lib/combat/siege/air-drop.ts.
            // Airborne and Special Ops aboard a fleet over our own siege drop
            // onto any district; everyone else stays aboard.
            const planet: any = world.construction.planets.get(payload.planetId);
            const fleet: any = world.movement.fleets.get(payload.fleetId);
            const siege = planet?.siege;
            const war = siege?.districts;
            if (!planet || !fleet || fleet.factionId !== factionId) { recordOrderFailure(world, factionId, actionId, 'No such fleet under your command.'); break; }
            if (!siege || siege.attackerEmpireId !== factionId || !war?.formations) { recordOrderFailure(world, factionId, actionId, `You are not invading ${planet.name}: land a beachhead first.`); break; }
            if (!fleet.currentSystemId || fleet.destinationSystemId || fleet.currentSystemId !== planet.systemId) { recordOrderFailure(world, factionId, actionId, `${fleet.name ?? 'The fleet'} must be parked over ${planet.name}.`); break; }
            if (!canCrossOrbit(siege.orbit, 'attacker')) { recordOrderFailure(world, factionId, actionId, `The enemy holds the orbit over ${planet.name}: nothing drops.`); break; }
            if (war.weather && WEATHER_EFFECT[war.weather.kind as WeatherKind].groundsDrops) { recordOrderFailure(world, factionId, actionId, `${WEATHER_LABEL[war.weather.kind as WeatherKind]} over ${planet.name}: the drop is grounded.`); break; }
            const surf = generateSurface(planet.id, planet.planetType, planet.tags);
            const at = Number(payload.sectorIndex);
            if (!Number.isInteger(at) || !canDropOn(surf, at)) { recordOrderFailure(world, factionId, actionId, 'Pick a land district to drop on.'); break; }
            const drop: Record<string, number> = {};
            for (const id of fleet.transportedArmyIds ?? []) {
                const army: any = world.movement.armies?.get(id);
                if (!army || army.factionId !== factionId) continue;
                for (const [t, n] of Object.entries(airDropForce(army))) {
                    drop[t] = (drop[t] ?? 0) + n;
                    army.composition[t] = 0;
                    delete army.composition[t];
                }
                if (!Object.values(army.composition ?? {}).some((n: any) => Number(n) > 0)) {
                    world.movement.armies!.delete(army.id);
                    fleet.transportedArmyIds = (fleet.transportedArmyIds ?? []).filter((x: string) => x !== army.id);
                }
            }
            if (!airDropMen(drop)) { recordOrderFailure(world, factionId, actionId, `${fleet.name ?? 'The fleet'} carries no Airborne or Special Ops.`); break; }
            landUnderFire(world, planet, factionId, 'attacker', drop);
            const men = airDropMen(drop);
            if (men > 0) {
                const comp = siege.attackerState.unitComposition as any;
                for (const [t, n] of Object.entries(drop)) comp[t] = (comp[t] ?? 0) + n;
                siege.attackerState.totalLandedTroops += men;
                war.formations = [...war.formations, ...seedFormations(surf, war, 'attacker', drop as any, `f-a-drop-${world.nowSeconds}`, [at])];
            }
            const spot = (war.strongpoints ?? []).find((p: any) => p.sectorIndex === at);
            const where = spot ? `the ${String(spot.buildingId ?? spot.kind).replace(/_/g, ' ')} in district ${at}` : `district ${at}`;
            siege.battleLog.push({ cycle: siege.cycleCount, message: `${men} paratroopers drop onto ${where}.`, event: 'AIR_DROP' });
            notifyContest(world, planet, factionId, siege.defenderEmpireId, `${planet.name}: air drop`,
                `${men} of our Airborne and Special Ops are down on ${where}. Hold it.`,
                `Enemy paratroopers dropped onto ${where}, behind our lines.`);
            console.log(`[Tick Worker] AIR DROP on ${planet.name} by ${factionId}: ${men} onto district ${at}`);
            break;
        }

        case 'MIL_GLASS_PLANET': {
            // payload: { planetId, stop? } — lib/combat/planet-ruin.ts
            const r = payload?.stop ? stopGlassing(world, factionId, payload.planetId) : startGlassing(world, factionId, payload.planetId);
            if (!r.ok) { recordOrderFailure(world, factionId, actionId, r.reason!); break; }
            sendRuinNotices(world, [[factionId, 'Glassing', r.message ?? 'Done.'], ...((r as any).notices ?? [])]);
            console.log(`[Order] ${factionId} MIL_GLASS_PLANET ${payload?.stop ? 'stop' : 'start'} on ${payload.planetId}`);
            break;
        }

        case 'MIL_BUILD_WORLDBREAKER': {
            // payload: { planetId } — a tier-3 yard world of ours.
            const r = startWorldBreaker(world, factionId, payload.planetId);
            if (!r.ok) { recordOrderFailure(world, factionId, actionId, r.reason!); break; }
            sendRuinNotices(world, [[factionId, 'World Breaker', r.message ?? 'Done.']]);
            break;
        }

        case 'MIL_CRACK_PLANET': {
            // payload: { fleetId, planetId } — the World Breaker begins to charge.
            const r = startCrack(world, factionId, payload.fleetId, payload.planetId);
            if (!r.ok) { recordOrderFailure(world, factionId, actionId, r.reason!); break; }
            sendRuinNotices(world, [[factionId, 'World Breaker', r.message ?? 'Done.'], ...((r as any).notices ?? [])]);
            console.log(`[Order] ${factionId} MIL_CRACK_PLANET on ${payload.planetId}`);
            break;
        }

        case 'MIL_COMMANDO_RAID': {
            // payload: { fleetId, planetId, target } — lib/combat/commando-raid.ts
            const planet: any = world.construction.planets.get(payload.planetId);
            const target = payload.target as RaidTarget;
            const raid = commandoRaid(world, factionId, payload.fleetId, payload.planetId, target, (a, b) => isAtWar(world, a, b));
            if (!raid.ok) { recordOrderFailure(world, factionId, actionId, raid.reason!); break; }
            recordGrievance(world, planet.ownerId, factionId, 'attacked');
            const what = RAID_TARGET_LABEL[target];
            const hit = raid.hit?.length ? ` (${raid.hit.join(', ')})` : '';
            notifyContest(world, planet, factionId, planet.ownerId,
                raid.success ? `Raid on ${planet.name}: ${what} is down` : `Raid on ${planet.name} beaten off`,
                raid.success
                    ? `Our raiders took out ${what}${hit} for four days. ${raid.lost} did not come back.`
                    : `The garrison was waiting. ${raid.lost} raiders dead, ${raid.captured} taken prisoner.`,
                raid.success
                    ? `Enemy commandos hit ${what} on ${planet.name}${hit}. It is out for four days; counter-intelligence can run Restore Defences to bring it back sooner.`
                    : `Enemy commandos tried for ${what} on ${planet.name}. The garrison killed ${raid.lost} and took ${raid.captured} prisoner.`);
            console.log(`[Tick Worker] COMMANDO RAID on ${planet.name} by ${factionId}: ${raid.success ? 'success' : 'failed'}, lost ${raid.lost}, captured ${raid.captured}`);
            break;
        }

        case 'MIL_INVASION_PLANET': {
            // payload: { fleetId, planetId, systemId }
            const planet = world.construction.planets.get(payload.planetId);
            const fleet = world.movement.fleets.get(payload.fleetId);
            
            if (!planet || !fleet || fleet.factionId !== factionId) return;
            if (planet.ownerId === factionId) return; // Already owner
            if ((planet as any).destroyed) { recordOrderFailure(world, factionId, actionId, `${planet.name} is gone: there is nothing to land on.`); break; }

            // Nobody owns it: there is nobody to besiege. The troops aboard go
            // down onto open ground (lib/combat/siege/contested-ground.ts), and
            // if an enemy army already stands there, the ground is contested.
            if (isEmptyWorld(planet)) {
                const landed = landOnEmptyWorld(world, factionId, fleet, planet);
                if (!landed.ok) recordOrderFailure(world, factionId, actionId, landed.reason!);
                break;
            }

            // Invasion never calls registerActOfWar, so this is the only place
            // the victim learns who landed on them. Without it a Buthari player
            // who is invaded but never formally declared upon would stay
            // permanently unable to answer.
            recordGrievance(world, planet.ownerId, factionId, 'attacked');

            // Orbital Phase 3: a defended orbit has to fall before anything lands.
            // The order still does something useful when it cannot land — the
            // fleet works the orbital layer over — so repeating it grinds the
            // defenses down instead of silently failing.
            if (!isOrbitSuppressed(planet)) {
                const volley = fleet.basePower * ORBITAL_ASSAULT_POWER_FACTOR;
                const result = applyOrbitalDamage(planet, volley);
                console.log(
                    `[Tick Worker] ORBITAL ASSAULT on ${planet.name}: ${Math.round(result.hullDamageApplied)} hull damage, ` +
                    `${Math.round(result.shieldAbsorbed)} absorbed by shields` +
                    (result.destroyedSlotIds.length ? `, ${result.destroyedSlotIds.length} structure(s) destroyed` : '') +
                    (result.orbitControlLost ? ' — ORBIT SUPPRESSED, landing may proceed' : ' — orbit still contested')
                );
                if (!result.orbitControlLost) break;
            }

            // Phase 5: landing troops on someone else's world marks the empire.
            recordPoliticalEvent(world, factionId, 'invade_planet');

            // Phase 16: Initialize or Reinforce Ground Siege
            if (!planet.siege) {
                const defenseState: PlanetaryDefenseState = (planet as any).garrison
                    || defaultGarrison(planet, planet.ownerId, DEFAULT_GARRISON_TROOPS);
                defenseState.ownerEmpireId = planet.ownerId;
                defenseState.isUnderSiege = true;

                // What is aboard is what comes ashore. See landingComposition.
                // The guns below take their share on the way down.
                const landing = landingComposition(world, fleet);
                landing.troops = Math.max(0, landing.troops - landUnderFire(world, planet, factionId, 'attacker', landing.composition as Record<string, number>));

                // The world the defender built in peacetime is the battlefield:
                // its fortification level comes from its buildings, and the
                // strongpoints it holds start the war already dug in.
                const landingSurface = generateSurface(planet.id, planet.planetType, planet.tags);
                defenseState.fortificationLevel = fortificationLevelFor(planet);
                const peacetimePoints = computeStrongpoints(landingSurface, planet, { control: {} });

                planet.siege = {
                    siegeId: `siege-${payload.planetId}-${Date.now()}`,
                    planetId: payload.planetId,
                    attackerEmpireId: factionId,
                    defenderEmpireId: planet.ownerId,
                    phase: 'LANDING',
                    tickCount: 0,
                    cycleCount: 0,
                    cycleLengthTicks: pacing.cycleLengthTicks,
                    currentFrontage: 500,
                    maxFrontage: 1000,
                    attackerState: {
                        siegeId: `siege-${payload.planetId}-${Date.now()}`,
                        attackerEmpireId: factionId,
                        sourceFleetIds: [payload.fleetId],
                        totalLandedTroops: landing.troops,
                        reserveTroops: 0,
                        unitComposition: landing.composition as any,
                        supply: 1000,
                        maxSupply: 1000,
                        morale: 100,
                        maxMorale: 100,
                        cohesion: 100,
                        maxCohesion: 100,
                        orbitalSupportPower: fleet.basePower,
                        retreatRequested: false,
                        reinforcementQueue: [],
                        occupationControl: 0,
                        devastationCaused: 0
                    },
                    defenderState: defenseState,
                    battleLog: [],
                    lastResolvedCycle: 0,
                    // The ground war is fought on the planet's own 64-district
                    // board: the invasion establishes a beachhead and has to
                    // fight its way inward from there.
                    districts: initDistrictWar(
                        landingSurface,
                        defenseState.fortificationLevel ?? 0,
                        Number.isInteger(payload.landingSector) ? payload.landingSector : null,
                        entrenchmentBonus(landingSurface, peacetimePoints),
                    ),
                };
                // The field armies standing on this world are part of its
                // defence — and part of the invasion, if the attacker already
                // had men down. They join their side's pool before the pieces
                // are cut.
                absorbStationedArmies(world, planet, planet.siege);
                // Break both armies into pieces on the board — the invasion is
                // fought district by district from here on.
                {
                    const surf = generateSurface(planet.id, planet.planetType, planet.tags);
                    const war = planet.siege.districts!;
                    war.formations = [
                        ...seedFormations(surf, war, 'attacker', planet.siege.attackerState.unitComposition, `f-a-${world.nowSeconds}`),
                        ...seedFormations(surf, war, 'defender', defenseState.unitComposition, `f-d-${world.nowSeconds}`),
                    ];
                    // The front exists from the first tick, so orbital fire
                    // has somewhere to land before the first cycle resolves.
                    war.contested = computeFront(surf, war);
                    war.strongpoints = computeStrongpoints(surf, planet, war);
                    // The garrison mans the capital and the strongpoints and
                    // holds the line from the first cycle, until the defending
                    // player gives an order of their own. Without this a
                    // defender who had not logged in had its pieces scattered
                    // wherever they were seeded while the invasion walked in.
                    war.defenderAuto = true;
                    applyDefaultDefence(surf, war, war.formations, war.strongpoints, world.nowSeconds);
                }
                // Both sides hear about it — the defender used to find out by
                // noticing the planet had changed colour.
                reportSiegeEvent(world, planet, planet.siege, 'landing', {}, (id) => empireName(world, id));
                (planet as any).garrison = defenseState;
                // Ashore now, so no longer aboard. Skipping this would let the
                // same army land on a second world and would double-count its
                // Elders against the cap.
                consumeLandedArmies(world, fleet, landing.consumedArmyIds);
                const lz = planet.siege.districts?.landingZones ?? [];
                const manifest = Object.entries(landing.composition)
                    .map(([t, n]) => `${n}x ${t}`).join(', ');
                console.log(
                    `[Tick Worker] LANDING on ${planet.name} by ${factionId} — beachhead at district${lz.length > 1 ? 's' : ''} ${lz.join(', ')}` +
                    ` — ${landing.derived ? 'landed from transports' : 'improvised force'}: ${manifest}`
                );
            } else if (planet.siege.attackerEmpireId === factionId) {
                // Reinforce. Same rule as the landing: reinforce with what is
                // actually aboard, and only fall back to raw fleet power when
                // nothing is. And only through an orbit the invader holds —
                // a relief fleet overhead means nothing more comes down.
                if (!canCrossOrbit(planet.siege.orbit, 'attacker')) {
                    recordOrderFailure(world, factionId, actionId, `The enemy holds the orbit over ${planet.name} — reinforcements cannot land.`);
                    break;
                }
                const reinforcement = landingComposition(world, fleet);
                if (reinforcement.derived) {
                    reinforcement.troops = Math.max(0, reinforcement.troops - landUnderFire(world, planet, factionId, 'attacker', reinforcement.composition as Record<string, number>));
                }
                const comp = planet.siege.attackerState.unitComposition as any;
                if (reinforcement.derived) {
                    for (const [type, n] of Object.entries(reinforcement.composition)) {
                        comp[type] = (comp[type] ?? 0) + (n as number);
                    }
                    consumeLandedArmies(world, fleet, reinforcement.consumedArmyIds);
                } else {
                    comp.INFANTRY = (comp.INFANTRY ?? 0) + fleet.basePower * 5;
                }
                planet.siege.attackerState.totalLandedTroops += reinforcement.troops;

                // Reinforcements have to reach the board, not just the ledger.
                // Without this the composition grows and no new pieces ever
                // appear in the district war — the exact wired-but-dead shape
                // this codebase keeps producing.
                const war = planet.siege.districts;
                if (war) {
                    const surf = generateSurface(planet.id, planet.planetType, planet.tags);
                    const added = seedFormations(
                        surf, war, 'attacker',
                        reinforcement.derived
                            ? reinforcement.composition
                            : { INFANTRY: fleet.basePower * 5 },
                        `f-a-r-${world.nowSeconds}`,
                    );
                    war.formations = [...(war.formations ?? []), ...added];
                }
                console.log(`[Tick Worker] SIEGE REINFORCED on ${planet.name} by ${factionId}`);
            }
            break;
        }

        case 'MIL_MOVE_FORMATION': {
            // payload: { planetId, formationId, sectorIndex, queue?, redeploy? }
            // Orders a piece to march. Nothing moves until the cycle resolves,
            // so both sides commit blind — this is the simultaneous-orders core.
            //   queue    → append a waypoint instead of replacing the order
            //   redeploy → strategic rail move: fast, far, costs organisation
            const planet = world.construction.planets.get(payload.planetId);
            if (!planet?.siege?.districts?.formations) {
                recordOrderFailure(world, factionId, actionId, 'No ground campaign on that world.');
                break;
            }
            const siege = planet.siege;
            const side = siege.attackerEmpireId === factionId ? 'attacker'
                : siege.defenderEmpireId === factionId ? 'defender' : null;
            if (!side) {
                recordOrderFailure(world, factionId, actionId, 'You are not a belligerent here.');
                break;
            }
            // The defender has taken command: the default doctrine stands down.
            if (side === 'defender' && siege.districts.defenderAuto) siege.districts.defenderAuto = false;
            const formation = siege.districts.formations.find((f: Formation) => f.id === payload.formationId);
            if (!formation || formation.side !== side) {
                recordOrderFailure(world, factionId, actionId, 'That formation is not yours to command.');
                break;
            }
            // Taking pieces off the general costs one command point for the
            // round, however many are moved (command-orders.ts).
            const noCommand = takeCommand(siege.districts, side, siege.cycleCount + 1);
            if (noCommand) { recordOrderFailure(world, factionId, actionId, noCommand); break; }
            const surf = generateSurface(planet.id, planet.planetType, planet.tags);

            if (payload.redeploy) {
                const route = redeployRoute(surf, siege.districts, formation, payload.sectorIndex);
                if (!route) {
                    recordOrderFailure(world, factionId, actionId, 'No friendly rail route to that district.');
                    break;
                }
                formation.path = route;
                formation.redeploying = true;
                formation.moveTo = null;
                formation.planId = null;
                formation.playerHeld = true; // the general leaves it until it arrives
                console.log(`[Order] ${factionId} redeploys ${formation.unitType} ${formation.id} to district ${payload.sectorIndex} (${route.length} stages)`);
                break;
            }

            // A queued waypoint extends the march; the legality of later steps
            // is checked when the formation actually gets there.
            if (payload.queue) {
                formation.path = [...(formation.path ?? []), payload.sectorIndex];
                formation.redeploying = false;
                formation.playerHeld = true;
                console.log(`[Order] ${factionId} queues ${formation.unitType} ${formation.id} via district ${payload.sectorIndex} (${formation.path.length} waypoints)`);
                break;
            }

            // Heat immunity: hot ground costs the Infernoids what open ground
            // costs anyone else. This is the authoritative check — the client's
            // reach preview passes the same override, so the two agree.
            const legal = legalMoves(surf, siege.districts, formation, undefined, terrainCostFor(world, factionId));
            if (!legal.some(o => o.sectorIndex === payload.sectorIndex)) {
                recordOrderFailure(world, factionId, actionId, 'That district is out of reach this cycle.');
                break;
            }
            formation.moveTo = payload.sectorIndex;
            formation.path = [];
            formation.redeploying = false;
            formation.planId = null; // a manual order overrides the plan
            formation.playerHeld = true; // and the player's general (lib/ai/war-ai.ts)
            console.log(`[Order] ${factionId} orders ${formation.unitType} ${formation.id} to district ${payload.sectorIndex}`);
            break;
        }

        case 'MIL_BATTLE_PLAN': {
            // payload: { planetId, mode, planId?, objectives?, formationIds? }
            //   mode 'front'    → create a front-line plan to hold
            //   mode 'offensive'→ create an offensive at the given objectives
            //   mode 'assign'   → attach formations to an existing plan
            //   mode 'execute'  → launch it; formations stop preparing and advance
            //   mode 'cancel'   → tear the plan up
            const planet = world.construction.planets.get(payload.planetId);
            if (!planet?.siege?.districts?.formations) {
                recordOrderFailure(world, factionId, actionId, 'No ground campaign on that world.');
                break;
            }
            const siege = planet.siege;
            const side = siege.attackerEmpireId === factionId ? 'attacker'
                : siege.defenderEmpireId === factionId ? 'defender' : null;
            if (!side) {
                recordOrderFailure(world, factionId, actionId, 'You are not a belligerent here.');
                break;
            }
            // The defender has taken command: the default doctrine stands down.
            if (side === 'defender' && siege.districts.defenderAuto) siege.districts.defenderAuto = false;
            const war = siege.districts;
            war.plans = war.plans ?? [];
            const surf = generateSurface(planet.id, planet.planetType, planet.tags);
            const ownFormations = (ids?: string[]) => war.formations!.filter((f: Formation) =>
                f.side === side && (!ids?.length || ids.includes(f.id)));

            switch (payload.mode) {
                case 'front':
                case 'offensive': {
                    const plan = createPlan(surf, war, side, payload.mode, payload.objectives ?? [], world.nowSeconds);
                    war.plans.push(plan);
                    for (const f of ownFormations(payload.formationIds)) {
                        f.planId = plan.id;
                        f.moveTo = null;
                        f.path = [];
                    }
                    console.log(`[Order] ${factionId} drafts a ${payload.mode} plan on ${planet.name}`);
                    break;
                }
                case 'assign': {
                    const plan = war.plans.find((p: BattlePlan) => p.id === payload.planId && p.side === side);
                    if (!plan) { recordOrderFailure(world, factionId, actionId, 'No such battle plan.'); break; }
                    for (const f of ownFormations(payload.formationIds)) f.planId = plan.id;
                    break;
                }
                case 'execute': {
                    const plan = war.plans.find((p: BattlePlan) => p.id === payload.planId && p.side === side);
                    if (!plan) { recordOrderFailure(world, factionId, actionId, 'No such battle plan.'); break; }
                    plan.executing = true;
                    console.log(`[Order] ${factionId} executes plan ${plan.id} at ${Math.round(plan.preparation)}% preparation`);
                    break;
                }
                case 'cancel': {
                    war.plans = war.plans.filter((p: BattlePlan) => !(p.id === payload.planId && p.side === side));
                    for (const f of war.formations!) if (f.planId === payload.planId) f.planId = null;
                    break;
                }
                default:
                    recordOrderFailure(world, factionId, actionId, 'Unknown battle-plan mode.');
            }
            break;
        }

        case 'POW_DISPOSE': {
            // payload: { groupId, disposition } — what becomes of prisoners
            // this faction is holding. Every path buys something and costs
            // something: credits, labour, recruits, or reputation.
            const ledger = ensureLedger(world.combat ?? (world.combat = { recruitmentJobs: [] }));
            const group = ledger.groups.find((g: any) => g.id === payload.groupId);
            if (!group) { recordOrderFailure(world, factionId, actionId, 'Those prisoners are no longer in your hands.'); break; }
            if (group.captorEmpireId !== factionId) {
                console.error(`[Security] ${factionId} tried to dispose of prisoners held by ${group.captorEmpireId}`);
                recordOrderFailure(world, factionId, actionId, 'You do not hold those prisoners.');
                break;
            }
            if (group.resolved) { recordOrderFailure(world, factionId, actionId, 'Their fate is already decided.'); break; }

            const valid: PrisonerDisposition[] = ['ransom', 'labour', 'recruit', 'imprison', 'execute', 'camp'];
            const disposition = payload.disposition as PrisonerDisposition;
            if (!valid.includes(disposition)) { recordOrderFailure(world, factionId, actionId, 'Unknown disposition.'); break; }
            if (disposition === 'camp') {
                const camp = campFor(world, factionId, payload.campId);
                if (!camp) { recordOrderFailure(world, factionId, actionId, 'We have no camp world to send them to.'); break; }
                campAdmit(camp, 'pow', group.count);
            }

            const outcome = resolveDisposition(group, disposition);
            const reserves = world.economy.factions.get(factionId)?.reserves;

            // Imprisonment costs upkeep the captor may not have.
            if (outcome.credits && outcome.credits < 0) {
                if ((reserves?.['CREDITS'] ?? 0) < -outcome.credits) {
                    recordOrderFailure(world, factionId, actionId, `Cannot feed them: need ${-outcome.credits} credits.`);
                    break;
                }
            }
            if (reserves) {
                if (outcome.credits) reserves['CREDITS'] = (reserves['CREDITS'] ?? 0) + outcome.credits;
                if (outcome.metals) reserves['METALS'] = (reserves['METALS'] ?? 0) + outcome.metals;
            }

            const powPlanet = world.construction.planets.get(group.planetId);
            if (powPlanet) {
                if (outcome.stability) powPlanet.stability = Math.max(0, Math.min(100, (powPlanet.stability ?? 60) + outcome.stability));
                if (outcome.unrest) powPlanet.unrest = Math.max(0, Math.min(100, (powPlanet.unrest ?? 0) + outcome.unrest));
                // Turned prisoners join the garrison as militia.
                if (outcome.recruits && (powPlanet as any).garrison) {
                    const g: any = (powPlanet as any).garrison;
                    g.unitComposition = g.unitComposition || {};
                    g.unitComposition.MILITIA = (g.unitComposition.MILITIA ?? 0) + outcome.recruits;
                    g.garrisonTroops = (g.garrisonTroops ?? 0) + outcome.recruits;
                }
            }

            // Their empire remembers.
            if (outcome.rivalry && group.ownerEmpireId && group.ownerEmpireId !== factionId) {
                try {
                    shiftRivalry(world, factionId, group.ownerEmpireId, outcome.rivalry, 'prisoners_' + disposition);
                } catch { /* diplomacy state not ready — the deed still stands */ }
            }
            if (outcome.infamy) {
                const ps = world.politics?.empires?.get?.(factionId);
                if (ps) ps.infamy = (ps.infamy ?? 0) + outcome.infamy;
            }

            group.resolved = disposition;
            console.log(`[Order] ${factionId} — ${outcome.summary}`);
            break;
        }

        case 'MIL_SET_GROUND_TACTIC': {
            const planet = world.construction.planets.get(payload.planetId);
            if (planet && planet.siege) {
                const side = planet.siege.attackerEmpireId === factionId ? 'attacker'
                    : planet.siege.defenderEmpireId === factionId ? 'defender' : null;
                if (side === 'attacker') planet.siege.attackerState.activeAttackerTactic = payload.tacticId as TacticalStanceId;
                if (side === 'defender') planet.siege.defenderState.activeDefenderTactic = payload.tacticId as TacticalStanceId;
                // The player's general keeps this posture for the cycle (lib/ai/war-ai.ts).
                if (side) {
                    const s: any = planet.siege;
                    s.playerTacticCycle = { ...(s.playerTacticCycle ?? {}), [side]: s.cycleCount };
                }
            }
            break;
        }

        case 'MIL_SET_GENERAL': {
            // payload: { planetId, temperament } — who fights the player's side
            // of this ground war when they do not (lib/ai/ground-general.ts).
            const planet: any = world.construction.planets.get(payload.planetId);
            const war = planet?.siege?.districts;
            const side = planet?.siege?.attackerEmpireId === factionId ? 'attacker'
                : planet?.siege?.defenderEmpireId === factionId ? 'defender' : null;
            if (!war || !side) {
                recordOrderFailure(world, factionId, actionId, 'You have no ground war on that world.');
                break;
            }
            if (!(PLAYER_TEMPERAMENTS as readonly string[]).includes(payload.temperament)) {
                recordOrderFailure(world, factionId, actionId, 'Choose an aggressive, defensive or logistical general.');
                break;
            }
            war.generals = { ...(war.generals ?? {}), [side]: payload.temperament };
            console.log(`[Order] ${factionId} puts a ${payload.temperament} general in command on ${planet.name}.`);
            break;
        }

        case 'MIL_GROUND_MOMENT': {
            // payload: { planetId, momentId, choiceId } — lib/combat/siege/moments.ts.
            // The answer is applied at the start of the next cycle.
            const planet: any = world.construction.planets.get(payload.planetId);
            const war = planet?.siege?.districts;
            const side = planet?.siege?.attackerEmpireId === factionId ? 'attacker' : planet?.siege?.defenderEmpireId === factionId ? 'defender' : null;
            const moment = (war?.moments ?? []).find((m: any) => m.id === payload.momentId);
            if (!side || !moment || moment.side !== side) { recordOrderFailure(world, factionId, actionId, 'That decision is not yours to make.'); break; }
            if (moment.resolved) { recordOrderFailure(world, factionId, actionId, 'Too late — the cycle has already resolved.'); break; }
            if (!moment.choices.some((c: any) => c.id === payload.choiceId)) { recordOrderFailure(world, factionId, actionId, 'Not one of the choices.'); break; }
            moment.chosen = payload.choiceId;
            break;
        }

        case 'MIL_GROUND_CALL_IN': {
            // payload: { planetId, kind, sectorIndex } — lib/combat/siege/call-ins.ts.
            // Lands at the start of the next cycle.
            const planet: any = world.construction.planets.get(payload.planetId);
            const siege = planet?.siege;
            const war = siege?.districts;
            const side = siege?.attackerEmpireId === factionId ? 'attacker' : siege?.defenderEmpireId === factionId ? 'defender' : null;
            const kind = payload.kind as CallInKind;
            if (!side || !war?.formations || !CALL_INS[kind]) { recordOrderFailure(world, factionId, actionId, 'You have no war on that world to call anything in on.'); break; }
            const surf = generateSurface(planet.id, planet.planetType, planet.tags);
            const at = Number(payload.sectorIndex ?? -1);
            const why = callInBlocked({ surface: surf, war, orbit: siege.orbit, nextCycle: siege.cycleCount + 1 }, side, kind, at);
            if (why) { recordOrderFailure(world, factionId, actionId, why); break; }
            if (!spendPoint(war, side, siege.cycleCount + 1)) { recordOrderFailure(world, factionId, actionId, 'No command points left this round.'); break; }
            queueCallIn(war, side, kind, at, siege.cycleCount + 1);
            break;
        }

        case 'GOV_FOUND_SECTOR_CAPITAL': {
            // payload: { planetId } — lib/government/capitals.ts. Credits, metals
            // and political capital were charged above; a refusal gives them back.
            const planet: any = world.construction.planets.get(payload.planetId);
            const why = foundSectorCapitalBlocked(world, factionId, planet);
            if (why) {
                refundOrderCost(world, factionId, actionId);
                recordOrderFailure(world, factionId, actionId, why);
                break;
            }
            planet.capitalRank = 'sector';
            // A capital is garrisoned and walled as one.
            if (!planet.garrison) planet.garrison = defaultGarrison(planet, factionId, {}, SECTOR_CAPITAL_FORTIFICATION);
            planet.garrison.fortificationLevel = Math.max(planet.garrison.fortificationLevel ?? 0, SECTOR_CAPITAL_FORTIFICATION);
            fireNotification({
                id: `sector-capital-${planet.id}-${world.nowSeconds}`,
                factionId,
                category: 'construction',
                priority: 'normal',
                title: 'Sector capital founded',
                body: `${planet.name} is now a sector capital. Worlds near it are governed from there, and its garrison will fight far longer for it.`,
                createdAt: new Date().toISOString(),
                read: false,
            });
            console.log(`[Order] ${factionId} raises ${planet.name} to a sector capital.`);
            break;
        }

        case 'GOV_MOVE_CAPITAL': {
            // payload: { planetId } — the seat of government moves to a sector
            // capital; the old seat stays a capital. Every world feels the upheaval.
            const planet: any = world.construction.planets.get(payload.planetId);
            const why = moveCapitalBlocked(world, factionId, planet);
            if (why) {
                refundOrderCost(world, factionId, actionId);
                recordOrderFailure(world, factionId, actionId, why);
                break;
            }
            const oldSeat = moveSeat(world, factionId, planet);
            const faction: any = world.economy.factions.get(factionId);
            if (faction) faction.capitalMovedAt = world.nowSeconds;
            for (const record of world.planetCohesion?.values() ?? []) {
                if (record.factionId === factionId) record.cohesion = Math.max(0, record.cohesion - MOVE_CAPITAL_COHESION_SHOCK);
            }
            fireNotification({
                id: `seat-moved-${factionId}-${world.nowSeconds}`,
                factionId,
                category: 'crisis',
                priority: 'normal',
                title: 'The seat of government moves',
                body: `The government now sits at ${planet.name}${oldSeat ? `; ${oldSeat.name} remains a sector capital` : ''}. Every world feels the upheaval for a while.`,
                createdAt: new Date().toISOString(),
                read: false,
            });
            console.log(`[Order] ${factionId} moves the seat of government to ${planet.name}.`);
            break;
        }

        case 'DEV_RAISE_WORLD': {
            // payload: { planetId } — one rung up the development ladder
            // (lib/development/ladder.ts). Credits and metals are taken here.
            const why = raiseWorld(world, factionId, payload.planetId);
            if (why) { recordOrderFailure(world, factionId, actionId, why); break; }
            console.log(`[Order] ${factionId}: ${raiseSummary(world.construction.planets.get(payload.planetId))}`);
            break;
        }

        case 'MIL_COMMAND_ORDER': {
            // payload: { planetId, kind, sectorIndex } or { planetId, cancel: orderId }
            // Main effort, feint, brace (lib/combat/siege/command-orders.ts).
            const planet: any = world.construction.planets.get(payload.planetId);
            const siege = planet?.siege;
            const war = siege?.districts;
            const side = siege ? sideOf(siege, factionId) : null;
            if (!side || !war?.formations?.length) { recordOrderFailure(world, factionId, actionId, 'You have no ground war on that world.'); break; }
            const round = siege.cycleCount + 1;
            // The reserve (lib/combat/siege/reserves.ts): { hold | unhold: formationId },
            // { commit: sectorIndex }, { cancelCommit: true }.
            if (payload.hold) {
                const why = holdBlocked(war, side, String(payload.hold));
                if (why) { recordOrderFailure(world, factionId, actionId, why); break; }
                hold(war, side, String(payload.hold), round);
                break;
            }
            if (payload.unhold) {
                const why = unhold(war, side, String(payload.unhold), round);
                if (why) recordOrderFailure(world, factionId, actionId, why);
                break;
            }
            if (payload.cancelCommit) {
                if (!cancelCommit(war, side, round)) recordOrderFailure(world, factionId, actionId, 'The reserve is already on its way.');
                break;
            }
            if (payload.commit != null) {
                const surf = generateSurface(planet.id, planet.planetType, planet.tags);
                const at = Number(payload.commit);
                const why = commitBlocked(surf, war, side, at, round);
                if (why) { recordOrderFailure(world, factionId, actionId, why); break; }
                orderCommit(war, side, at, round);
                console.log(`[Order] ${factionId}: reserve committed at district ${at} on ${planet.name}.`);
                break;
            }
            // Recon (lib/combat/siege/recon.ts): { kind: 'recon', sectorIndex }.
            if (payload.kind === 'recon') {
                const surf = generateSurface(planet.id, planet.planetType, planet.tags);
                const at = Number(payload.sectorIndex);
                const why = reconBlocked(surf, war, side, at, round);
                if (why) { recordOrderFailure(world, factionId, actionId, why); break; }
                scout(war, side, at, round, `${planet.id}:${siege.startedAt ?? ''}:${siege.tickCount}`);
                break;
            }
            if (payload.cancel) {
                if (!cancelOrder(war, side, String(payload.cancel), round)) recordOrderFailure(world, factionId, actionId, 'That order can no longer be taken back.');
                break;
            }
            const kind = payload.kind as CommandKind;
            const at = Number(payload.sectorIndex);
            const surf = generateSurface(planet.id, planet.planetType, planet.tags);
            const why = commandBlocked(surf, war, side, kind, at, round);
            if (why) { recordOrderFailure(world, factionId, actionId, why); break; }
            placeOrder(war, side, kind, at, round);
            console.log(`[Order] ${factionId}: ${COMMAND_LABEL[kind].toLowerCase()} at district ${at} on ${planet.name}.`);
            break;
        }

        case 'MIL_GROUND_READY': {
            // payload: { planetId } — the player ends their turn; the cycle
            // resolves early once every player at the board has (ready.ts).
            const planet: any = world.construction.planets.get(payload.planetId);
            const side = planet?.siege ? sideOf(planet.siege, factionId) : null;
            if (!side) { recordOrderFailure(world, factionId, actionId, 'You have no ground war on that world.'); break; }
            markReady(planet.siege, side);
            break;
        }

        case 'MIL_SET_GROUND_PREDICTION': {
            const planet = world.construction.planets.get(payload.planetId);
            if (planet && planet.siege) {
                if (planet.siege.attackerEmpireId === factionId) {
                    planet.siege.attackerState.attackerPrediction = payload.tacticId as TacticalStanceId;
                } else if (planet.siege.defenderEmpireId === factionId) {
                    planet.siege.defenderState.defenderPrediction = payload.tacticId as TacticalStanceId;
                }
            }
            break;
        }

        case 'MIL_LEAVE_SIEGE': {
             const planet = world.construction.planets.get(payload.planetId);
             if (planet && planet.siege && planet.siege.attackerEmpireId === factionId) {
                 // Survivors lift off aboard a friendly fleet parked overhead —
                 // if the orbit is the invader's. Otherwise there is no way up,
                 // and the men left on the beach are the defender's prisoners.
                 const canLift = canCrossOrbit(planet.siege.orbit, 'attacker');
                 const lift = canLift
                     ? [...world.movement.fleets.values()].find((f: any) =>
                         f.factionId === factionId && f.currentSystemId === planet.systemId
                         && !f.destinationSystemId && isFleetOperational(f))
                     : undefined;
                 console.log(`[Tick Worker] Siege of ${planet.name} ABANDONED by ${factionId}${lift ? '' : ' — no fleet to lift the survivors'}`);
                 endSiegeDefenderHolds(world, planet, planet.siege, 'RETREAT', lift);
             }
             break;
        }

        case 'MIL_BOMBARD_PLANET': {
            // Merged handler (there used to be a second, unreachable duplicate case
            // below). Works with or without an active siege.
            const planet = world.construction.planets.get(payload.targetId || payload.planetId);
            if (!planet) return;
            if (planet.ownerId === factionId) {
                console.warn(`[Security] ${factionId} tried to bombard their own planet ${planet.name}`);
                return;
            }
            // Bombardment also bypasses registerActOfWar — same reason as the
            // invasion handler: the victim must learn who is shelling them.
            recordGrievance(world, planet.ownerId, factionId, 'attacked');
            // Shells on an outpost wreck domes and kill colonists unless they shelter (lib/outposts).
            try { outpostBombarded(world, planet, factionId); } catch (e: any) { console.warn('[Order] outpostBombarded failed:', e.message); }
            // History: a gunnery doctrine is written by the crews who fly it.
            bumpMetric(world, factionId, 'mil.bombardmentsConducted');
            // Orbital structures are shot at before the surface is. While the
            // layer holds, shields and hulls soak the volley and the ground gets
            // off comparatively lightly.
            const orbitHeld = !isOrbitSuppressed(planet);
            if (orbitHeld) {
                const bombardFleet = world.movement.fleets.get(payload.fleetId);
                const volley = (bombardFleet?.basePower ?? 100) * ORBITAL_ASSAULT_POWER_FACTOR;
                const orbitResult = applyOrbitalDamage(planet, volley);
                console.log(
                    `[Tick Worker] Bombardment worked the orbital layer of ${planet.name}: ` +
                    `${Math.round(orbitResult.hullDamageApplied)} hull damage` +
                    (orbitResult.orbitControlLost ? ' — ORBIT SUPPRESSED' : '')
                );
            }

            // General orbital bombardment: batter stability, stoke unrest. A
            // standing orbital layer blunts what reaches the surface.
            // Surface guns fire back: less reaches the ground, and the
            // bombarding ships take hits (lib/combat/surface-guns.ts).
            const guns = surfaceGuns(planet, planet.siege?.districts?.strongpoints);
            const surfaceFactor = (orbitHeld ? 0.35 : 1) * bombardmentScreen(guns);
            if (guns.power > 0) {
                const bombardFleet = world.movement.fleets.get(payload.fleetId);
                if (bombardFleet && bombardFleet.factionId === factionId) {
                    const knocked = returnFire([bombardFleet], guns, 'spread');
                    console.log(`[Tick Worker] Return fire from ${planet.name}: ${Math.round(knocked)} power knocked off ${bombardFleet.name ?? bombardFleet.id}.`);
                }
            }
            planet.stability = Math.max(0, (planet.stability || 60) - 10 * surfaceFactor);
            planet.unrest = Math.min(100, (planet.unrest || 0) + 5 * surfaceFactor);
            // Roads, grids and relays are what bombardment actually breaks. The
            // damage outlives the raid: the network has to be paid back up.
            damageInfrastructure(planet, 6 * surfaceFactor);
            // Terror bombing (lib/combat/planet-ruin.ts): the people and the districts.
            if (payload.mode === 'TERROR') {
                const t = terrorBombard(world, factionId, planet, powerOver(world, factionId, planet.systemId), surfaceFactor);
                console.log(`[Tick Worker] TERROR BOMBING of ${planet.name}: ${Math.round(t.killedShare * 100)}% of the people, ${t.ruined} district(s) ruined.`);
            }
            // If we're besieging this planet, bombardment also feeds the ground assault.
            if (planet.siege && planet.siege.attackerEmpireId === factionId) {
                const mode = payload.mode || 'FORTIFICATION';
                planet.siege.attackerState.orbitalSupportPower = 100;
                console.log(`[Tick Worker] Siege bombardment (${mode}) supporting assault on ${planet.name}`);
            }
            console.log(`[Order] Faction ${factionId} bombarded planet ${planet.name}`);
            chronicle.record(world, {
                type: 'planet_bombarded',
                actorIds: [factionId],
                targetIds: [planet.ownerId].filter(Boolean),
                location: planet.id,
                facts: {
                    planetName: planet.name,
                    mode: payload.mode ?? 'FORTIFICATION',
                    orbitHeld,
                    stabilityAfter: Math.round(planet.stability ?? 0),
                    isCapital: planet.isCapital === true || planet.isHomeworld === true,
                },
                // One article per planet per day, however many volleys land.
                coalesceKey: `bombardment:${planet.id}`,
            });
            break;
        }

        case 'MIL_RENAME_FORMATION': {
            // payload: { formationId, name } — a fleet or army of the caller's.
            const formation: any = world.movement.fleets.get(payload.formationId) ?? world.movement.armies.get(payload.formationId);
            if (!formation || formation.factionId !== factionId) {
                recordOrderFailure(world, factionId, actionId, 'No such fleet or army under your command.');
                return;
            }
            const name = String(payload.name ?? '').replace(/\s+/g, ' ').trim().slice(0, 40);
            if (!name) {
                recordOrderFailure(world, factionId, actionId, 'A name needs at least one letter.');
                return;
            }
            formation.name = name;
            break;
        }

        case 'PLANET_SET_GUN_TARGET': {
            // payload: { planetId, target } — what this world's surface guns fire on (lib/combat/surface-guns.ts).
            const planet: any = world.construction.planets.get(payload.planetId);
            if (!planet || planet.ownerId !== factionId) {
                recordOrderFailure(world, factionId, actionId, 'That world is not yours.');
                break;
            }
            if (!GUN_TARGETS.includes(payload.target)) {
                recordOrderFailure(world, factionId, actionId, 'Unknown gun target.');
                break;
            }
            planet.gunTarget = payload.target as GunTarget;
            console.log(`[Order] ${factionId}: guns on ${planet.name} now fire on ${GUN_TARGET_LABEL[planet.gunTarget as GunTarget]}.`);
            break;
        }

        case 'MIL_FLEET_STANCE': {
            // payload: { fleetId, stance: 'open' | 'belt' } — how a parked fleet
            // holds the system. 'belt' lurks in the asteroid belt: hidden from
            // anyone who has not surveyed the system and parked a fleet there,
            // and it ambushes enemies passing through (lib/movement/belts.ts).
            const fleet = world.movement.fleets.get(payload.fleetId);
            if (!fleet || fleet.factionId !== factionId) {
                recordOrderFailure(world, factionId, actionId, 'No such fleet under your command.');
                return;
            }
            const stance = payload.stance === 'belt' ? 'belt' : 'open';
            if (!fleet.currentSystemId || fleet.destinationSystemId) {
                recordOrderFailure(world, factionId, actionId, 'Fleet is under way — a stance is taken once it is parked.');
                return;
            }
            if (stance === 'belt' && !hasAsteroidBelt(fleet.currentSystemId)) {
                recordOrderFailure(world, factionId, actionId,
                    `${world.movement.systems.get(fleet.currentSystemId)?.name ?? 'This system'} has no asteroid belt to lurk in.`);
                return;
            }
            if (stance === 'belt' && !isFleetOperational(fleet)) {
                recordOrderFailure(world, factionId, actionId, 'Fleet has no ships — nothing to lurk with.');
                return;
            }
            fleet.stance = stance === 'belt' ? 'belt' : null;
            if (stance === 'belt') fleet.orbitingPlanetId = null; // the belt is not an orbit
            console.log(`[Order] ${factionId} fleet ${fleet.id} ${stance === 'belt' ? 'slipped into the belt' : 'left the belt'} at ${fleet.currentSystemId}.`);
            break;
        }

        case 'MIL_ORBIT_PLANET': {
            // payload: { fleetId, planetId } — toggle orbit over a world in the
            // fleet's own system. Used to be a log-only no-op with the orbit kept
            // client-side, so a fleet was never actually in orbit for anyone else
            // and the system view had nowhere to draw it.
            const fleet = world.movement.fleets.get(payload.fleetId);
            if (!fleet || fleet.factionId !== factionId) {
                recordOrderFailure(world, factionId, actionId, 'No such fleet under your command.');
                return;
            }
            const planet = world.construction.planets.get(payload.planetId);
            if (!planet) {
                recordOrderFailure(world, factionId, actionId, 'No such world.');
                return;
            }
            if (!fleet.currentSystemId || fleet.destinationSystemId) {
                recordOrderFailure(world, factionId, actionId,
                    'Fleet is under way — send it to the system with a world selected and it will take orbit on arrival.');
                return;
            }
            if (planet.systemId !== fleet.currentSystemId) {
                recordOrderFailure(world, factionId, actionId,
                    `${planet.name ?? 'That world'} is in another system — move the fleet there first (it can orbit on arrival).`);
                return;
            }
            if (fleet.orbitingPlanetId === planet.id) {
                fleet.orbitingPlanetId = null;
                console.log(`[Order] ${factionId} fleet ${fleet.id} left orbit of ${planet.name ?? planet.id}.`);
            } else {
                fleet.orbitingPlanetId = planet.id;
                fleet.stance = null; // an orbit is not a belt
                console.log(`[Order] ${factionId} fleet ${fleet.id} took orbit over ${planet.name ?? planet.id}.`);
            }
            break;
        }

        case 'MIL_MOVE_ARMY': {
            // payload: { armyId, targetPlanetId }
            // Real implementation (was a log-only stub): redeploy within the same
            // system directly; cross-system movement requires a transport fleet
            // (embark → move fleet → disembark).
            const army = world.movement.armies?.get(payload.armyId);
            const target = world.construction.planets.get(payload.targetPlanetId);
            if (!army || !target) return;
            if (army.factionId !== factionId) {
                console.error(`[Security] Unauthorized MOVE_ARMY from ${factionId} on army ${payload.armyId} (Owner: ${army.factionId})`);
                return;
            }
            if (army.transportFleetId) {
                console.warn(`[Order] Army ${payload.armyId} is embarked on a fleet — disembark it first.`);
                return;
            }
            const currentPlanet = army.currentPlanetId ? world.construction.planets.get(army.currentPlanetId) : null;
            if (currentPlanet && currentPlanet.systemId !== target.systemId) {
                console.warn(`[Order] Army ${payload.armyId} cannot cross systems on foot — embark it on a fleet.`);
                return;
            }
            army.currentPlanetId = payload.targetPlanetId;
            army.currentSystemId = target.systemId;
            console.log(`[Order] Faction ${factionId} redeployed army ${payload.armyId} to ${target.name}`);
            break;
        }

        case 'MIL_EMBARK_ARMY': {
            // payload: { armyId, fleetId }
            // An army boards a fleet parked over the planet it stands on. This
            // used to check nothing about where either of them was: an army on
            // one side of the galaxy boarded a fleet on the other.
            const army = world.movement.armies.get(payload.armyId);
            const fleet = world.movement.fleets.get(payload.fleetId);
            if (!army || !fleet || army.factionId !== factionId || fleet.factionId !== factionId) {
                recordOrderFailure(world, factionId, actionId, 'Army or fleet not found.');
                break;
            }
            if (army.transportFleetId) {
                recordOrderFailure(world, factionId, actionId, 'That army is already aboard a fleet.');
                break;
            }
            const planet = army.currentPlanetId ? world.construction.planets.get(army.currentPlanetId) : undefined;
            if (!planet) {
                recordOrderFailure(world, factionId, actionId, 'That army is not standing on a planet.');
                break;
            }
            if (!fleet.currentSystemId || fleet.destinationSystemId || fleet.currentSystemId !== planet.systemId) {
                recordOrderFailure(world, factionId, actionId, `${fleet.name ?? 'The fleet'} is not parked in ${planet.name}'s system.`);
                break;
            }
            if (planet.siege) {
                const side = planet.siege.attackerEmpireId === factionId ? 'attacker' : 'defender';
                if (!canCrossOrbit(planet.siege.orbit, side)) {
                    recordOrderFailure(world, factionId, actionId, `The orbit over ${planet.name} is blockaded — nothing gets off the surface.`);
                    break;
                }
            }
            army.transportFleetId = fleet.id;
            army.currentPlanetId = null;
            army.currentSystemId = fleet.currentSystemId;
            if (!fleet.transportedArmyIds) fleet.transportedArmyIds = [];
            if (!fleet.transportedArmyIds.includes(army.id)) {
                fleet.transportedArmyIds.push(army.id);
            }
            console.log(`[Order] Faction ${factionId} embarked army ${payload.armyId} onto fleet ${payload.fleetId}`);
            break;
        }

        case 'MIL_DISEMBARK_ARMY': {
            // payload: { armyId, planetId }
            // Troops come down from a fleet parked over the world, onto a world
            // they have business on — their own, or one they are fighting for —
            // and only through an orbit that is not the enemy's (or under a
            // planetary shield). Used to be: any army, any planet, any time.
            const army = world.movement.armies.get(payload.armyId);
            if (!army || army.factionId !== factionId || !army.transportFleetId) {
                recordOrderFailure(world, factionId, actionId, 'That army is not aboard a fleet.');
                break;
            }
            const fleet = world.movement.fleets.get(army.transportFleetId);
            const planet = world.construction.planets.get(payload.planetId);
            if (!fleet || !planet) {
                recordOrderFailure(world, factionId, actionId, 'Transport or planet not found.');
                break;
            }
            if (!fleet.currentSystemId || fleet.destinationSystemId || fleet.currentSystemId !== planet.systemId) {
                recordOrderFailure(world, factionId, actionId, `${fleet.name ?? 'The transport'} is not parked in ${planet.name}'s system.`);
                break;
            }
            const siege = planet.siege;
            // Open ground: any empty world this empire has surveyed.
            const openGround = !siege && isEmptyWorld(planet) && !(planet as any).destroyed && canSeeSystem(world, factionId, planet.systemId);
            const belligerent = planet.ownerId === factionId || openGround
                || (siege && (siege.attackerEmpireId === factionId || siege.defenderEmpireId === factionId));
            if (!belligerent) {
                recordOrderFailure(world, factionId, actionId, siege
                    ? `${planet.name} is a battlefield between others; you have no side in it.`
                    : `You have no footing on ${planet.name}: invade it, land on your own worlds, or on an empty world you have surveyed.`);
                break;
            }
            if (siege) {
                const side = siege.attackerEmpireId === factionId ? 'attacker' : 'defender';
                if (!canCrossOrbit(siege.orbit, side)) {
                    recordOrderFailure(world, factionId, actionId, side === 'attacker'
                        ? `The enemy holds the orbit over ${planet.name} — reinforcements cannot land.`
                        : `The enemy holds the orbit over ${planet.name} — break the blockade or raise the shield.`);
                    break;
                }
                landUnderFire(world, planet, factionId, side, army.composition ?? {});
            } else if (planet.ownerId && planet.ownerId !== factionId) {
                landUnderFire(world, planet, factionId, 'attacker', army.composition ?? {});
            }
            fleet.transportedArmyIds = fleet.transportedArmyIds?.filter((id: string) => id !== army.id) || [];
            army.transportFleetId = null;
            army.currentPlanetId = payload.planetId;
            army.currentSystemId = planet.systemId;
            army.stationedAt = world.nowSeconds;
            army.dugIn = 0;
            console.log(`[Order] Faction ${factionId} disembarking army ${payload.armyId} to planet ${payload.planetId}`);
            if (openGround) maybeStartContest(world, planet, factionId);
            break;
        }
        
        case 'PLANET_CONSTRUCT_BUILDING': {
            // payload: { planetId, systemId, buildingType, sectorIndex? }
            // Creates a REAL tile-backed build order (the old handler pushed a
            // tile-less entry that processConstructionQueue silently discarded,
            // so nothing ever finished). sectorIndex is the 0-63 position on
            // the planet's surface board; legacy/AI callers omit it and get a
            // deterministic auto-placement.
            const planet = world.construction.planets.get(payload.planetId);
            if (!planet) { recordOrderFailure(world, factionId, actionId, 'Planet not found.'); break; }
            if (surfaceLocked(planet)) {
                recordOrderFailure(world, factionId, actionId, `${planet.name} is still an outpost: build in its outpost screen until it grows into a colony.`);
                break;
            }
            if (planet.ownerId !== factionId) {
                console.error(`[Security] Unauthorized BUILD from ${factionId} on planet ${payload.planetId} (Owner: ${planet.ownerId})`);
                // Also surface it: the usual cause is a stale client whose target
                // planet changed hands between the click and this poll.
                recordOrderFailure(world, factionId, actionId, 'Planet is not under your control.');
                break;
            }
            const def = BUILDINGS.find(b => b.id === payload.buildingType);
            if (!def) { recordOrderFailure(world, factionId, actionId, `Unknown building '${payload.buildingType}'.`); break; }

            planet.tiles = Array.isArray(planet.tiles) ? planet.tiles : [];
            planet.buildQueue = Array.isArray(planet.buildQueue) ? planet.buildQueue : [];

            // Requirement gates. The worker is authoritative — the client's
            // catalog filters are advisory and a crafted POST to /api/game/order
            // bypasses them entirely.
            const builderEcon = world.economy.factions.get(factionId);
            if (def.civilizationId && def.civilizationId !== builderEcon?.civilizationId) {
                recordOrderFailure(world, factionId, actionId, 'Building is unique to another civilization.');
                break;
            }
            const unlockedTech = new Set<string>(world.tech.get(factionId)?.unlockedTechIds ?? []);
            if (def.techRequired && !unlockedTech.has(def.techRequired)) {
                recordOrderFailure(world, factionId, actionId, `Technology '${def.techRequired}' required.`);
                break;
            }
            if ((def.infrastructureRequired ?? 0) > (planet.infrastructureLevel ?? 1)) {
                recordOrderFailure(world, factionId, actionId, `Infrastructure level ${def.infrastructureRequired} required.`);
                break;
            }
            if (Array.isArray(def.tagRequirements) && def.tagRequirements.length > 0) {
                const planetTags = new Set<string>(planet.tags ?? []);
                const missingTag = def.tagRequirements.find((t: string) => !planetTags.has(t));
                if (missingTag) {
                    recordOrderFailure(world, factionId, actionId, `Requires planet trait '${missingTag}'.`);
                    break;
                }
            }

            if (def.uniquePerPlanet) {
                const already = planet.tiles.some((t: any) => t.buildingId === def.id && t.constructionState !== 'ruined')
                    || planet.buildQueue.some((q: any) => q.buildingId === def.id);
                if (already) { recordOrderFailure(world, factionId, actionId, `${def.name} is unique per planet.`); break; }
            }
            // uniquePerEmpire was declared on the type and never enforced. A
            // ruined copy still counts: it is repaired, not rebuilt.
            if (def.uniquePerEmpire && empireBuildingState(world.construction.planets.values(), factionId, def.id) !== 'none') {
                recordOrderFailure(world, factionId, actionId, `Your empire already has a ${def.name}.`);
                break;
            }

            // Sectors already occupied by tiles or in-flight orders (shared
            // helper — the client draws the board from the same computation,
            // so legacy tiles reserve the same deterministic display slots).
            const surface = generateSurface(planet.id, planet.planetType, planet.tags);
            const occupied = new Set<number>(computeSectorOccupancy(planet, surface).keys());

            let sectorIdx: number | null = Number.isInteger(payload.sectorIndex) ? payload.sectorIndex : null;
            if (sectorIdx !== null) {
                if (sectorIdx < 0 || sectorIdx >= SURFACE_SECTOR_COUNT) {
                    recordOrderFailure(world, factionId, actionId, 'Invalid sector.'); break;
                }
                if (occupied.has(sectorIdx)) {
                    recordOrderFailure(world, factionId, actionId, 'Sector is already developed.'); break;
                }
                const sector = surface.sectors[sectorIdx];
                const oceanCapable = /naval|port|harbor|fish/i.test(def.id);
                if (sector.terrain === 'ocean' && !oceanCapable) {
                    recordOrderFailure(world, factionId, actionId, 'Cannot build on open ocean.'); break;
                }
            } else {
                sectorIdx = autoPlaceBuilding(surface, def.id, occupied);
                if (sectorIdx === null) {
                    recordOrderFailure(world, factionId, actionId, 'No free sector on the surface.'); break;
                }
            }

            // Charge the building cost from faction reserves (manpower has no
            // reserve pool yet and is not charged).
            const reserves = builderEcon?.reserves;
            if (!reserves) { recordOrderFailure(world, factionId, actionId, 'Faction economy not found.'); break; }
            const costPairs: Array<[number | undefined, string]> = [
                [def.cost.metals, 'METALS'],
                [def.cost.chemicals, 'CHEMICALS'],
                [def.cost.food, 'FOOD'],
                [def.cost.credits, 'CREDITS'],
                [def.cost.energy, 'ENERGY'],
                [def.cost.rares, 'RARES'],
            ];
            const short = costPairs.find(([amt, key]) => (amt ?? 0) > 0 && (reserves[key] ?? 0) < (amt ?? 0));
            if (short) {
                recordOrderFailure(world, factionId, actionId, `Insufficient ${short[1].toLowerCase()}: need ${short[0]}.`);
                break;
            }
            for (const [amt, key] of costPairs) {
                if ((amt ?? 0) > 0) reserves[key] = (reserves[key] ?? 0) - (amt as number);
            }

            // Create the sector's tile, then hand off to the canonical
            // startConstruction so build time honours the construction-speed
            // model (infrastructure, logistics congestion, speed modifiers) —
            // the same formula repairs already use.
            const tileId = `${planet.id}-s${sectorIdx}`;
            planet.tiles.push({
                tileId,
                districtType: 'any',
                buildingId: null,
                constructionState: 'empty',
                constructionCompleteAt: null,
                sectorIndex: sectorIdx,
            });
            const started = startConstruction(planet, tileId, def.id, world.nowSeconds, world);
            if (!started.success) {
                // Roll back: refund the charge, drop the placeholder tile.
                for (const [amt, key] of costPairs) {
                    if ((amt ?? 0) > 0) reserves[key] = (reserves[key] ?? 0) + (amt as number);
                }
                planet.tiles = planet.tiles.filter((t: any) => t.tileId !== tileId);
                recordOrderFailure(world, factionId, actionId, started.error ?? 'Construction failed.');
                break;
            }
            const queued = planet.buildQueue.find((q: any) => q.tileId === tileId);
            if (queued) (queued as any).sectorIndex = sectorIdx;
            console.log(`[Order] ${factionId} ${started.queued ? 'queued (build slots full)' : 'building'} ${def.id} on ${planet.id} sector ${sectorIdx}`);
            break;
        }

        case 'PLANET_SET_SPECIALIZATION': {
            // payload: { planetId, specializationId }
            const planet = world.construction.planets.get(payload.planetId);
            if (!planet) { recordOrderFailure(world, factionId, actionId, 'Planet not found.'); break; }
            if (planet.ownerId !== factionId) {
                console.error(`[Security] Unauthorized SPECIALIZATION from ${factionId} on planet ${payload.planetId} (Owner: ${planet.ownerId})`);
                break;
            }

            const specCheck = canDeclareSpecialization(planet, payload.specializationId, world.nowSeconds, world);
            if (!specCheck.allowed) {
                recordOrderFailure(world, factionId, actionId, specCheck.reason ?? 'Cannot specialize.');
                break;
            }

            const specReserves = world.economy.factions.get(factionId)?.reserves;
            const specCost = specCheck.cost ?? 0;
            if (specCost > 0 && (specReserves?.['CREDITS'] ?? 0) < specCost) {
                recordOrderFailure(world, factionId, actionId, `Insufficient credits: need ${specCost}.`);
                break;
            }

            const declared = declareSpecialization(planet, payload.specializationId, world.nowSeconds, world);
            if (!declared.success) {
                recordOrderFailure(world, factionId, actionId, declared.error ?? 'Declaration failed.');
                break;
            }
            if (specReserves && specCost > 0) specReserves['CREDITS'] -= specCost;
            console.log(`[Tick Worker] ${planet.name} declared as ${planet.specialization}` +
                `${specCheck.isSwitch ? ' (retooled)' : ''} for ${specCost} credits`);
            break;
        }

        case 'PLANET_CLEAR_SPECIALIZATION': {
            // payload: { planetId }
            const planet = world.construction.planets.get(payload.planetId);
            if (!planet || planet.ownerId !== factionId) break;
            const previous = planet.specialization;
            if (clearSpecialization(planet, world.nowSeconds)) {
                console.log(`[Tick Worker] ${planet.name} abandoned its ${previous} role`);
            } else {
                recordOrderFailure(world, factionId, actionId,
                    'Cannot abandon the role yet — the world is still under its retooling lockout.');
            }
            break;
        }

        case 'INFRA_UPGRADE_TRACK': {
            // payload: { planetId, trackId }
            const planet = world.construction.planets.get(payload.planetId);
            if (!planet) { recordOrderFailure(world, factionId, actionId, 'Planet not found.'); break; }
            if (planet.ownerId !== factionId) {
                console.error(`[Security] Unauthorized INFRA upgrade from ${factionId} on planet ${payload.planetId} (Owner: ${planet.ownerId})`);
                break;
            }
            if (!INFRASTRUCTURE_TRACK_IDS.includes(payload.trackId)) {
                recordOrderFailure(world, factionId, actionId, `Unknown infrastructure track '${payload.trackId}'.`);
                break;
            }

            // Slave Economy: worlds worked by conquered populations build faster.
            const infraSpeed = infrastructureSpeedFor(world, factionId, planet.id);
            const check = canUpgradeTrack(planet, payload.trackId, infraSpeed);
            if (!check.allowed) {
                recordOrderFailure(world, factionId, actionId, check.reason ?? 'Upgrade not allowed.');
                break;
            }

            // Credits come from the treasury; materials come off the planet's own
            // stockpile, so a blockaded world cannot build its way out.
            const cost = check.cost!;
            const reserves = world.economy.factions.get(factionId)?.reserves;
            const econPlanet = world.economy.planets.get(payload.planetId);
            if ((cost.credits ?? 0) > 0 && (reserves?.['CREDITS'] ?? 0) < (cost.credits ?? 0)) {
                recordOrderFailure(world, factionId, actionId, `Insufficient credits: need ${cost.credits}.`);
                break;
            }
            const materialKeys = ['metals', 'chemicals', 'food', 'energy'] as const;
            const shortfall = materialKeys.find(k => (cost[k] ?? 0) > 0 && (econPlanet?.stockpile[k] ?? 0) < (cost[k] ?? 0));
            if (shortfall) {
                recordOrderFailure(world, factionId, actionId,
                    `Insufficient ${shortfall} on ${planet.name}: need ${cost[shortfall]}.`);
                break;
            }

            const started = startTrackUpgrade(planet, payload.trackId, world.nowSeconds, infraSpeed);
            if (!started.success) {
                recordOrderFailure(world, factionId, actionId, started.error ?? 'Upgrade failed.');
                break;
            }
            if (reserves && (cost.credits ?? 0) > 0) reserves['CREDITS'] -= cost.credits ?? 0;
            if (econPlanet) {
                for (const k of materialKeys) {
                    if ((cost[k] ?? 0) > 0) econPlanet.stockpile[k] = (econPlanet.stockpile[k] ?? 0) - (cost[k] ?? 0);
                }
            }
            console.log(`[Tick Worker] ${planet.name}: ${payload.trackId} upgrade started, completes at ${started.completesAtSeconds}`);
            break;
        }

        case 'INFRA_CANCEL_TRACK': {
            // payload: { planetId, trackId }
            const planet = world.construction.planets.get(payload.planetId);
            if (!planet || planet.ownerId !== factionId) break;
            if (cancelTrackUpgrade(planet, payload.trackId)) {
                console.log(`[Tick Worker] ${planet.name}: ${payload.trackId} upgrade abandoned (no refund)`);
            }
            break;
        }

        case 'ORBITAL_CONSTRUCT': {
            // payload: { planetId, structureId }
            // Charges the structure's catalog cost from faction reserves (the
            // registry entry is cost:{} because the price is per structure).
            // Orbital yards were free until 2026-09-12, which made the shipyard
            // tier ladder a pure time gate.
            const planet = world.construction.planets.get(payload.planetId);
            if (!planet) {
                recordOrderFailure(world, factionId, actionId, 'Planet not found.');
                return;
            }
            if (planet.ownerId !== factionId) {
                console.error(`[Security] Unauthorized ORBITAL build from ${factionId} on planet ${payload.planetId} (Owner: ${planet.ownerId})`);
                recordOrderFailure(world, factionId, actionId, 'Planet is not under your control.');
                return;
            }
            const def = ORBITAL_STRUCTURE_BY_ID[payload.structureId];
            if (!def) {
                recordOrderFailure(world, factionId, actionId, `Unknown orbital structure '${payload.structureId}'.`);
                return;
            }
            const unlocked = new Set<string>(world.tech.get(factionId)?.unlockedTechIds ?? []);
            // Eligibility first, so an ineligible order never touches reserves.
            const eligible = canBuildOrbital(planet, payload.structureId, unlocked);
            if (!eligible.canBuild) {
                recordOrderFailure(world, factionId, actionId, eligible.reason ?? 'Cannot build that in orbit here.');
                return;
            }
            const reserves = world.economy.factions.get(factionId)?.reserves as Record<string, number> | undefined;
            const charge = orbitalStructureCharge(def);
            const shortfall = orbitalChargeShortfall(reserves, charge);
            if (shortfall) {
                recordOrderFailure(world, factionId, actionId, `${def.name}: ${shortfall}`);
                return;
            }
            const paid: Record<string, number> = {};
            if (reserves) {
                for (const [key, amt] of Object.entries(charge)) {
                    if (reserves[key] === undefined) continue; // untracked → free, never refunded either
                    reserves[key] = (reserves[key] ?? 0) - amt;
                    paid[key] = amt;
                }
            }
            const result = startOrbitalConstruction(planet, payload.structureId, world.nowSeconds, unlocked);
            if (!result.success || !result.order) {
                // Roll back exactly what was taken.
                if (reserves) for (const [key, amt] of Object.entries(paid)) reserves[key] = (reserves[key] ?? 0) + amt;
                recordOrderFailure(world, factionId, actionId, result.error ?? 'Orbital construction failed.');
                return;
            }
            result.order.paid = paid;
            console.log(`[Tick Worker] ${def.name} laid down in orbit of ${planet.name} (slot ${result.order.slotId}) for ${Object.entries(paid).map(([k, v]) => `${v} ${k}`).join(', ') || 'nothing'}`);
            break;
        }

        case 'ORBITAL_CANCEL': {
            // payload: { planetId, slotId }
            // A cancelled build refunds exactly what it charged: nothing was
            // consumed, and a paid-for slot the player cannot get back would
            // just teach them never to cancel.
            const planet = world.construction.planets.get(payload.planetId);
            if (!planet || planet.ownerId !== factionId) return;
            const pending = planet.orbital?.buildQueue?.find((o: any) => o.slotId === payload.slotId);
            const paid = pending?.paid ?? {};
            if (cancelOrbitalConstruction(planet, payload.slotId)) {
                const reserves = world.economy.factions.get(factionId)?.reserves as Record<string, number> | undefined;
                if (reserves) {
                    for (const [key, amt] of Object.entries(paid)) {
                        if (reserves[key] === undefined) continue;
                        reserves[key] = (reserves[key] ?? 0) + (Number(amt) || 0);
                    }
                }
                console.log(`[Tick Worker] Orbital construction cancelled on ${planet.name} slot ${payload.slotId}; refunded ${Object.entries(paid).map(([k, v]) => `${v} ${k}`).join(', ') || 'nothing'}`);
            }
            break;
        }

        case 'ORBITAL_DEMOLISH': {
            // payload: { planetId, slotId }
            const planet = world.construction.planets.get(payload.planetId);
            if (!planet || planet.ownerId !== factionId) return;
            const orbital = ensureOrbitalState(planet);
            const slot = orbital.slots.find(s => s.slotId === payload.slotId);
            if (!slot || slot.state === 'empty' || slot.state === 'under_construction') return;
            const removed = slot.structureId;
            slot.structureId = null;
            slot.state = 'empty';
            slot.integrity = 100;
            slot.completesAt = null;
            console.log(`[Tick Worker] ${removed} scrapped in orbit of ${planet.name}`);
            break;
        }

        case 'PLANET_SET_LOGISTICS_PRIORITY': {
            // payload: { planetId, priority }
            const planet = world.economy.planets.get(payload.planetId);
            if (!planet) return;
            if (planet.factionId !== factionId) {
                console.error(`[Security] Unauthorized LOGISTICS priority from ${factionId} on planet ${payload.planetId} (Owner: ${planet.factionId})`);
                return;
            }
            if (!LOGISTICS_PRIORITIES.includes(payload.priority)) {
                console.error(`[Tick Worker] Unknown logistics priority '${payload.priority}' for planet ${payload.planetId}`);
                return;
            }
            planet.logisticsPriority = payload.priority;
            console.log(`[Tick Worker] Planet ${payload.planetId} logistics priority set to ${payload.priority}`);
            break;
        }

        case 'PLANET_UPGRADE_BUILDING': {
             // payload: { buildingId }
             // Find building and increment level
             console.log(`[Order] Faction ${factionId} upgrading building ${payload.buildingId}`);
             break;
        }

        case 'PLANET_REPAIR_BUILDING': {
            // payload: { buildingId } — `bldg_<tileId>` as getBuildingsForSystem
            // lists it, or a bare tileId. Used to be a log-only stub, which
            // made a sabotaged shipyard permanent now that ships need one.
            const tileId = String(payload.buildingId ?? '').replace(/^bldg_/, '');
            let target: any = null;
            for (const p of world.construction.planets.values()) {
                if ((p.tiles ?? []).some((t: any) => t.tileId === tileId)) { target = p; break; }
            }
            if (!target) {
                recordOrderFailure(world, factionId, actionId, 'That building no longer exists.');
                return;
            }
            if (target.ownerId !== factionId) {
                recordOrderFailure(world, factionId, actionId, 'You do not control that world.');
                return;
            }
            if (!repairBuilding(target, tileId, world.nowSeconds)) {
                recordOrderFailure(world, factionId, actionId, 'Only a ruined building can be repaired.');
                return;
            }
            console.log(`[Order] Faction ${factionId} repairing ${tileId} on ${target.name ?? target.id}`);
            break;
        }

        // NOTE: PLANET_RECRUIT_UNITS is handled further down. A stub case here
        // used to SHADOW the real handler (first matching case wins in a switch),
        // which made all army recruitment silently do nothing.

        case 'TECH_START_RESEARCH': {
            let techState = world.tech.get(factionId);
            if (!techState) {
                // Lazy init, mirroring app/actions/tech.ts — without it a
                // faction whose tech shard never materialized silently
                // dropped every research order.
                techState = TechEngine.initPlayerState(factionId);
                world.tech.set(factionId, techState);
            }
            if (techState) {
                try {
                    // A free slot first; failing that, one the research council
                    // filled (lib/delegation) — the player's own pick outranks
                    // an advisor's. A slot the player chose is never replaced.
                    const slot = techState.activeSlots.find((s: any) => s.status === 'empty' || s.techId === null)
                        ?? techState.activeSlots.find((s: any) => s.startedBy === 'council');
                    if (!slot) {
                        recordOrderFailure(world, factionId, actionId, 'Every research slot is busy with a project you chose.');
                        break;
                    }
                    const newState = TechEngine.assignResearch(techState, slot.slotId, payload.techId, world.nowSeconds);
                    // A council project taken over does not hand its crash on.
                    for (const s of newState.activeSlots as any[]) if (s.slotId === slot.slotId) s.crash = false;
                    world.tech.set(factionId, newState);
                    bumpMetric(world, factionId, DEED_RESEARCH_STARTED);
                } catch (e: any) {
                    console.error(`[Tick Worker] Tech start failed:`, e.message);
                    recordOrderFailure(world, factionId, actionId, `Research could not start: ${e.message}`);
                }
            }
            break;
        }

        case 'TECH_QUEUE_RESEARCH': {
            // payload: { techId, append? } — lib/tech/queue.ts. Queues the road
            // to techId (replacing the queue, or after it with append) and
            // starts what it can at once.
            let techState = world.tech.get(factionId);
            if (!techState) {
                techState = TechEngine.initPlayerState(factionId);
                world.tech.set(factionId, techState);
            }
            const path = researchPath(techState, payload.techId);
            if (path.error) {
                recordOrderFailure(world, factionId, actionId, `Could not queue research: ${path.error}`);
                break;
            }
            const kept = payload.append ? (techState.researchQueue ?? []) : [];
            const queue = [...kept, ...path.ids.filter(id => !kept.includes(id))];
            if (queue.length > MAX_QUEUE) {
                recordOrderFailure(world, factionId, actionId, `The research queue holds ${MAX_QUEUE} technologies.`);
                break;
            }
            techState.researchQueue = queue;
            for (const _ of fillSlotsFromQueue(techState, world.nowSeconds)) bumpMetric(world, factionId, DEED_RESEARCH_STARTED);
            console.log(`[Order] ${factionId} queued research toward ${payload.techId}: ${queue.length} in queue.`);
            break;
        }

        case 'TECH_DOCTRINAL_REFORM': {
            // payload: { group } — lib/tech/reform.ts. Political capital was
            // charged above; a refused reform gives it back (recordOrderFailure).
            const techState = world.tech.get(factionId);
            const result = techState ? applyReform(techState, payload.group) : { error: 'No research to reform.' };
            if (!result.plan) {
                recordOrderFailure(world, factionId, actionId, `Doctrinal reform refused: ${result.error}`);
                break;
            }
            const { plan } = result;
            for (const record of world.planetCohesion?.values() ?? []) {
                if (record.factionId === factionId) record.cohesion = Math.max(0, record.cohesion - REFORM_COHESION_SHOCK);
            }
            const lane = plan.from.tree.charAt(0).toUpperCase() + plan.from.tree.slice(1);
            chronicle.record(world, {
                type: 'doctrine_reformed',
                actorIds: [factionId],
                facts: { from: plan.from.name, lane: lane.toLowerCase(), techsLost: plan.lost.length },
            });
            fireNotification({
                id: `doctrine-reform-${factionId}-${plan.group}-${world.nowSeconds}`,
                factionId,
                category: 'research',
                priority: 'normal',
                title: 'Doctrinal reform',
                body: `${lane}: ${plan.from.name} abandoned, ${plan.lost.length} technolog${plan.lost.length === 1 ? 'y' : 'ies'} lost. The other paths are open again; ${plan.creditHours}h of research carries over to the one you choose.`,
                createdAt: new Date().toISOString(),
                read: false,
                linkToTab: 'tech',
                payload: { group: plan.group },
            });
            console.log(`[Order] ${factionId} abandoned ${plan.from.id} (${plan.lost.length} lost, ${plan.creditHours}h banked).`);
            break;
        }

        case 'TECH_CLEAR_QUEUE': {
            const techState = world.tech.get(factionId);
            if (techState) techState.researchQueue = [];
            break;
        }

        case 'TECH_CRASH_PROGRAM': {
            // payload: { techId } — lib/tech/crash-program.ts
            const slots: any[] = world.tech.get(factionId)?.activeSlots ?? [];
            const slot = slots.find(s => s.techId === payload.techId && s.status === 'researching');
            const tech = slot ? techRegistryForOrders.get(slot.techId) : undefined;
            if (!slot || !tech) {
                recordOrderFailure(world, factionId, actionId, 'That project is not being researched.');
                break;
            }
            if (slots.some(s => s.crash)) {
                recordOrderFailure(world, factionId, actionId, 'Your labs can run one crash program at a time.');
                break;
            }
            const cost = { CREDITS: crashCost(tech.researchCost, slot.ticksCompleted, slot.ticksRequired) };
            if (!chargePerUnitCost(world, factionId, cost, 1, actionId, `Crash program: ${tech.name}`)) break;
            slot.crash = true;
            console.log(`[Order] ${factionId} put ${tech.id} on a crash program (${cost.CREDITS} credits, ×${CRASH_SPEED}).`);
            break;
        }

        // Legacy id kept so older clients keep working; both routes now go
        // through the political-capital gate in the policy service.
        case 'IDEO_ENACT_POLICY':
        case 'GOV_ENACT_POLICY': {
            try {
                const result = enactPolicy(world, factionId, payload.policyId);
                if (!result.ok) {
                    recordOrderFailure(world, factionId, actionId, result.message ?? 'Policy rejected.');
                    break;
                }
                bumpMetric(world, factionId, DEED_POLICIES_PROPOSED);
                console.log(result.tabled
                    ? `[Order] ${factionId} tabled policy ${payload.policyId} before the chamber (${result.cost} political capital)`
                    : `[Order] ${factionId} enacted policy ${payload.policyId} for ${result.cost} political capital`);
            } catch (e: any) {
                console.error(`[Tick Worker] Policy enact failed:`, e.message);
                recordOrderFailure(world, factionId, actionId, 'Policy could not be enacted.');
            }
            break;
        }

        case 'GOV_LOBBY_PARTY': {
            // payload: { billId, partyId }
            const result = lobbyParty(world, factionId, payload.billId, payload.partyId);
            if (!result.ok) {
                recordOrderFailure(world, factionId, actionId, result.message ?? 'Lobbying rejected.');
                break;
            }
            console.log(`[Order] ${factionId} whipped ${payload.partyId} — projected support ${Math.round(result.projectedSupport ?? 0)}%`);
            break;
        }

        case 'GOV_DECREE_POLICY': {
            // payload: { policyId } — rule past the chamber.
            const result = decreePolicy(world, factionId, payload.policyId);
            if (!result.ok) {
                recordOrderFailure(world, factionId, actionId, result.message ?? 'Decree rejected.');
                break;
            }
            console.log(`[Order] ${factionId} decreed ${payload.policyId} for ${result.cost} political capital`);
            break;
        }

        case 'GOV_PURGE_OFFICERS': {
            const result = purgeOfficers(world, factionId);
            if (!result.ok) {
                recordOrderFailure(world, factionId, actionId, result.message ?? 'Purge rejected.');
                break;
            }
            recordPoliticalEvent(world, factionId, 'purge_officers');
            console.log(`[Order] ${factionId} purged the officer corps — coup pressure now ${Math.round(result.pressure ?? 0)}`);
            break;
        }

        case 'GOV_ANSWER_DEFIANCE': {
            // payload: { eventId, response }
            const result = answerDefiance(world, factionId, payload.eventId, payload.response);
            if (!result.ok) {
                recordOrderFailure(world, factionId, actionId, result.message ?? 'Response rejected.');
                break;
            }
            console.log(`[Order] ${factionId} answered defiance ${payload.eventId} with ${payload.response}: ${result.outcome}`);
            break;
        }

        case 'GOV_SET_DELEGATION': {
            // payload: { system, enabled } — hand a system to the advisors, or
            // take it back. Free and instant: a player must always be able to
            // leave, and to come back and find the levers still theirs.
            if (!isDelegatedSystem(payload?.system)) {
                recordOrderFailure(world, factionId, actionId, `Unknown system "${payload?.system}".`);
                break;
            }
            const enabled = payload?.enabled !== false;
            setDelegation(world, factionId, payload.system, enabled);
            console.log(`[Order] ${factionId} ${enabled ? 'delegated' : 'took back'} ${payload.system}`);
            break;
        }

        case 'ADV_RESOLVE_PROPOSAL': {
            // payload: { proposalId, decision: 'approve' | 'decline' | 'always' }
            // The veto feed (lib/delegation/advisor-proposals.ts). Approving
            // runs the proposal's own order through this same function, so it
            // pays its own price and meets its own gates; this order is free.
            const decision = payload?.decision;
            if (decision !== 'approve' && decision !== 'decline' && decision !== 'always') {
                recordOrderFailure(world, factionId, actionId, `Unknown decision "${decision}".`);
                break;
            }
            const resolved = resolveProposal(world, factionId, String(payload?.proposalId ?? ''), decision);
            if (!resolved) {
                recordOrderFailure(world, factionId, actionId, 'That proposal is no longer open.');
                break;
            }
            const { proposal } = resolved;
            console.log(`[Order] ${factionId} ${decision}d advisors' ${proposal.actionId} (${proposal.title})`);
            if (!resolved.execute) break;
            const replay = proposal.replay ? ADVISOR_REPLAYS[proposal.replay] : undefined;
            if (proposal.replay && !replay) {
                recordOrderFailure(world, factionId, actionId, `Unknown advisor recipe "${proposal.replay}".`);
                break;
            }
            if (replay) {
                if (!replay(world, factionId)) recordOrderFailure(world, factionId, proposal.actionId, 'The advisors could not carry that out after all.');
            } else {
                executeOrder(world, proposal.actionId, proposal.payload, factionId);
            }
            break;
        }

        // ── A minister's plot (lib/government/plots.ts) ───────────────────
        // Every PLOT_* order must come through a seat: the issuer the order
        // queue stamped (payload.__issuer.seatId). The ruler cannot plot
        // against themselves, and the seat must be in THIS court.
        case 'PLOT_START':
        case 'PLOT_SOUND_OUT':
        case 'PLOT_ANSWER':
        case 'PLOT_ABANDON': {
            const seatId: string | undefined = payload?.__issuer?.seatId;
            const seat = seatId ? ((world as any).seats ?? []).find((s: any) => s.id === seatId && s.factionId === factionId) : null;
            if (!seat) {
                recordOrderFailure(world, factionId, actionId, 'Only a seated minister of this court can do that.');
                break;
            }
            const result = actionId === 'PLOT_START' ? startPlot(world, factionId, seat.id, payload?.kind)
                : actionId === 'PLOT_SOUND_OUT' ? soundOut(world, factionId, seat.id, String(payload?.actorId ?? ''))
                : actionId === 'PLOT_ANSWER' ? answerInvitation(world, factionId, seat.id, String(payload?.plotId ?? ''), payload?.answer)
                : abandonPlot(world, factionId, seat.id);
            // Result or refusal, to the plotter's eyes only: lastOrderError
            // rides the economy record every poller of this faction reads,
            // and a refusal that says "plot" to the ruler is a confession.
            noteSeat(world, seat.id, result.message, result.ok);
            if (result.ok) console.log(`[Plot] ${factionId}/${seat.persona}: ${actionId} — ${result.message}`);
            break;
        }

        case 'PRESS_REACT': {
            // payload: { articleId, headline?, actionId, payload? } — a reaction
            // to a gazette story (lib/narrative/reactions.ts). The inner order
            // runs through this same function (its own gates, its own price);
            // then the chronicle records that the court answered the news.
            const inner = String(payload?.actionId ?? '');
            const innerPayload = (payload?.payload && typeof payload.payload === 'object') ? payload.payload : {};
            if (!inner || inner === 'PRESS_REACT' || !(inner in ACTION_DEFINITIONS)) {
                recordOrderFailure(world, factionId, actionId, 'That is not an answer the court can give.');
                break;
            }
            const before = world.economy?.factions?.get?.(factionId)?.lastOrderError?.id;
            executeOrder(world, inner, innerPayload, factionId);
            const after = world.economy?.factions?.get?.(factionId)?.lastOrderError;
            if (after?.id && after.id !== before && after.actionId === inner) break; // the inner order was refused: nothing to remember
            const target = typeof innerPayload.targetFactionId === 'string' ? innerPayload.targetFactionId
                : typeof innerPayload.rebelFactionId === 'string' ? innerPayload.rebelFactionId : null;
            chronicle.record(world, {
                type: 'press_reaction',
                actorIds: [factionId],
                targetIds: target ? [target] : [],
                facts: { reaction: inner, headline: typeof payload?.headline === 'string' ? payload.headline.slice(0, 140) : null, articleId: String(payload?.articleId ?? '') },
                coalesceKey: `press-reaction-${factionId}-${String(payload?.articleId ?? '')}`,
            });
            console.log(`[Press] ${factionId} answered "${payload?.headline ?? payload?.articleId}" with ${inner}`);
            break;
        }

        case 'PLOT_STRIKE': {
            const seatId: string | undefined = payload?.__issuer?.seatId;
            const seat = seatId ? ((world as any).seats ?? []).find((s: any) => s.id === seatId && s.factionId === factionId) : null;
            if (!seat) { recordOrderFailure(world, factionId, actionId, 'Only a seated minister of this court can do that.'); break; }
            const struck = strikePlot(world, factionId, seat.id);
            noteSeat(world, seat.id, struck.message, struck.ok);
            if (struck.ok) console.log(`[Crisis] ${factionId}: ${seat.persona} struck — ${struck.message}`);
            break;
        }

        // ── The crisis window (lib/government/crisis.ts) ──────────────────
        // The ruler's verbs come with no issuer seat; a seat's verbs with one.
        // Results go to the seat's private note or, for the ruler, the
        // ordinary order-failure path (the crisis itself is public).
        case 'CRISIS_SECURE':
        case 'CRISIS_ARREST':
        case 'CRISIS_SEIZE':
        case 'CRISIS_FLEE':
        case 'CRISIS_SIDE': {
            const crisis = openCrisis(world, factionId);
            if (!crisis) { recordOrderFailure(world, factionId, actionId, 'The court is not in crisis.'); break; }
            const seatId: string | undefined = payload?.__issuer?.seatId;
            const seat = seatId ? ((world as any).seats ?? []).find((s: any) => s.id === seatId && s.factionId === factionId) : null;
            if (seatId && !seat) { recordOrderFailure(world, factionId, actionId, 'You hold no seat in this court.'); break; }
            const isPlotter = !!seat && seat.id === crisis.plotterSeatId;
            let result: { ok: boolean; message: string };
            if (actionId === 'CRISIS_SECURE') {
                result = seat
                    ? (isPlotter ? secureActor(world, crisis, 'plotter', String(payload?.actorId ?? ''), seat.id) : { ok: false, message: 'Only the plotter calls in favours; pick a side instead.' })
                    : secureActor(world, crisis, 'ruler', String(payload?.actorId ?? ''));
            } else if (actionId === 'CRISIS_ARREST') {
                result = seat ? { ok: false, message: 'Only the head of state orders arrests.' } : arrestActor(world, crisis, String(payload?.actorId ?? ''));
            } else if (actionId === 'CRISIS_SEIZE') {
                result = seat ? seizeCapital(world, crisis, seat.id) : { ok: false, message: 'You already hold the capital.' };
            } else if (actionId === 'CRISIS_FLEE') {
                result = seat ? { ok: false, message: 'Only the head of state can flee to the fleet.' } : fleeToFleet(world, crisis);
            } else {
                result = seat ? chooseSide(world, crisis, seat.id, payload?.side) : { ok: false, message: 'The throne has no side to pick.' };
            }
            if (seat) noteSeat(world, seat.id, result.message, result.ok);
            else if (!result.ok) recordOrderFailure(world, factionId, actionId, result.message);
            if (result.ok) console.log(`[Crisis] ${factionId}: ${seat ? seat.persona : 'the ruler'} ${actionId} — ${result.message}`);
            break;
        }

        case 'ADV_REVOKE_ALWAYS': {
            // payload: { actionId } — the advisors ask again for this one.
            const target = String(payload?.actionId ?? '');
            if (!target) { recordOrderFailure(world, factionId, actionId, 'No action named.'); break; }
            revokeAutoApprove(world, factionId, target);
            console.log(`[Order] ${factionId} took ${target} off the advisors' standing list`);
            break;
        }

        case 'DIP_RECOGNIZE_BREAKAWAY': {
            // payload: { rebelFactionId }
            const result = recognizeBreakaway(world, factionId, payload.rebelFactionId);
            if (!result.ok) {
                recordOrderFailure(world, factionId, actionId, result.message ?? 'Recognition rejected.');
                break;
            }
            console.log(`[Order] ${result.outcome}`);
            break;
        }

        case 'DIP_GUARANTEE_BREAKAWAY': {
            // payload: { rebelFactionId }
            const result = guaranteeBreakaway(world, factionId, payload.rebelFactionId);
            if (!result.ok) {
                recordOrderFailure(world, factionId, actionId, result.message ?? 'Guarantee rejected.');
                break;
            }
            console.log(`[Order] ${result.outcome}`);
            break;
        }

        case 'GOV_GRANT_CONCESSION': {
            // payload: { crisisId, demandId }
            const result = grantConcession(world, factionId, payload.crisisId, payload.demandId);
            if (!result.ok) {
                recordOrderFailure(world, factionId, actionId, result.message ?? 'Concession rejected.');
                break;
            }
            console.log(`[Order] ${factionId} conceded ${payload.demandId}: ${result.outcome}`);
            break;
        }

        case 'GOV_SUPPRESS_SECESSION': {
            // payload: { crisisId }
            const result = suppressSecession(world, factionId, payload.crisisId);
            if (!result.ok) {
                recordOrderFailure(world, factionId, actionId, result.message ?? 'Suppression rejected.');
                break;
            }
            console.log(`[Order] ${factionId} moved against ${payload.crisisId}: ${result.outcome}`);
            break;
        }

        case 'GOV_APPOINT_MINISTER': {
            // payload: { portfolio, leaderId }
            if (!spendPoliticalCapital(world, factionId, APPOINT_MINISTER_COST, 'cabinet appointment')) {
                recordOrderFailure(world, factionId, actionId, `Appointment needs ${APPOINT_MINISTER_COST} political capital.`);
                break;
            }
            const result = appointMinister(world, factionId, payload.portfolio, payload.leaderId);
            if (!result.ok) {
                recordOrderFailure(world, factionId, actionId, result.message ?? 'Appointment rejected.');
                break;
            }
            console.log(`[Order] ${factionId} appointed ${payload.leaderId} to ${payload.portfolio}`);
            break;
        }

        case 'GOV_DISMISS_MINISTER': {
            // payload: { portfolio }
            if (!spendPoliticalCapital(world, factionId, DISMISS_MINISTER_COST, 'cabinet dismissal')) {
                recordOrderFailure(world, factionId, actionId, `Dismissal needs ${DISMISS_MINISTER_COST} political capital.`);
                break;
            }
            const sacked = getMinister(world, factionId, payload.portfolio);
            const result = dismissMinister(world, factionId, payload.portfolio);
            if (!result.ok) {
                recordOrderFailure(world, factionId, actionId, result.message ?? 'Dismissal rejected.');
                break;
            }
            console.log(`[Order] ${factionId} dismissed the ${payload.portfolio} minister`);
            // A friend's seat (lib/government/human-ministers.ts): the row goes
            // too, or the next sync would seat them again.
            if (sacked?.seatId) {
                const seatId = sacked.seatId;
                (world as any).seats = ((world as any).seats ?? []).filter((s: any) => s.id !== seatId);
                prisma.factionSeat.delete({ where: { id: seatId } }).catch((e: any) => console.warn('[Seats] could not delete seat row:', e?.message ?? e));
            }
            break;
        }

        case 'GOV_APPOINT_GOVERNOR': {
            // payload: { planetId, leaderId }
            if (!spendPoliticalCapital(world, factionId, APPOINT_GOVERNOR_COST, 'governor appointment')) {
                recordOrderFailure(world, factionId, actionId, `Appointment needs ${APPOINT_GOVERNOR_COST} political capital.`);
                break;
            }
            const result = appointGovernor(world, factionId, payload.planetId, payload.leaderId);
            if (!result.ok) {
                recordOrderFailure(world, factionId, actionId, result.message ?? 'Appointment rejected.');
                break;
            }
            console.log(`[Order] ${factionId} appointed ${payload.leaderId} governor of ${payload.planetId}`);
            break;
        }

        case 'GOV_REPEAL_POLICY': {
            try {
                const result = repealPolicy(world, factionId, payload.policyId);
                if (!result.ok) {
                    recordOrderFailure(world, factionId, actionId, result.message ?? 'Repeal rejected.');
                    break;
                }
                console.log(`[Order] ${factionId} repealed policy ${payload.policyId} for ${result.cost} political capital`);
            } catch (e: any) {
                console.error(`[Tick Worker] Policy repeal failed:`, e.message);
                recordOrderFailure(world, factionId, actionId, 'Policy could not be repealed.');
            }
            break;
        }

        case 'DIP_DECLARE_WAR': {
             // Already at war: nothing to declare. Without this, a double
             // click before the next sync (or a replayed order) re-ran the
             // whole act-of-war path and counted a second declaration on
             // both ledgers.
             if (isAtWar(world, factionId, payload.targetFactionId)) {
                 recordOrderFailure(world, factionId, actionId, 'You are already at war with that power.');
                 return;
             }
             // Public support is read BEFORE the war state lands so the rivalry
             // score still reflects the pre-war standoff ("was this justified?").
             evaluateSupportAndApply(world, factionId, 'declare_war', payload.targetFactionId);
             // Central war path: NAP auto-break (oathbreaker penalty), collapse
             // of treaties/pacts between the pair, mutual-defense allies join.
             registerActOfWar(world, factionId, payload.targetFactionId);
             // Phase 5: what an empire does reshapes what it becomes.
             recordPoliticalEvent(world, factionId, 'declare_war');
             // History: counted on the TARGET's ledger — being attacked
             // repeatedly is what teaches a defensive doctrine — and on the
             // declarer's, for the saga.
             bumpMetric(world, payload.targetFactionId, DEED_WARS_DECLARED_ON_US);
             bumpMetric(world, factionId, DEED_WARS_DECLARED);
             console.log(`[Order] Faction ${factionId} declared War on ${payload.targetFactionId}`);
             break;
        }

        case 'DIP_SEND_ENVOY': {
             // An envoy to nobody, or to yourself, used to be charged and then
             // "sent" — and now it would also count toward a first-week goal.
             const target = payload?.targetFactionId;
             if (!target || target === factionId || !world.economy.factions.has(target)) {
                 refundOrderCost(world, factionId, actionId);
                 recordOrderFailure(world, factionId, actionId, 'There is no court there to receive an envoy.');
                 break;
             }
             shiftRivalry(world, factionId, target, -15, 'envoy_received');
             bumpMetric(world, factionId, DEED_ENVOYS_SENT);
             console.log(`[Order] Faction ${factionId} sent Envoy to ${target}`);
             break;
        }

        case 'DIP_OFFER_PEACE': {
             // Peace now requires the enemy's consent — this queues an offer.
             const result = createOffer(world, factionId, { kind: 'peace_offer', toFactionId: payload.targetFactionId });
             if (!result.success) recordOrderFailure(world, factionId, actionId, result.message);
             else {
                 evaluateSupportAndApply(world, factionId, 'offer_peace', payload.targetFactionId);
                 recordPoliticalEvent(world, factionId, 'offer_peace');
                 console.log(`[Order] ${factionId} sued for peace with ${payload.targetFactionId}`);
             }
             break;
        }

        case 'DIP_RESPOND_OFFER': {
             const response = payload.response === 'accept' ? 'accept' : 'reject';
             const result = respondToOffer(world, factionId, payload.offerId, response);
             if (!result.success) recordOrderFailure(world, factionId, actionId, result.message);
             else console.log(`[Order] ${factionId} ${response}ed offer ${payload.offerId}`);
             break;
        }

        case 'DIP_WITHDRAW_OFFER': {
             const result = withdrawOffer(world, factionId, payload.offerId);
             if (!result.success) recordOrderFailure(world, factionId, actionId, result.message);
             break;
        }

        case 'DIP_BREAK_TREATY': {
             const result = breakTreaty(world, factionId, payload.treatyId);
             if (!result.success) recordOrderFailure(world, factionId, actionId, result.message);
             else {
                 evaluateSupportAndApply(world, factionId, 'break_treaty');
                 recordPoliticalEvent(world, factionId, 'break_treaty');
                 console.log(`[Order] ${factionId} broke treaty ${payload.treatyId}`);
             }
             break;
        }

        case 'DIP_LAUNCH_GAMBIT': {
             const result = launchGambit(world, factionId, {
                 kind: payload.kind,
                 targetId: payload.targetFactionId,
                 prediction: payload.prediction,
                 demandCredits: payload.demandCredits,
                 spendLeverage: payload.spendLeverage,
             });
             if (!result.success) recordOrderFailure(world, factionId, actionId, result.message);
             else {
                 const supportKind = payload.kind === 'espionage_accusation' ? 'accusation' : payload.kind;
                 evaluateSupportAndApply(world, factionId, supportKind, payload.targetFactionId);
                 console.log(`[Order] ${factionId} launched ${payload.kind} gambit vs ${payload.targetFactionId}`);
             }
             break;
        }

        case 'DIP_RESPOND_GAMBIT': {
             const result = respondToGambit(world, factionId, payload.gambitId, payload.response);
             if (!result.success) recordOrderFailure(world, factionId, actionId, result.message);
             break;
        }

        case 'DIP_IMPOSE_SANCTIONS': {
             const result = imposeSanctions(world, factionId, payload.targetFactionId);
             if (!result.success) recordOrderFailure(world, factionId, actionId, result.message);
             else {
                 evaluateSupportAndApply(world, factionId, 'sanctions', payload.targetFactionId);
                 console.log(`[Order] ${factionId} imposed sanctions on ${payload.targetFactionId}`);
             }
             break;
        }

        case 'DIP_LIFT_SANCTIONS': {
             const result = liftSanctions(world, factionId, payload.targetFactionId);
             if (!result.success) recordOrderFailure(world, factionId, actionId, result.message);
             else console.log(`[Order] ${factionId} lifted sanctions on ${payload.targetFactionId}`);
             break;
        }

        case 'DIP_MAKE_PROMISE': {
             const result = makePromise(world, factionId, {
                 kind: payload.kind,
                 beneficiaryId: payload.targetFactionId,
                 amount: payload.amount,
                 durationSeconds: payload.durationHours ? payload.durationHours * 3600 : undefined,
             });
             if (!result.success) recordOrderFailure(world, factionId, actionId, result.message);
             else console.log(`[Order] ${factionId} promised ${payload.kind} to ${payload.targetFactionId}`);
             break;
        }

        case 'DIP_FULFILL_PROMISE': {
             const result = fulfillPromise(world, factionId, payload.promiseId);
             if (!result.success) recordOrderFailure(world, factionId, actionId, result.message);
             else console.log(`[Order] ${factionId}: ${result.message}`);
             break;
        }

        case 'DIP_INTERVENE': {
             const result = intervene(world, factionId, payload.windowId, payload.stance);
             if (!result.success) recordOrderFailure(world, factionId, actionId, result.message);
             else console.log(`[Order] ${factionId} intervened (${payload.stance}) in ${payload.windowId}`);
             break;
        }

        case 'DIP_PLANT_RUMOR': {
             const result = plantRumor(world, factionId, payload.targetFactionId);
             if (!result.success) recordOrderFailure(world, factionId, actionId, result.message);
             else console.log(`[Order] ${factionId} planted a rumor about ${payload.targetFactionId}`);
             break;
        }

        case 'LEADER_RECRUIT': {
              LeadershipService.recruitLeader(world, payload.leaderId, factionId);
              break;
        }

        case 'LEADER_ASSIGN': {
              const leader = world.leadership.leaders.get(payload.leaderId);
              if (leader && leader.factionId === factionId) {
                  LeadershipService.assignLeader(world, payload.leaderId, payload.assignmentId);
              } else {
                  console.error(`[Security] Unauthorized LEADER_ASSIGN from ${factionId} on leader belonging to ${leader?.factionId}`);
              }
              break;
        }

        case 'SHIP_DESIGN_SAVE': {
            // Validation (hull, slots, energy budget, tech gates, ownership,
            // registry cap) lives in lib/combat/ship-design-service.ts. The
            // payload's factionId is ignored: the order's is authoritative.
            const saved = saveShipDesign(world, factionId, payload?.design, world.nowSeconds);
            if (!saved.ok) {
                recordOrderFailure(world, factionId, actionId, saved.reason);
                return;
            }
            console.log(`[Tick Worker] ${factionId} filed ship design "${saved.design.name}" (${saved.design.id}).`);
            break;
        }

        case 'SHIP_DESIGN_DELETE': {
            const removed = deleteShipDesign(world, factionId, payload?.designId);
            if (!removed.ok) {
                recordOrderFailure(world, factionId, actionId, removed.reason);
                return;
            }
            console.log(`[Tick Worker] ${factionId} retired ship design ${payload.designId}.`);
            break;
        }

        case 'ESP_LAUNCH_CATALOG_OP': {
            // The player's launch path used to be the legacy three-domain
            // launchOperation: no Intel cost, no network-stage gate, no
            // capacity. Players now run the same catalog the AI does, and
            // launchCatalogOperation checks and charges everything itself
            // (the registry cost is empty), so a refusal needs no refund.
            const espResult = launchCatalogOperation(
                factionId,
                String(payload.targetFactionId ?? ''),
                String(payload.targetRegionId ?? ''),
                String(payload.definitionId ?? ''),
                world,
                payload.agentId ? String(payload.agentId) : null,
                // A frame, for operations built for one (validated in the launcher).
                { falseFlagFactionId: payload.falseFlagFactionId ? String(payload.falseFlagFactionId) : null }
            );
            if (!espResult.success) {
                recordOrderFailure(world, factionId, actionId, espResult.message);
                break;
            }
            bumpMetric(world, factionId, DEED_OPS_LAUNCHED);
            console.log(`[Tick Worker] ${factionId}: ${espResult.message}`);
            break;
        }

        case 'CAMPAIGN_SKIP': {
            skipCampaign(world, factionId);
            console.log(`[Goals] ${factionId} skipped the campaign.`);
            break;
        }

        case 'REB_CRACKDOWN': {
            const planetId = String(payload?.planetId ?? '');
            const blocked = crackdownBlocker(world, factionId, planetId);
            if (blocked) {
                recordOrderFailure(world, factionId, actionId, blocked);
                return;
            }
            // An act of state: political capital, charged only once it can go ahead.
            if (!spendPoliticalCapital(world, factionId, CRACKDOWN_CAPITAL, 'a security crackdown')) {
                const held = Math.floor(getGovernment(world, factionId)?.politicalCapital ?? 0);
                recordOrderFailure(world, factionId, actionId, `A crackdown needs ${CRACKDOWN_CAPITAL} political capital; the government holds ${held}.`);
                return;
            }
            const result = crackdownWithPrisoners(world, factionId, planetId);
            console.log(`[Tick Worker] ${factionId} REB_CRACKDOWN: ${result.message}`);
            break;
        }

        case 'REB_SPONSOR_CELL': {
            const result = sponsorCell(world, factionId, String(payload?.cellId ?? ''), {
                armed: payload?.armed === true,
                cutout: payload?.cutout === true,
                agentId: payload?.agentId ? String(payload.agentId) : null,
            });
            if (!result.ok) {
                recordOrderFailure(world, factionId, actionId, result.message);
                return;
            }
            console.log(`[Tick Worker] ${factionId} REB_SPONSOR_CELL: ${result.message}`);
            break;
        }

        // Item 13d: a person leading a cell from hiding.
        case 'REB_CELL_ACT':
        case 'REB_CELL_LIE_LOW':
        case 'REB_CELL_REFUSE_SPONSOR':
        case 'REB_CELL_DECLARE': {
            const result = actionId === 'REB_CELL_ACT' ? orderCellAct(world, factionId, String(payload?.act ?? ''))
                : actionId === 'REB_CELL_LIE_LOW' ? setLyingLow(world, factionId, payload?.on === true)
                : actionId === 'REB_CELL_REFUSE_SPONSOR' ? refuseSponsor(world, factionId, String(payload?.sponsorshipId ?? ''))
                : declareMovement(world, factionId);
            if (!result.ok) {
                recordOrderFailure(world, factionId, actionId, result.message);
                return;
            }
            console.log(`[Tick Worker] ${factionId} ${actionId}: ${result.message}`);
            break;
        }

        // Item 14b: a fallen empire's crew plays a job.
        case 'REB_JOB_START':
        case 'REB_JOB_CHOOSE':
        case 'REB_JOB_PLAN':
        case 'REB_JOB_RECON':
        case 'REB_JOB_GEAR': {
            const result = actionId === 'REB_JOB_START' ? orderJobStart(world, factionId, payload?.jobId, payload?.crewIds)
                : actionId === 'REB_JOB_CHOOSE' ? orderJobChoice(world, factionId, payload?.choiceId)
                : actionId === 'REB_JOB_PLAN' ? orderPlan(world, factionId, payload)
                : actionId === 'REB_JOB_RECON' ? orderRecon(world, factionId, payload?.companionId)
                : orderGear(world, factionId, payload?.gearId);
            if (!result.ok) {
                recordOrderFailure(world, factionId, actionId, result.message);
                return;
            }
            console.log(`[Tick Worker] ${factionId} ${actionId}: ${result.message}`);
            break;
        }

        // Item 14f: fellow exiles, and sanctuary.
        case 'REB_CREW_JOIN':
        case 'REB_CREW_LEAVE':
        case 'REB_JOB_COMMIT':
        case 'REB_SANCTUARY_ASK':
        case 'REB_SANCTUARY_LEAVE':
        case 'REB_SANCTUARY_ANSWER':
        case 'REB_SANCTUARY_DEMAND': {
            const result = actionId === 'REB_CREW_JOIN' ? orderCrewJoin(world, factionId, payload?.cellId)
                : actionId === 'REB_CREW_LEAVE' ? orderCrewLeave(world, factionId, payload?.cellId)
                : actionId === 'REB_JOB_COMMIT' ? orderJobCommit(world, factionId, payload?.leadCellId)
                : actionId === 'REB_SANCTUARY_ASK' ? orderSanctuaryAsk(world, factionId, payload?.factionId)
                : actionId === 'REB_SANCTUARY_LEAVE' ? orderSanctuaryLeave(world, factionId)
                : actionId === 'REB_SANCTUARY_ANSWER' ? answerSanctuaryOrder(world, factionId, payload?.sanctuaryId, payload?.answer)
                : demandHandoverOrder(world, factionId, payload?.sanctuaryId);
            if (!result.ok) {
                recordOrderFailure(world, factionId, actionId, result.message);
                return;
            }
            console.log(`[Tick Worker] ${factionId} ${actionId}: ${result.message}`);
            break;
        }

        case 'REB_CUT_SPONSORSHIP': {
            const result = cutCellSponsorship(world, factionId, String(payload?.sponsorshipId ?? ''));
            if (!result.ok) {
                recordOrderFailure(world, factionId, actionId, result.message);
                return;
            }
            console.log(`[Tick Worker] ${factionId} REB_CUT_SPONSORSHIP: ${result.message}`);
            break;
        }

        case 'ESP_PURSUE_LEAD': {
            // Intel is charged inside pursueLead, after every check passes.
            const result = pursueLead(
                world, factionId,
                String(payload?.caseId ?? ''),
                String(payload?.lead ?? ''),
                payload?.targetFactionId ? String(payload.targetFactionId) : null
            );
            if (!result.ok) {
                recordOrderFailure(world, factionId, actionId, result.message);
                return;
            }
            console.log(`[Tick Worker] ${factionId} ESP_PURSUE_LEAD: ${result.message}`);
            break;
        }

        case 'ESP_FILE_ACCUSATION':
        case 'ESP_LEAK_CASE': {
            const caseId = String(payload?.caseId ?? '');
            const suspectId = String(payload?.suspectId ?? '');
            const result = actionId === 'ESP_FILE_ACCUSATION'
                ? fileAccusation(world, factionId, caseId, suspectId, typeof payload?.motive === 'string' ? payload.motive.slice(0, 80) : null)
                : leakCase(world, factionId, caseId, suspectId);
            if (!result.ok) {
                recordOrderFailure(world, factionId, actionId, result.message);
                return;
            }
            fireNotification({
                id: `case-${actionId}-${caseId}`,
                factionId,
                category: 'espionage',
                priority: 'normal',
                title: actionId === 'ESP_LEAK_CASE' ? 'CASE LEAKED'
                    : (result as any).verdict === 'correct' ? 'ACCUSATION PROVED' : 'ACCUSATION FAILED',
                body: result.message,
                createdAt: new Date(world.nowSeconds * 1000).toISOString(),
                read: false,
                linkToTab: 'intelligence',
            });
            console.log(`[Tick Worker] ${factionId} ${actionId}: ${result.message}`);
            break;
        }

        case 'ESP_SET_COUNTERINTEL': {
            // Settings only; tickCounterIntel charges the upkeep each hour.
            const plan = validateCounterIntelPlan(world, factionId, payload ?? {});
            if (!plan.ok) {
                recordOrderFailure(world, factionId, actionId, plan.message);
                return;
            }
            setCounterIntelPlan(world, factionId, plan.budget, plan.regional);
            console.log(`[Tick Worker] ${factionId} counter-intelligence: budget ${plan.budget}, ${Object.keys(plan.regional).length} systems covered`);
            break;
        }

        case 'ESP_ASSIGN_AGENT': {
            // Used to fail silently (and keep the deployment fee) when the
            // agent was busy or not ours.
            const agent = world.espionage.agents.get(payload.agentId);
            if (!agent || agent.ownerFactionId !== factionId) {
                recordOrderFailure(world, factionId, actionId, 'That agent does not answer to you.');
                refundOrderCost(world, factionId, actionId);
                return;
            }
            const deployed = deployAgent(agent, String(payload.systemId ?? ''), world);
            if (!deployed.ok) {
                recordOrderFailure(world, factionId, actionId, deployed.message);
                refundOrderCost(world, factionId, actionId);
                return;
            }
            console.log(`[Tick Worker] Deployed Agent ${agent.codename} to ${payload.systemId}`);
            break;
        }

        case 'ESP_RECRUIT_AGENT': {
            const candidate = payload.candidate;
            if (!candidate?.id || !isValidRecruitTraitList(candidate.traitIds)) {
                recordOrderFailure(world, factionId, actionId, 'Malformed recruit candidate.');
                return;
            }
            // The candidate travels through the client, so its price is
            // recomputed from its traits here. Trusting the figure it carried
            // let a forged order hire a Veteran for nothing.
            const reserves = world.economy?.factions?.get?.(factionId)?.reserves;
            // Species: our own unless the candidate is a known other species, in
            // which case they are foreign and cost more. Anything else is ours.
            const ownSpecies = (world.economy?.factions?.get?.(factionId) as any)?.civilizationId ?? null;
            candidate.species = isKnownSpecies(candidate.species) ? candidate.species : ownSpecies;
            const foreign = !!candidate.species && candidate.species !== ownSpecies;
            candidate.foreign = foreign;
            const cost = recruitCostForTraits(candidate.traitIds, foreign);
            candidate.recruitmentCost = cost;
            candidate.name = String(candidate.name ?? 'Unknown').slice(0, 40);
            candidate.codename = String(candidate.codename ?? 'Agent').slice(0, 24);
            if (reserves && (reserves.CREDITS ?? 0) < cost) {
                recordOrderFailure(world, factionId, actionId, `Recruiting ${candidate.codename} costs ${cost} credits.`);
                return;
            }
            if (reserves) reserves.CREDITS = (reserves.CREDITS ?? 0) - cost;
            const agent = recruitAgent(candidate, factionId, world.nowSeconds, world);
            bumpMetric(world, factionId, DEED_AGENTS_RECRUITED);
            console.log(`[Tick Worker] Recruited Agent ${agent.codename} for ${factionId}`);
            break;
        }

        case 'ESP_RECALL_AGENT': {
            const agent = world.espionage.agents.get(payload.agentId);
            if (!agent || agent.ownerFactionId !== factionId) {
                recordOrderFailure(world, factionId, actionId, 'That agent does not answer to you.');
                return;
            }
            if (agent.status !== 'deployed') {
                recordOrderFailure(world, factionId, actionId, `${agent.codename} is not in the field.`);
                return;
            }
            recallAgent(agent, world);
            console.log(`[Tick Worker] Recalled Agent ${agent.codename} for ${factionId}`);
            break;
        }

        case 'ESP_SEIZE_OPPORTUNITY': {
            const result = seizeOpportunity(factionId, payload.opportunityId, world);
            if (!result.success) {
                recordOrderFailure(world, factionId, actionId, result.message);
                return;
            }
            console.log(`[Tick Worker] ${factionId}: ${result.message}`);
            break;
        }

        case 'PLANET_RECRUIT_UNITS': {
            const planet = world.construction.planets.get(payload.planetId);
            if (!planet) return;
            
            // Military facility check (Simplified requirement for Phase 16).
            // Basic troops (INFANTRY, MILITIA) can always be raised — fresh
            // colonies have no barracks, and blocking their only recruitment
            // option made the button feel broken. Specialized units still
            // require a military facility.
            const BASIC_UNITS = ['MILITIA', 'INFANTRY'];
            const hasMilitaryFacility = planet.tiles.some((t: any) =>
                (t.buildingId === 'barracks' || t.buildingId === 'tank_foundry' || t.buildingId === 'military_academy')
                && t.constructionState === 'active'
            );

            if (!hasMilitaryFacility && !BASIC_UNITS.includes(payload.unitType)) {
                refundOrderCost(world, factionId, actionId);
                recordOrderFailure(world, factionId, actionId,
                    `Recruiting ${String(payload.unitType).replace(/_/g, ' ')} on ${planet.name ?? payload.planetId} needs an active Barracks, Tank Foundry or Military Academy.`);
                return;
            }

            // New troops wait in the garrison, which holds what the world's
            // military buildings can keep ready (lib/military/reserve.ts).
            {
                const refusal = capacityRefusal('troops', planet.name ?? payload.planetId,
                    troopsHeld(planet, world.combat?.recruitmentJobs ?? []), troopCapacity(planet), Number(payload.count) || 0);
                if (refusal) {
                    refundOrderCost(world, factionId, actionId);
                    recordOrderFailure(world, factionId, actionId, refusal);
                    return;
                }
            }

            // Elders are not queued like armour. One at a time, capped by a live
            // census of every titan the empire is fielding, and hand-charged —
            // chargeOrderCost reads the action's static cost and cannot see the
            // payload, so it has no way to price this differently from militia.
            //
            // The ownership check is Elder-only on purpose: this handler has
            // never had one, and quietly tightening it for all unit types is a
            // separate change from adding a unit.
            let recruitCount = payload.count;
            if (payload.unitType === ELDER_UNIT_TYPE) {
                if (planet.ownerId !== factionId) {
                    recordOrderFailure(world, factionId, actionId, 'An Elder can only be raised on your own world.');
                    return;
                }
                const verdict = canRaiseElder(world, factionId, payload.count);
                if (!verdict.ok) {
                    recordOrderFailure(world, factionId, actionId, verdict.reason ?? 'The flame refuses.');
                    return;
                }
                chargeElder(world, factionId, verdict.granted);
                recruitCount = verdict.granted;
                console.log(
                    `[Order] ${factionId} raising ${verdict.granted} Elder on ${payload.planetId} ` +
                    `(${verdict.living} already walking, cap ${verdict.living + verdict.granted} in use)`
                );
            }

            // Config-priced units charge here, scaled by count (the registry
            // cost is static and payload-blind). Elders skip this: they were
            // hand-charged above. Anything the config does not know is
            // refused — an unknown type used to price at {} and recruit free.
            let groundUnitType: string = payload.unitType;
            if (payload.unitType !== ELDER_UNIT_TYPE) {
                const resolved = resolveRecruitSpec(world, factionId, payload, 'ground');
                if (!resolved.ok) {
                    recordOrderFailure(world, factionId, actionId, resolved.reason);
                    return;
                }
                groundUnitType = resolved.spec.unitType;
                if (!chargePerUnitCost(world, factionId, resolved.spec.cost, recruitCount, actionId, groundUnitType)) {
                    return;
                }
            }

            const job = RecruitmentService.createJob(
                payload.planetId,
                factionId,
                groundUnitType as GroundUnitType,
                recruitCount,
                world.nowSeconds
            );
            {
                const speed = campBuildSpeed(world.construction.planets.get(payload.planetId));
                if (speed > 1) job.completesAt = job.startedAt + (job.completesAt - job.startedAt) / speed;
            }
            if (!world.combat) world.combat = {};
            if (!world.combat.recruitmentJobs) world.combat.recruitmentJobs = [];
            world.combat.recruitmentJobs.push(job);
            console.log(`[Order] Faction ${factionId} recruiting ${payload.count}x ${payload.unitType} on ${payload.planetId}`);
            break;
        }

        case 'ESP_INFILTRATE_NETWORK': {
             const networkId = `net-${factionId}-${payload.targetId}`;
             if (!world.espionage.intelNetworks) world.espionage.intelNetworks = new Map();
             world.espionage.intelNetworks.set(networkId, {
                 id: networkId,
                 ownerFactionId: factionId,
                 targetFactionId: payload.targetId,
                 intelLevel: 10,
                 networkStrength: 1.0,
                 isDetected: false
             });
             // Retargeting this at a BAND is what the counter-piracy design
             // means by "plant spies inside pirate networks": it turns a base
             // you have merely located into one you are inside. Nothing wrote
             // compromisedByFactionId before, so the whole capability — the
             // sponsor-evidence leak, the +familiarity in the intel view, and
             // half of rollupStatus's coverage — was unreachable.
             const infiltrated = ensurePiracyState(world).organizations.get(payload.targetId);
             if (infiltrated) {
                 const reachable = infiltrated.baseIds
                     .map(id => ensurePiracyState(world).bases.get(id))
                     .filter((b): b is NonNullable<typeof b> =>
                         !!b && b.knownToFactionIds.includes(factionId) && !b.compromisedByFactionId);
                 const target = reachable.sort((a, b) => a.concealment - b.concealment)[0];
                 if (target) {
                     target.compromisedByFactionId = factionId;
                     console.log(`[Order] ${factionId} turned somebody inside ${infiltrated.name}'s ${target.kind}`);
                 }
             }
             console.log(`[Order] Faction ${factionId} infiltrated network of ${payload.targetId}`);
             break;
        }

        case 'ESP_SABOTAGE_FACILITY': {
             // In a full impl, damage building state. For now, log.
             console.log(`[Order] Faction ${factionId} sabotaged building ${payload.targetBuildingId}`);
             break;
        }

        case 'ESP_STEAL_TECHNOLOGY': {
             // Was a console.log stub. Theft now yields a blueprint fragment
             // whose quality scales with how deeply the target is infiltrated —
             // a matured network is the prerequisite, not a nice-to-have.
             const targetId = payload.targetFactionId;
             const targetTech = world.tech?.get?.(targetId);
             if (!targetId || !targetTech) {
                 recordOrderFailure(world, factionId, actionId, 'No such faction to steal from.');
                 break;
             }

             const actorIntel = world.espionage?.factionIntel?.get?.(factionId);
             const infiltration = actorIntel?.infiltrationLevels?.[targetId] ?? 0;
             const stage = stageForInfiltration(infiltration);
             if (infiltration < STEAL_MIN_INFILTRATION) {
                 recordOrderFailure(world, factionId, actionId,
                     `Our network inside ${targetId} is too shallow for document theft (${Math.round(infiltration)}% — needs ${STEAL_MIN_INFILTRATION}%).`);
                 break;
             }

             // What they know that we do not. A named techId is a targeted
             // theft; otherwise take their most recent unlock, which is what an
             // active network would actually be positioned to see.
             const ourTech = world.tech.get(factionId);
             const known = new Set<string>(ourTech?.unlockedTechIds ?? []);
             const candidates = (targetTech.unlockedTechIds ?? []).filter((id: string) => !known.has(id));
             if (candidates.length === 0) {
                 recordOrderFailure(world, factionId, actionId, 'They hold no technology we lack.');
                 break;
             }
             const wanted = payload.techId && candidates.includes(payload.techId)
                 ? payload.techId
                 : candidates[candidates.length - 1];

             const stageIndex = ['none', 'recon_cell', 'embedded_network', 'deep_assets', 'shadow_government'].indexOf(stage);
             const fidelity = 0.25 + 0.15 * Math.max(0, stageIndex - 1);
             const merged = addBlueprint(ourTech!, {
                 techId: wanted,
                 sourceFactionId: targetId,
                 channel: 'espionage',
                 fidelity,
                 tick: world.nowSeconds,
             });

             // Theft is noticed by the people it is done to. Their
             // counter-intelligence doctrine feeds on our activity.
             bumpMetric(world, targetId, 'esp.opsDetectedAgainstUs');
             console.log(`[Order] ${factionId} stole ${wanted} from ${targetId} at ${Math.round(fidelity * 100)}% fidelity (now ${Math.round((merged?.fidelity ?? 0) * 100)}%)`);
             break;
        }

        case 'TECH_ASSIMILATE_BLUEPRINT': {
             // Mirrors TECH_START_RESEARCH, but copies rather than derives:
             // prerequisites are waived and the cost is a fraction of the
             // original, scaled by fidelity and by how common the tech already is.
             const techState = world.tech.get(factionId);
             if (!techState) {
                 recordOrderFailure(world, factionId, actionId, 'This faction has no research programme.');
                 break;
             }

             const blueprint = findBlueprintById(techState, payload.blueprintId)
                 ?? (payload.techId ? getBlueprint(techState, payload.techId) : undefined);
             const viable = canAssimilate(blueprint);
             if (!viable.ok) {
                 recordOrderFailure(world, factionId, actionId, viable.reason!);
                 break;
             }

             const def = techRegistryForOrders.get(blueprint!.techId);
             if (!def) {
                 recordOrderFailure(world, factionId, actionId, 'That blueprint describes no known technology.');
                 break;
             }
             if (techState.unlockedTechIds?.includes(def.id)) {
                 recordOrderFailure(world, factionId, actionId, 'We already hold this technology.');
                 break;
             }
             if (techState.lockedTechIds?.includes(def.id)) {
                 recordOrderFailure(world, factionId, actionId, 'A doctrine we have already committed to excludes this technology.');
                 break;
             }

             const slot = techState.activeSlots?.find((s: any) =>
                 (payload.slotId ? s.slotId === payload.slotId : true) &&
                 (s.status === 'empty' || s.techId === null));
             if (!slot) {
                 recordOrderFailure(world, factionId, actionId, 'No research slot is free.');
                 break;
             }

             slot.techId = def.id;
             slot.status = 'researching';
             slot.startTime = world.nowSeconds;
             slot.progressHours = 0;
             slot.ticksCompleted = 0;
             slot.ticksRequired = assimilationTicks(world, blueprint!, def);
             // Completion runs through the normal research path, so mark the
             // tech so step4_research knows to unlock it with adaptation debt.
             if (!techState.assimilating) techState.assimilating = [];
             if (!techState.assimilating.includes(def.id)) techState.assimilating.push(def.id);

             console.log(`[Order] ${factionId} began assimilating ${def.id} (${slot.ticksRequired} ticks, ${Math.round(blueprint!.fidelity * 100)}% fidelity)`);
             break;
        }

        case 'ESP_INCITE_UNREST': {
             const planet = world.construction.planets.get(payload.targetPlanetId);
             if (planet) {
                 planet.unrest = Math.min(100, (planet.unrest || 0) + 20);
                 console.log(`[Order] Faction ${factionId} incited unrest on ${planet.name}`);
             }
             break;
        }

        // ── Pirate system ────────────────────────────────────────────────────
        // Empire-side instruments: buy a band's silence, buy its violence, or
        // buy from its markets. See docs/pirate-system/index.md §1.

        case 'PIR_SPONSOR_ORG': {
            const org = ensurePiracyState(world).organizations.get(payload.organizationId);
            if (!org) break;
            const sponsorship = openSponsorship(world, org, factionId, {
                targetFactionId: payload.targetFactionId ?? null,
                intensity: payload.intensity,
                fundingPerHour: payload.fundingPerHour,
                supplies: payload.supplies,
                covert: payload.covert ?? true,
            });
            console.log(`[Order] ${factionId} ${sponsorship ? 'funds' : 'failed to fund'} ${payload.organizationId}`);
            break;
        }

        case 'PIR_SET_OPERATION': {
            const ok = setOperation(world, payload.sponsorshipId, payload.intensity, payload.targetFactionId ?? null);
            console.log(`[Order] ${factionId} set operation ${payload.intensity}: ${ok}`);
            break;
        }

        case 'PIR_CUT_SPONSORSHIP': {
            cutSponsorship(world, payload.sponsorshipId);
            console.log(`[Order] ${factionId} cut sponsorship ${payload.sponsorshipId}`);
            break;
        }

        case 'PIR_ISSUE_MARQUE': {
            const org = ensurePiracyState(world).organizations.get(payload.organizationId);
            if (!org) break;
            const marque = issueMarque(world, org, factionId, payload.targetFactionId);
            console.log(`[Order] ${factionId} marque for ${org.name}: ${marque ? 'issued' : 'refused (no war)'}`);
            break;
        }

        case 'PIR_REVOKE_MARQUE': {
            revokeMarque(world, payload.sponsorshipId);
            break;
        }

        case 'PIR_NEGOTIATE': {
            const org = ensurePiracyState(world).organizations.get(payload.organizationId);
            if (!org) break;
            const result = negotiate(world, org, factionId, {
                kind: payload.agreementKind,
                paymentPerHour: payload.paymentPerHour,
                secret: payload.secret,
            });
            console.log(
                `[Order] ${factionId} ${payload.agreementKind} with ${org.name}: `
                + (result.accepted ? 'agreed' : `refused (${result.reason})`)
            );
            break;
        }

        case 'PIR_BACK_SUCCESSOR': {
            const org = ensurePiracyState(world).organizations.get(payload.organizationId);
            if (!org) break;
            backSuccessor(world, org, factionId, payload.candidateDoctrine);
            break;
        }

        case 'PIR_PAY_PROTECTION': {
            const org = ensurePiracyState(world).organizations.get(payload.organizationId);
            if (!org) break;
            signProtectionContract(world, org, factionId, 'faction', payload.routeIds ?? [], {
                exclusiveDefence: payload.exclusiveDefence,
                secret: payload.secret,
                feePerHour: payload.feePerHour,
            });
            break;
        }

        case 'PIR_BLACKMARKET_BUY': {
            const result = buyFromBlackMarket(world, payload.marketId, factionId, payload.resource, payload.units);
            console.log(
                `[Order] ${factionId} black-market buy: ${result.ok ? `${result.unitsBought} units` : result.reason}`
                + (result.traced ? ' (traced)' : '')
            );
            break;
        }

        case 'PIR_BLACKMARKET_SELL': {
            sellToBlackMarket(world, payload.marketId, factionId, payload.resource, payload.units);
            break;
        }

        case 'PIR_BUY_INTEL': {
            const org = ensurePiracyState(world).organizations.get(payload.organizationId);
            if (!org) break;
            const sale = sellIntel(world, org, factionId, payload.aboutFactionId, payload.domain ?? 'military');
            console.log(`[Order] ${factionId} bought intel from ${org.name}: ${sale.ok ? sale.reportId : sale.reason}`);
            break;
        }

        // ── Pirate-player orders ─────────────────────────────────────────────
        // Only authoritative over a band the ordering faction actually IS.

        case 'PIR_SET_POSTURE': {
            const org = playedOrganization(world, factionId);
            const route = world.economy.tradeRoutes?.get(payload.routeId);
            if (!org || !route) break;
            // Postures are chosen per camp each tick; the player's choice is a
            // standing instruction the raid pass honours.
            org.posturePreference = { ...(org.posturePreference ?? {}), [route.id]: payload.posture };
            break;
        }

        case 'PIR_ASSIGN_RAID': {
            const org = playedOrganization(world, factionId);
            if (!org) break;
            // Assigning a raid is sending the ships: the raid pass resolves
            // whatever is camped on a lane when the trade tick comes round.
            for (const fleetId of payload.fleetIds ?? []) {
                const fleet = world.movement.fleets.get(fleetId);
                if (!fleet || fleet.organizationId !== org.id) continue;
                const updated = issueMoveOrder(fleet, payload.targetSystemId, 'hyperlane', world.movement);
                world.movement.fleets.set(fleetId, updated);
            }
            if (payload.raidType) org.preferredRaidType = payload.raidType;
            break;
        }

        case 'PIR_ESTABLISH_BASE': {
            const org = playedOrganization(world, factionId);
            if (!org) break;
            const base = establishBase(world, org, payload.kind, payload.systemId);
            console.log(`[Order] ${org.name} base at ${payload.systemId}: ${base ? base.kind : 'refused'}`);
            break;
        }

        case 'PIR_SET_RACKET': {
            const org = playedOrganization(world, factionId);
            if (!org) break;
            signProtectionContract(world, org, payload.payerId, payload.payerKind ?? 'faction',
                payload.routeIds ?? [], {
                    exclusiveDefence: payload.exclusiveDefence,
                    secret: payload.secret,
                    feePerHour: payload.feePerHour,
                });
            break;
        }

        case 'PIR_SPLIT_LOOT': {
            const org = playedOrganization(world, factionId);
            if (!org) break;
            // Loyalty is bought with the same loot that buys expansion.
            const share = Math.max(0, Math.min(1, payload.crewShare ?? 0));
            const paid = org.treasury * share;
            org.treasury -= paid;
            org.crewLoyalty = Math.min(100, org.crewLoyalty + share * 20);
            console.log(`[Order] ${org.name} splits ${Math.round(paid)}cr among the crews`);
            break;
        }

        case 'PIR_ACCEPT_MARQUE':
        case 'PIR_REFUSE_MARQUE': {
            const org = playedOrganization(world, factionId);
            if (!org) break;
            if (actionId === 'PIR_REFUSE_MARQUE') {
                cutSponsorship(world, payload.sponsorshipId);
            }
            break;
        }

        case 'PIR_LEGITIMIZE': {
            const org = playedOrganization(world, factionId);
            if (!org) break;
            const gate = canLegitimize(world, org);
            if (!gate.ok) {
                console.log(`[Order] ${org.name} cannot go straight: ${gate.reason}`);
                break;
            }
            const result = legitimize(world, org);
            console.log(`[Order] ${org.name} is now ${result?.factionId}`);
            break;
        }

        case 'PIR_POST_BOUNTY': {
            const bounty = postBounty(world, factionId, {
                organizationId: payload.targetOrgId,
                leaderId: payload.targetLeaderId,
                baseId: payload.targetBaseId,
            }, payload.credits ?? 0);
            console.log(`[Order] ${factionId} bounty: ${bounty ? bounty.id : 'refused'}`);
            break;
        }

        case 'PIR_OFFER_AMNESTY': {
            const org = ensurePiracyState(world).organizations.get(payload.organizationId);
            if (!org) break;
            const result = offerAmnesty(world, org, factionId);
            console.log(
                `[Order] ${factionId} amnesty to ${org.name}: `
                + (result.accepted ? `${result.wings.join(', ')} came in` : 'refused')
            );
            break;
        }

        case 'PIR_DISPOSE_CREW': {
            disposeCapture(world, payload.captureId, payload.disposition);
            console.log(`[Order] ${factionId} disposed capture ${payload.captureId}: ${payload.disposition}`);
            break;
        }

        case 'PIR_CUSTOMS_ENFORCE': {
            const caught = enforceCustoms(world, factionId, payload.systemId, payload.level ?? 1);
            console.log(`[Order] ${factionId} customs at ${payload.systemId}: ${caught.length} seizure(s)`);
            break;
        }

        case 'PRESS_SUPPRESS_STORY': {
            if (world.press) {
                const pub = world.press.publishedStories.find((p: any) => p.storyId === payload.storyId);
                if (pub) {
                    pub.viralFactor = Math.max(0, pub.viralFactor - 0.5); // Suppress propagation speed
                    recordPoliticalEvent(world, factionId, 'suppress_press');
                    console.log(`[Tick Worker] Suppressed Story ${payload.storyId} by ${factionId}`);
                }
            }
            break;
        }

        case 'PRESS_INFLUENCE_NARRATIVE': {
            if (world.press) {
                const pub = world.press.publishedStories.find((p: any) => p.storyId === payload.storyId);
                if (pub) {
                    pub.viralFactor = Math.min(2.0, pub.viralFactor + 0.5); // Accelerate propagation
                    console.log(`[Tick Worker] Influenced Narrative ${payload.storyId} by ${factionId}`);
                }
            }
            break;
        }

        case 'PRESS_RESOLVE_CRISIS': {
            // payload: { crisisId, choice }
            const press = ensurePressState(world);
            const crisis = press.crises.get(payload.crisisId);
            if (!crisis) {
                recordOrderFailure(world, factionId, actionId, 'Media crisis not found — it may have already expired.');
                return;
            }
            if (crisis.targetEmpireId !== factionId) {
                recordOrderFailure(world, factionId, actionId, 'This crisis targets another empire.');
                return;
            }
            if (crisis.resolved) {
                recordOrderFailure(world, factionId, actionId, 'Crisis already resolved.');
                return;
            }
            if (!Object.values(CrisisChoice).includes(payload.choice)) {
                recordOrderFailure(world, factionId, actionId, `Unknown crisis response '${payload.choice}'.`);
                return;
            }
            const empire = press.empires.get(factionId);
            if (!empire) {
                recordOrderFailure(world, factionId, actionId, 'Press state missing for your empire.');
                return;
            }
            // One path for an order, a press office and an expired deadline
            // (lib/press-system/crisis.ts#answerCrisis): the choice's effects,
            // the close, and the payout to any rival who called the response.
            answerCrisis(press, crisis, payload.choice);
            console.log(`[Tick Worker] Crisis ${crisis.id} resolved by ${factionId} via ${payload.choice}: ${crisis.outcome}`);
            break;
        }

        case 'PRESS_TOGGLE_QUARANTINE': {
            // payload: { systemId } — propagation keys press planets as planet_${systemId}
            const press = ensurePressState(world);
            const systemId = String(payload.systemId ?? '');
            const planetId = `planet_${systemId}`;
            const pressPlanet = press.planets.get(planetId);
            if (!pressPlanet || pressPlanet.ownerId !== factionId) {
                recordOrderFailure(world, factionId, actionId, 'You can only quarantine systems you control.');
                return;
            }
            if (press.quarantinedPlanets.has(planetId)) press.quarantinedPlanets.delete(planetId);
            else press.quarantinedPlanets.add(planetId);
            break;
        }

        case 'PRESS_TOGGLE_JAM': {
            // payload: { systemId }
            // Coerce to string: Sets key by identity, so a numeric systemId would
            // add an entry that the string-keyed propagation check never matches
            // and a later toggle never removes.
            const press = ensurePressState(world);
            const systemId = String(payload.systemId ?? '');
            const pressPlanet = press.planets.get(`planet_${systemId}`);
            if (!pressPlanet || pressPlanet.ownerId !== factionId) {
                recordOrderFailure(world, factionId, actionId, 'You can only jam signals in systems you control.');
                return;
            }
            if (press.jammedSystems.has(systemId)) press.jammedSystems.delete(systemId);
            else press.jammedSystems.add(systemId);
            break;
        }

        case 'PRESS_DEPLOY_COUNTER_NARRATIVE': {
            // payload: { systemId }
            const press = ensurePressState(world);
            const systemId = String(payload.systemId ?? '');
            const pressPlanet = press.planets.get(`planet_${systemId}`);
            if (!pressPlanet || pressPlanet.ownerId !== factionId) {
                recordOrderFailure(world, factionId, actionId, 'You can only run counter-narratives in systems you control.');
                return;
            }
            press.counterNarratives.set(systemId, 100);
            break;
        }

        case 'BNK_ISSUE_LOAN': {
            // payload: { targetFactionId, principal, termTicks }
            // The principal moves immediately — that is what makes it a loan and
            // what makes it a decision: the Clan is poorer today for a claim on
            // somebody else's tomorrow.
            const result = issueSovereignLoan(
                world, factionId, payload.targetFactionId,
                Number(payload.principal ?? 0), Number(payload.termTicks ?? 0),
            );
            if (!result.ok) {
                recordOrderFailure(world, factionId, actionId, result.reason!);
                return;
            }
            console.log(`[Order] ${factionId} issued sovereign loan ${result.loan!.id}`);
            break;
        }

        case 'BNK_FORECLOSE': {
            // payload: { loanId }
            const result = forecloseOn(world, factionId, payload.loanId);
            if (!result.ok) {
                recordOrderFailure(world, factionId, actionId, result.reason!);
                return;
            }
            console.log(`[Order] ${factionId} foreclosed on ${payload.loanId}`);
            break;
        }

        case 'GOV_RESOLVE_DEBATE': {
            // payload: { questionId, resolutionId }
            const result = resolveDebate(world, factionId, payload.questionId, payload.resolutionId);
            if (!result.ok) {
                recordOrderFailure(world, factionId, actionId, result.reason!);
                return;
            }
            console.log(`[Order] ${factionId} resolved ${payload.questionId} -> ${payload.resolutionId} (${result.band})`);
            break;
        }

        case 'GAB_CAPACOLA_SURGE': {
            // payload: { amount } — the serving scales the effect, so the player
            // chooses it and the handler debits CAPACOLA directly.
            const result = capacolaSurge(world, factionId, Number(payload.amount ?? 0));
            if (!result.ok) {
                recordOrderFailure(world, factionId, actionId, result.reason!);
                return;
            }
            console.log(`[Order] ${factionId} ate ${result.consumed} capacola (intensity ${((result.intensity ?? 0) * 100).toFixed(0)}%)`);
            break;
        }

        case 'PRESS_SEED_STORY': {
            // payload: { storyId, systemId } — plant an active story's epicenter anywhere.
            const press = ensurePressState(world);
            const story = press.activeStories.get(payload.storyId);
            if (!story) {
                recordOrderFailure(world, factionId, actionId, 'Story not found in the active pool.');
                return;
            }
            const planetId = `planet_${String(payload.systemId ?? '')}`;
            if (!press.planets.has(planetId)) {
                recordOrderFailure(world, factionId, actionId, 'Target system has no press audience.');
                return;
            }
            press.publishedStories.push({
                id: `pub_${world.nowSeconds}_${story.id}`,
                storyId: story.id,
                publisherId: `${factionId}_SEED`,
                tickPublished: press.tick,
                viralFactor: story.baseMagnitude / 100,
                originPlanetId: planetId,
                transmissionMap: new Map([[planetId, 100]]),
                jammedSystems: new Set(),
            });
            // Galactic Vendetta. Planting a narrative inside somebody else's
            // audience is the one live order that constitutes "insulting the
            // broadcast" — PRESS_TOGGLE_JAM cannot serve, because it is
            // restricted to systems the caller already controls, so nobody could
            // ever jam a Gabagoonian channel.
            {
                const seededSystem = world.movement.systems.get(String(payload.systemId ?? ''));
                const victimId = seededSystem?.ownerFactionId;
                if (victimId && victimId !== factionId && declareVendetta(world, victimId, factionId)) {
                    recordGrievance(world, victimId, factionId, 'rite_violated');
                }
            }
            break;
        }

        case 'PRESS_INV_COOPERATE':
        case 'PRESS_INV_OBSTRUCT':
        case 'PRESS_INV_SACRIFICE_OFFICIAL':
        case 'PRESS_INV_PUBLISH_FIRST': {
            // payload: { investigationId }
            const press = ensurePressState(world);
            const inv = press.investigations.get(payload.investigationId);
            if (!inv) {
                recordOrderFailure(world, factionId, actionId, 'Investigation not found — it may have concluded.');
                return;
            }
            if (inv.targetEmpireId !== factionId) {
                recordOrderFailure(world, factionId, actionId, 'This investigation targets another empire.');
                return;
            }
            if (inv.resolved) {
                recordOrderFailure(world, factionId, actionId, 'Investigation already concluded.');
                return;
            }
            const empire = press.empires.get(factionId);
            if (!empire) {
                recordOrderFailure(world, factionId, actionId, 'Press state missing for your empire.');
                return;
            }
            let result;
            switch (actionId) {
                case 'PRESS_INV_COOPERATE': result = respondCooperate(inv, empire); break;
                case 'PRESS_INV_OBSTRUCT': result = respondObstruct(inv, empire, pressRngFor(world, actionId, factionId, inv.id, String(inv.obstructions ?? 0))); break;
                case 'PRESS_INV_SACRIFICE_OFFICIAL': result = respondSacrificeOfficial(inv, empire); break;
                default: result = respondPublishFirst(inv, empire, press, press.tick); break;
            }
            console.log(`[Tick Worker] Investigation ${inv.id} response ${actionId} by ${factionId}: ${result.outcome}`);
            break;
        }

        case 'PRESS_LEAK_INTEL': {
            // payload: { reportId } — leak a held intel report as a press story
            // about its subject. The leaker doesn't know if the report was
            // accurate; an inaccurate one runs as a FALSE story and can collapse.
            const press = ensurePressState(world);
            const report = world.espionage.reports.get(payload.reportId);
            if (!report) {
                recordOrderFailure(world, factionId, actionId, 'Intel report not found — it may have gone stale.');
                return;
            }
            if (report.ownerFactionId !== factionId) {
                recordOrderFailure(world, factionId, actionId, 'You do not hold that report.');
                return;
            }
            if (report.targetFactionId === factionId) {
                recordOrderFailure(world, factionId, actionId, 'Leaking intelligence about yourself is not a strategy.');
                return;
            }
            pushWorldStory(world, {
                targetEmpireId: report.targetFactionId,
                subject: `Leaked: ${report.title}`,
                magnitude: Math.round(40 + report.confidence * 40),
                source: StorySource.ESPIONAGE_LEAK,
                truth: report.accurate ? StoryTruth.TRUE : StoryTruth.FALSE,
                evidence: Math.round(report.confidence * 100),
            });
            // Spent: a leaked report is burned as an asset.
            world.espionage.reports.delete(report.id);
            console.log(`[Tick Worker] ${factionId} leaked report ${report.id} against ${report.targetFactionId}`);
            break;
        }

        case 'PRESS_FABRICATE_STORY': {
            // payload: { targetFactionId, subject } — plant a fabricated story.
            // Costs narrative influence; runs as FALSE with shaky evidence.
            const press = ensurePressState(world);
            const empire = press.empires.get(factionId);
            if (!empire) {
                recordOrderFailure(world, factionId, actionId, 'Press state missing for your empire.');
                return;
            }
            if (!payload.targetFactionId || payload.targetFactionId === factionId
                || !press.empires.has(payload.targetFactionId)) {
                recordOrderFailure(world, factionId, actionId, 'Pick a rival empire to target.');
                return;
            }
            const COST = 10;
            if ((empire.narrativeInfluence ?? 0) < COST) {
                recordOrderFailure(world, factionId, actionId, `Requires ${COST} narrative influence.`);
                return;
            }
            empire.narrativeInfluence = Math.max(0, (empire.narrativeInfluence ?? 0) - COST);
            pushWorldStory(world, {
                targetEmpireId: payload.targetFactionId,
                // Bound the attacker-controlled headline — it rides the world blob to every client.
                subject: String(payload.subject || 'Unconfirmed Reports of Misconduct').slice(0, 120),
                magnitude: 45,
                source: StorySource.RUMOR_MILL,
                truth: StoryTruth.FALSE,
                evidence: 25 + Math.floor(Math.random() * 20),
            });
            console.log(`[Tick Worker] ${factionId} fabricated a story against ${payload.targetFactionId}`);
            break;
        }

        case 'PRESS_LAUNCH_CAMPAIGN': {
            // payload: { targetFactionId, objective }
            const press = ensurePressState(world);
            const attacker = press.empires.get(factionId);
            if (!attacker) {
                recordOrderFailure(world, factionId, actionId, 'Press state missing for your empire.');
                return;
            }
            if (!payload.targetFactionId || payload.targetFactionId === factionId
                || !press.empires.has(payload.targetFactionId)) {
                recordOrderFailure(world, factionId, actionId, 'Pick a rival empire to target.');
                return;
            }
            if (!Object.values(CampaignObjective).includes(payload.objective)) {
                recordOrderFailure(world, factionId, actionId, `Unknown campaign objective '${payload.objective}'.`);
                return;
            }
            const duplicate = Array.from(press.campaigns.values()).find(c =>
                c.active && c.attackerId === factionId && c.targetEmpireId === payload.targetFactionId);
            if (duplicate) {
                recordOrderFailure(world, factionId, actionId, 'You already run a campaign against that empire.');
                return;
            }
            if ((attacker.narrativeInfluence ?? 0) < CampaignConfig.launchCost) {
                recordOrderFailure(world, factionId, actionId, `Requires ${CampaignConfig.launchCost} narrative influence.`);
                return;
            }
            attacker.narrativeInfluence = Math.max(0, attacker.narrativeInfluence - CampaignConfig.launchCost);
            const id = `CAMP_${press.tick}_${factionId}_${payload.targetFactionId}`;
            press.campaigns.set(id, {
                id,
                attackerId: factionId,
                targetEmpireId: payload.targetFactionId,
                objective: payload.objective,
                strength: 10,
                exposure: 0,
                signaled: false,
                tickStarted: press.tick,
                active: true,
            });
            console.log(`[Tick Worker] ${factionId} launched ${payload.objective} campaign vs ${payload.targetFactionId}`);
            break;
        }

        case 'PRESS_CANCEL_CAMPAIGN': {
            // payload: { campaignId }
            const press = ensurePressState(world);
            const camp = press.campaigns.get(payload.campaignId);
            if (!camp || camp.attackerId !== factionId) {
                recordOrderFailure(world, factionId, actionId, 'Campaign not found under your control.');
                return;
            }
            camp.active = false;
            camp.outcome = 'Quietly wound down by its sponsor.';
            break;
        }

        case 'PRESS_COUNTER_CAMPAIGN':
        case 'PRESS_TRACE_CAMPAIGN': {
            // payload: { campaignId }
            const press = ensurePressState(world);
            const camp = press.campaigns.get(payload.campaignId);
            if (!camp || !camp.active || camp.targetEmpireId !== factionId) {
                recordOrderFailure(world, factionId, actionId, 'No such active campaign against your empire.');
                return;
            }
            if (!camp.signaled) {
                recordOrderFailure(world, factionId, actionId, 'No confirmed foreign campaign to act against yet.');
                return;
            }
            const me = press.empires.get(factionId);
            if (!me) {
                recordOrderFailure(world, factionId, actionId, 'Press state missing for your empire.');
                return;
            }
            const result = actionId === 'PRESS_COUNTER_CAMPAIGN'
                ? counterCampaign(camp, me)
                : traceCampaign(camp, factionId, pressRngFor(world, actionId, factionId, camp.id, String(camp.exposure)), me);
            if (!result.ok && result.outcome.startsWith('Requires')) {
                recordOrderFailure(world, factionId, actionId, result.outcome);
                return;
            }
            console.log(`[Tick Worker] ${actionId} by ${factionId} on ${camp.id}: ${result.outcome}`);
            break;
        }

        case 'PRESS_ACCUSE_CAMPAIGN': {
            // payload: { campaignId, suspectFactionId }
            const press = ensurePressState(world);
            const camp = press.campaigns.get(payload.campaignId);
            if (!camp || camp.targetEmpireId !== factionId) {
                recordOrderFailure(world, factionId, actionId, 'No such campaign against your empire.');
                return;
            }
            const accuser = press.empires.get(factionId);
            if (!accuser) {
                recordOrderFailure(world, factionId, actionId, 'Press state missing for your empire.');
                return;
            }
            const result = accuseCampaign(camp, accuser, payload.suspectFactionId, press.empires.get(payload.suspectFactionId));
            console.log(`[Tick Worker] Accusation by ${factionId} vs ${payload.suspectFactionId}: ${result.outcome}`);
            break;
        }

        case 'PRESS_CRISIS_REACT': {
            // payload: { crisisId, reaction: AMPLIFY|DEFEND|NEUTRAL }
            const press = ensurePressState(world);
            const crisis = press.crises.get(payload.crisisId);
            if (!crisis || crisis.resolved) {
                recordOrderFailure(world, factionId, actionId, 'Crisis not found or already resolved.');
                return;
            }
            if (crisis.targetEmpireId === factionId) {
                recordOrderFailure(world, factionId, actionId, 'You cannot take a foreign stance on your own crisis.');
                return;
            }
            if (!['AMPLIFY', 'DEFEND', 'NEUTRAL'].includes(payload.reaction)) {
                recordOrderFailure(world, factionId, actionId, `Unknown reaction '${payload.reaction}'.`);
                return;
            }
            const actor = press.empires.get(factionId);
            const target = press.empires.get(crisis.targetEmpireId);
            if (!actor || !target) {
                recordOrderFailure(world, factionId, actionId, 'Press state missing for a participant.');
                return;
            }
            const result = reactToCrisis(crisis, factionId, actor, target, payload.reaction);
            if (!result.ok) {
                recordOrderFailure(world, factionId, actionId, result.outcome);
                return;
            }
            console.log(`[Tick Worker] ${factionId} reacted ${payload.reaction} to crisis ${crisis.id}`);
            break;
        }

        case 'PRESS_CRISIS_PREDICT': {
            // payload: { crisisId, choice } — hidden until the government commits.
            const press = ensurePressState(world);
            const crisis = press.crises.get(payload.crisisId);
            if (!crisis || crisis.resolved) {
                recordOrderFailure(world, factionId, actionId, 'Crisis not found or already resolved.');
                return;
            }
            if (crisis.targetEmpireId === factionId) {
                recordOrderFailure(world, factionId, actionId, 'You cannot bet on your own response.');
                return;
            }
            if (!Object.values(CrisisChoice).includes(payload.choice)) {
                recordOrderFailure(world, factionId, actionId, `Unknown crisis response '${payload.choice}'.`);
                return;
            }
            if (!crisis.predictions) crisis.predictions = {};
            if (crisis.predictions[factionId]) {
                recordOrderFailure(world, factionId, actionId, 'Prediction already locked for this crisis.');
                return;
            }
            crisis.predictions[factionId] = payload.choice;
            console.log(`[Tick Worker] ${factionId} locked a prediction on crisis ${crisis.id}`);
            break;
        }

        case 'MIL_BUILD_FLEET': {
            // payload: { planetId, systemId, recruitUnitType?, recruitDesignId? }
            // The shell fee (registry cost) was charged centrally before this
            // handler ran, so every refusal below refunds it.
            const planet = world.construction.planets.get(payload.planetId);
            if (!planet) {
                refundOrderCost(world, factionId, actionId);
                recordOrderFailure(world, factionId, actionId, 'Target planet not found — it may no longer exist.');
                return;
            }
            if (planet.ownerId !== factionId) {
                refundOrderCost(world, factionId, actionId);
                recordOrderFailure(world, factionId, actionId, 'You do not control the selected planet.');
                return;
            }

            // The legacy SPACE CONSTRUCTION tab sends `shipType`. A hull class
            // maps onto the modern chained recruit; the non-combat types have
            // no production path yet and must not become a paid empty shell.
            if (typeof payload.shipType === 'string' && payload.shipType
                && !payload.recruitUnitType && !payload.recruitDesignId) {
                if (isShipClass(payload.shipType)) {
                    payload.recruitUnitType = String(payload.shipType).toUpperCase();
                } else {
                    refundOrderCost(world, factionId, actionId);
                    recordOrderFailure(world, factionId, actionId,
                        `${String(payload.shipType).replace(/_/g, ' ')} cannot be commissioned from a shipyard yet.`);
                    return;
                }
            }

            // One-click commissioning: the client can ask for the first hull in
            // the same order. Resolve it BEFORE creating the fleet, so a hull the
            // yard cannot lay never leaves an empty task force behind (the old
            // two-click contract read as "recruitment is broken" to testers).
            // `recruitDesignId` names a ship design; `recruitUnitType` alone
            // builds that hull's standard pattern.
            const wantsHull = (typeof payload.recruitUnitType === 'string' && payload.recruitUnitType)
                || (typeof payload.recruitDesignId === 'string' && payload.recruitDesignId);
            let chained: ReturnType<typeof resolveRecruitSpec> | null = null;
            if (wantsHull) {
                chained = resolveRecruitSpec(
                    world, factionId,
                    { unitType: payload.recruitUnitType, designId: payload.recruitDesignId },
                    'fleet',
                );
                if (!chained.ok) {
                    refundOrderCost(world, factionId, actionId);
                    recordOrderFailure(world, factionId, actionId, chained.reason);
                    return;
                }
            }

            // Shipyard gate, anchored on the planet's REAL system — the payload's
            // systemId is not trusted for placement any more.
            const gate = checkShipyardGate(
                world.construction.planets.values(),
                factionId,
                { systemId: planet.systemId, systemName: systemNameFor(world, planet.systemId), holding: true },
                chained?.ok ? (chained.spec.classKey ?? null) : null,
                world.nowSeconds,
            );
            if (!gate.ok) {
                refundOrderCost(world, factionId, actionId);
                recordOrderFailure(world, factionId, actionId, gate.reason);
                return;
            }
            if (payload.systemId && payload.systemId !== planet.systemId) {
                console.warn(`[Security] MIL_BUILD_FLEET from ${factionId}: payload.systemId ${payload.systemId} does not match planet ${planet.id} (${planet.systemId}); placing the fleet at the planet.`);
            }

            // The chained hull must be affordable AFTER the shell fee, checked
            // before anything is created: otherwise the shell fee is kept and
            // an empty task force appears — the exact outcome this handler is
            // meant to rule out.
            if (chained?.ok) {
                const shortfall = perUnitShortfall(world, factionId, chained.spec.cost, 1, chained.spec.designName ?? chained.spec.unitType);
                if (shortfall) {
                    refundOrderCost(world, factionId, actionId);
                    recordOrderFailure(world, factionId, actionId, shortfall);
                    return;
                }
            }

            // payload.reserve: this ship joins the world's reserve in orbit. No
            // shell fee, and the player never made a task force to get here.
            const reserve = payload.reserve ? reserveFleets(world.movement.fleets.values(), planet, factionId) : [];
            if (payload.reserve) {
                const refusal = capacityRefusal('ships', planet.name ?? planet.id,
                    shipsHeld(world.movement.fleets.values(), world.combat?.recruitmentJobs ?? [], planet, factionId),
                    shipCapacity(planet, world.nowSeconds), 1);
                refundOrderCost(world, factionId, actionId);
                if (refusal) {
                    recordOrderFailure(world, factionId, actionId, refusal);
                    return;
                }
            }
            if (reserve.length > 0 && chained?.ok) {
                const label = chained.spec.designName ?? chained.spec.unitType;
                if (chargePerUnitCost(world, factionId, chained.spec.cost, 1, actionId, label)) {
                    queueFormationRecruit(world, factionId, reserve[0].id, true, chained.spec, 1);
                }
                break;
            }

            const fleetId = `fleet-${factionId}-${Date.now()}`;
            const newFleet = {
                id: fleetId,
                factionId,
                name: payload.reserve ? `${planet.name} Reserve` : `Task Force ${Math.floor(Math.random() * 100)}`,
                reserveOf: payload.reserve ? planet.id : undefined,
                currentSystemId: planet.systemId,
                arrivedAtSeconds: world.nowSeconds,
                orbitingPlanetId: planet.id,
                destinationSystemId: null,
                activeLayer: null,
                transitProgress: 0,
                etaSeconds: 0,
                plannedPath: [],
                orders: [],
                doctrine: {
                    type: 'Offensive',
                    deviationFromPosture: 0,
                    preferredLayers: ['hyperlane', 'gate'],
                    retreatThreshold: 0.3,
                    logisticsStrain: 0,
                    moraleDrift: 0,
                    supplyLevel: 1.0
                },
                postureId: 'Expansionist',
                strength: 1.0,
                // The shell is a command tender. It used to rate 100, which was
                // free toughness; under power-vs-power damage it would also be
                // free firepower at 5 metals a point (a battleship pays 25), so
                // merged empty shells would beat a bought fleet.
                basePower: FLEET_SHELL_POWER,
                composition: {},
                hyperdriveProfile: {
                    hyperlane: { speedMultiplier: 1.0, detectabilityMultiplier: 1.0, supplyStrainMultiplier: 1.0 },
                    trade: { speedMultiplier: 1.2, detectabilityMultiplier: 1.5, supplyStrainMultiplier: 1.0 },
                    corridor: { speedMultiplier: 2.0, detectabilityMultiplier: 0.5, supplyStrainMultiplier: 1.0 },
                    gate: { speedMultiplier: 10.0, detectabilityMultiplier: 2.0, supplyStrainMultiplier: 1.0 },
                    deepSpace: { speedMultiplier: 0.5, detectabilityMultiplier: 0.2, supplyStrainMultiplier: 1.0 },
                },
                isDetectable: true,
                transportedArmyIds: [],
                leaderId: undefined
            };
            world.movement.fleets.set(fleetId, newFleet);
            console.log(`[Order] Faction ${factionId} commissioned new fleet ${fleetId} at ${planet.systemId} (${gate.yard.structureName ?? 'yard'} tier ${gate.yard.tier})`);

            if (chained?.ok) {
                const label = chained.spec.designName ?? chained.spec.unitType;
                if (chargePerUnitCost(world, factionId, chained.spec.cost, 1, actionId, label)) {
                    queueFormationRecruit(world, factionId, fleetId, true, chained.spec, 1);
                    console.log(`[Order] ${factionId} chained 1x ${label} into ${fleetId}.`);
                }
            }
            break;
        }

        case 'MIL_BUILD_CIVILIAN': {
            // payload: { planetId, shipType: 'explorer' | 'freighter' | 'spy' | 'builder' }
            // An unarmed ship in a fleet of its own (lib/combat/civilian-ships.ts).
            // Any yard lays one; the price is the ship's, charged here.
            const planet = world.construction.planets.get(payload?.planetId);
            const shipType = String(payload?.shipType ?? '').toLowerCase();
            if (!isCivilianShip(shipType)) {
                recordOrderFailure(world, factionId, actionId, `${shipType || 'That'} is not a civilian ship.`);
                return;
            }
            const def = CIVILIAN_SHIPS[shipType];
            if (!planet || planet.ownerId !== factionId) {
                recordOrderFailure(world, factionId, actionId, 'You do not control the selected planet.');
                return;
            }
            const gate = checkShipyardGate(
                world.construction.planets.values(), factionId,
                { systemId: planet.systemId, systemName: systemNameFor(world, planet.systemId), holding: true },
                null, world.nowSeconds,
            );
            if (!gate.ok) {
                recordOrderFailure(world, factionId, actionId, gate.reason.replace('A task force', `A ${def.name}`));
                return;
            }
            const shortfall = perUnitShortfall(world, factionId, def.cost, 1, def.name);
            if (shortfall) {
                recordOrderFailure(world, factionId, actionId, shortfall);
                return;
            }
            const fleetId = `fleet-${factionId}-${Date.now()}-${shipType}`;
            const sameKind = [...world.movement.fleets.values()].filter((f: any) => f.factionId === factionId && civilianCount(f.composition, shipType) > 0).length;
            world.movement.fleets.set(fleetId, newCivilianFleet(factionId, planet, fleetId, `${def.name.replace(' Ship', '')} ${sameKind + 1}`, world.nowSeconds, {}));
            if (chargePerUnitCost(world, factionId, def.cost, 1, actionId, def.name)) {
                queueFormationRecruit(world, factionId, fleetId, true, {
                    unitType: shipType.toUpperCase(),
                    classKey: shipType as any,
                    unitPower: 0,
                    cost: def.cost,
                    buildTime: def.buildSeconds,
                    designName: def.name,
                }, 1);
                console.log(`[Order] ${factionId} laid down an order for ${def.name} at ${planet.name}.`);
            } else {
                world.movement.fleets.delete(fleetId);
            }
            break;
        }

        case 'CIV_SET_TRADE_ROUTE': {
            // payload: { fleetId, fromPlanetId, toPlanetId } or { fleetId, clear: true }
            const fleet = world.movement.fleets.get(payload?.fleetId);
            if (!fleet || fleet.factionId !== factionId) {
                recordOrderFailure(world, factionId, actionId, 'No such fleet under your command.');
                return;
            }
            if (payload.clear) {
                fleet.tradeRoute = undefined;
                break;
            }
            if (civilianCount(fleet.composition, 'freighter') < 1) {
                recordOrderFailure(world, factionId, actionId, 'Only freighters run trade routes.');
                return;
            }
            const from = world.construction.planets.get(payload.fromPlanetId);
            const to = world.construction.planets.get(payload.toPlanetId);
            if (!from || !to || from.ownerId !== factionId || to.ownerId !== factionId) {
                recordOrderFailure(world, factionId, actionId, 'A trade route runs between two of your own worlds.');
                return;
            }
            if (from.id === to.id) {
                recordOrderFailure(world, factionId, actionId, 'Pick two different worlds.');
                return;
            }
            fleet.tradeRoute = { fromPlanetId: from.id, toPlanetId: to.id };
            // Head for the loading end now; the strategic tick runs it from there.
            if (fleet.currentSystemId !== from.systemId && !fleet.destinationSystemId) {
                const moved = changeFleetCourse(fleet, from.systemId, 'hyperlane', world.movement);
                moved.arrivalOrbitPlanetId = from.id;
                moved.tradeRoute = fleet.tradeRoute;
                world.movement.fleets.set(fleet.id, moved);
            }
            break;
        }

        case 'OUTPOST_ORDER': {
            // payload: { planetId, op, ... } — every outpost action (lib/outposts/outpost-service.ts).
            const { planetId, ...op } = payload ?? {};
            const result = outpostOrder(world, factionId, planetId, op as any);
            if (!result.ok) {
                recordOrderFailure(world, factionId, actionId, result.reason ?? 'The outpost could not do that.');
                return;
            }
            break;
        }

        case 'CIV_FOUND_OUTPOST': {
            // payload: { fleetId, planetId } — spends one builder ship.
            const result = foundOutpost(world, factionId, payload?.fleetId, payload?.planetId, payload?.charter);
            if (!result.ok) {
                recordOrderFailure(world, factionId, actionId, result.reason ?? 'The outpost could not be founded.');
                return;
            }
            console.log(`[Order] ${factionId} founded an outpost on ${payload.planetId}.`);
            break;
        }

        case 'MIL_SET_RESERVE': {
            // payload: { fleetId, planetId?, name? } — with a planetId the fleet
            // joins that world's reserve; without one it leaves it, as a task force.
            const fleet: any = world.movement.fleets.get(payload.fleetId);
            if (!fleet || fleet.factionId !== factionId) {
                recordOrderFailure(world, factionId, actionId, 'No such fleet under your command.');
                return;
            }
            if (payload.planetId) {
                const planet = world.construction.planets.get(payload.planetId);
                if (!planet || planet.ownerId !== factionId || planet.systemId !== fleet.currentSystemId || fleet.destinationSystemId) {
                    recordOrderFailure(world, factionId, actionId, 'A fleet joins the reserve of your own world, holding in its system.');
                    return;
                }
                fleet.reserveOf = planet.id;
                fleet.name = `${planet.name} Reserve`;
            } else {
                fleet.reserveOf = undefined;
                const name = String(payload.name ?? '').replace(/\s+/g, ' ').trim().slice(0, 40);
                if (name) fleet.name = name;
            }
            break;
        }

        case 'MIL_MUSTER_ARMY': {
            // payload: { planetId, composition, name?, embarkFleetId? }
            // Troops step out of the garrison as an army of their own, and board
            // a fleet in the same order when one is named.
            const planet: any = world.construction.planets.get(payload.planetId);
            if (!planet || planet.ownerId !== factionId || !planet.garrison) {
                recordOrderFailure(world, factionId, actionId, 'You have no garrison on that world.');
                return;
            }
            if (planet.siege) {
                recordOrderFailure(world, factionId, actionId, `${planet.name} is under siege: its garrison is on the board, not on parade.`);
                return;
            }
            const garrison = planet.garrison;
            const composition: Record<string, number> = {};
            let total = 0;
            let basePower = 0;
            for (const [type, want] of Object.entries(payload.composition ?? {})) {
                const take = Math.min(Number(garrison.unitComposition?.[type]) || 0, Math.max(0, Math.floor(Number(want) || 0)));
                if (take <= 0) continue;
                composition[type] = take;
                total += take;
                basePower += take * (unitConfigFor(type)?.power ?? 10);
            }
            if (total === 0) {
                recordOrderFailure(world, factionId, actionId, 'Choose the troops to muster.');
                return;
            }
            for (const [type, n] of Object.entries(composition)) {
                garrison.unitComposition[type] -= n;
                if (garrison.unitComposition[type] <= 0) delete garrison.unitComposition[type];
            }
            garrison.garrisonTroops = Math.max(0, (garrison.garrisonTroops ?? 0) - total);

            const armyId = `army-${factionId}-${Date.now()}-${world.movement.armies.size}`;
            const name = String(payload.name ?? '').replace(/\s+/g, ' ').trim().slice(0, 40);
            const carrier: any = payload.embarkFleetId ? world.movement.fleets.get(payload.embarkFleetId) : undefined;
            const aboard = carrier && carrier.factionId === factionId && carrier.currentSystemId === planet.systemId && !carrier.destinationSystemId;
            world.movement.armies.set(armyId, {
                id: armyId,
                factionId,
                name: name || `${planet.name} Army`,
                currentPlanetId: aboard ? null : planet.id,
                currentSystemId: planet.systemId,
                transportFleetId: aboard ? carrier.id : null,
                composition,
                stance: 'fortified',
                strength: 1.0,
                basePower,
                supplyLevel: 1.0,
                morale: 100,
                leaderId: undefined,
            });
            if (aboard) carrier.transportedArmyIds = [...(carrier.transportedArmyIds ?? []), armyId];
            console.log(`[Order] ${factionId} mustered ${total} troops from ${planet.name} as ${armyId}${aboard ? ` aboard ${carrier.id}` : ''}.`);
            break;
        }

        case 'MIL_STAND_DOWN_ARMY': {
            // payload: { armyId } — an army on its own world folds back into the garrison.
            const army: any = world.movement.armies.get(payload.armyId);
            const planet: any = army?.currentPlanetId ? world.construction.planets.get(army.currentPlanetId) : undefined;
            if (!army || army.factionId !== factionId || army.transportFleetId || !planet || planet.ownerId !== factionId) {
                recordOrderFailure(world, factionId, actionId, 'An army stands down on the ground of your own world.');
                return;
            }
            if (planet.siege) {
                recordOrderFailure(world, factionId, actionId, `${planet.name} is under siege.`);
                return;
            }
            if ((world.combat?.recruitmentJobs ?? []).some((j: any) => j.targetFormationId === army.id)) {
                recordOrderFailure(world, factionId, actionId, `${army.name} still has recruits in training.`);
                return;
            }
            if (!planet.garrison) planet.garrison = defaultGarrison(planet, factionId);
            for (const [type, n] of Object.entries(army.composition ?? {})) {
                const count = Number(n) || 0;
                planet.garrison.unitComposition[type] = (planet.garrison.unitComposition[type] ?? 0) + count;
                planet.garrison.garrisonTroops = (planet.garrison.garrisonTroops ?? 0) + count;
            }
            world.movement.armies.delete(army.id);
            break;
        }

        case 'MIL_CREATE_ARMY': {
            const planet = world.construction.planets.get(payload.planetId);
            if (!planet) {
                recordOrderFailure(world, factionId, actionId, 'Target planet not found — it may no longer exist.');
                return;
            }
            if (planet.ownerId !== factionId) {
                recordOrderFailure(world, factionId, actionId, 'You do not control the selected planet.');
                return;
            }

            const armyId = `army-${factionId}-${Date.now()}`;
            if (!world.movement.armies) world.movement.armies = new Map();
            const newArmy = {
                id: armyId,
                factionId,
                name: `Army Group ${Math.floor(Math.random() * 100)}`,
                currentPlanetId: payload.planetId,
                currentSystemId: payload.systemId,
                transportFleetId: null,
                composition: {},
                stance: 'fortified',
                strength: 1.0,
                basePower: 100,
                supplyLevel: 1.0,
                morale: 100,
                leaderId: undefined
            };
            world.movement.armies.set(armyId, newArmy);
            console.log(`[Order] Faction ${factionId} raised new army ${armyId} at ${payload.planetId}`);
            break;
        }

        case 'MIL_RECRUIT_FORMATION_UNIT': {
            // Units cost what their design or config says, scaled by count —
            // the registry entry stays cost:{} because chargeOrderCost can't
            // scale by payload, so the charge lives here. Free identical
            // warships let any player field unlimited battleships for nothing.
            const isFleet = !!payload.isFleet;
            const formation = isFleet
                ? world.movement.fleets.get(payload.formationId)
                : world.movement.armies?.get(payload.formationId);
            if (!formation) {
                recordOrderFailure(world, factionId, actionId, 'That formation no longer exists.');
                return;
            }
            if (formation.factionId !== factionId) {
                console.error(`[Security] ${factionId} tried to recruit into ${payload.formationId} owned by ${formation.factionId}.`);
                recordOrderFailure(world, factionId, actionId, 'You do not command that formation.');
                return;
            }

            if (isFleet && isCivilianFleet(formation)) {
                recordOrderFailure(world, factionId, actionId, `${formation.name} is a civilian fleet and cannot take warships.`);
                return;
            }
            const count = Math.max(1, Math.min(50, Math.floor(Number(payload.count) || 1)));
            const resolved = resolveRecruitSpec(world, factionId, payload, isFleet ? 'fleet' : 'ground');
            if (!resolved.ok) {
                recordOrderFailure(world, factionId, actionId, resolved.reason);
                return;
            }
            // Ships need a yard the faction owns in the fleet's current system,
            // checked before any charge is taken. The army branch has no
            // facility or location gate today (only PLANET_RECRUIT_UNITS checks
            // for a barracks) — a known, pre-existing gap, not closed here.
            if (isFleet) {
                const holding = !!formation.currentSystemId && !formation.destinationSystemId;
                const gate = checkShipyardGate(
                    world.construction.planets.values(),
                    factionId,
                    { systemId: formation.currentSystemId, systemName: systemNameFor(world, formation.currentSystemId), holding },
                    resolved.spec.classKey ?? null,
                    world.nowSeconds,
                );
                if (!gate.ok) {
                    recordOrderFailure(world, factionId, actionId, gate.reason);
                    return;
                }
            }
            if (isFleet && formation.reserveOf) {
                const home = world.construction.planets.get(formation.reserveOf);
                const refusal = home && capacityRefusal('ships', home.name ?? home.id,
                    shipsHeld(world.movement.fleets.values(), world.combat?.recruitmentJobs ?? [], home, factionId),
                    shipCapacity(home, world.nowSeconds), count);
                if (refusal) {
                    recordOrderFailure(world, factionId, actionId, refusal);
                    return;
                }
            }
            const label = resolved.spec.designName ?? resolved.spec.unitType;
            if (!chargePerUnitCost(world, factionId, resolved.spec.cost, count, actionId, label)) {
                return;
            }
            queueFormationRecruit(world, factionId, payload.formationId, isFleet, resolved.spec, count);
            console.log(`[Order] Faction ${factionId} queued ${count}x ${label} into formation ${payload.formationId}`);
            break;
        }

        case 'MIL_REFIT_FLEET': {
            // payload: { fleetId, fromDesignId: string | null, toDesignId, count }
            // Converts ships already in the fleet from one pattern to another
            // of the SAME hull, at a yard. Every check precedes the charge.
            const fleet = world.movement.fleets.get(payload.fleetId);
            if (!fleet) { recordOrderFailure(world, factionId, actionId, 'That fleet no longer exists.'); return; }
            if (fleet.factionId !== factionId) {
                console.error(`[Security] ${factionId} tried to refit ${payload.fleetId} owned by ${fleet.factionId}.`);
                recordOrderFailure(world, factionId, actionId, 'You do not command that fleet.');
                return;
            }
            const n = Math.floor(Number(payload.count));
            if (!(n >= 1 && n <= REFIT_MAX_PER_ORDER)) { recordOrderFailure(world, factionId, actionId, `Refit between 1 and ${REFIT_MAX_PER_ORDER} ships per order.`); return; }

            // The target goes through the same resolver as a recruit: registry,
            // ownership, tech gates and the brownout cap.
            const target = resolveRecruitSpec(world, factionId, { designId: payload.toDesignId }, 'fleet');
            if (!target.ok) { recordOrderFailure(world, factionId, actionId, target.reason); return; }
            const ownDesigns = factionDesigns(world, factionId);
            const lookup = (id: string) => resolveShipDesign(id, factionId, ownDesigns);
            const toDesign = lookup(String(payload.toDesignId));
            const fromId: string | null = typeof payload.fromDesignId === 'string' && payload.fromDesignId ? payload.fromDesignId : null;
            const fromDesign = fromId ? lookup(fromId) : null;
            if (!toDesign || (fromId && !fromDesign)) {
                recordOrderFailure(world, factionId, actionId, 'That pattern is no longer on file, so its fit cannot be priced.');
                return;
            }
            const quote = quoteRefit(fromDesign ?? null, toDesign, unlockedTechSet(world, factionId));
            if (!quote.ok) { recordOrderFailure(world, factionId, actionId, quote.reason ?? 'That refit cannot be done.'); return; }

            if (isSystemContested(world, fleet.currentSystemId, factionId)) {
                recordOrderFailure(world, factionId, actionId, 'The fleet is under fire. Refit needs a quiet yard.');
                return;
            }
            const refitGate = checkShipyardGate(
                world.construction.planets.values(),
                factionId,
                { systemId: fleet.currentSystemId, systemName: systemNameFor(world, fleet.currentSystemId), holding: !!fleet.currentSystemId && !fleet.destinationSystemId },
                quote.hullId,
                world.nowSeconds,
            );
            if (!refitGate.ok) { recordOrderFailure(world, factionId, actionId, refitGate.reason); return; }

            // Books that claim more fitted ships than the fleet has (old saves:
            // the pre-refit split rounded each design on its own) are shrunk to
            // the hulls that exist before anything is priced from them. Claims
            // only go down, so this never makes a fitted ship "unregistered".
            if (reconcileBooks(fleet, lookup)) {
                console.log(`[Order] Reconciled the design books of ${fleet.name || fleet.id} to its composition before refit.`);
            }
            const roster = rosterByHull(fleet, lookup);
            if (roster.hulls[quote.hullId]?.inconsistent || (fromId === null && roster.orphanIds.length > 0)) {
                recordOrderFailure(world, factionId, actionId, "This fleet's records do not account for every fit aboard; unregistered hulls cannot be told apart.");
                return;
            }
            const fromName = fromDesign?.name ?? `unregistered ${quote.hullId}`;
            const { available, reserved } = refittable(fleet, fromId, quote.hullId, lookup, world.combat?.recruitmentJobs ?? []);
            if (!Number.isFinite(available) || n > available) {
                recordOrderFailure(world, factionId, actionId,
                    `Only ${available} ${fromName} ${available === 1 ? 'is' : 'are'} free in this fleet${reserved ? ` (${reserved} more already in refit)` : ''}.`);
                return;
            }
            if (!chargePerUnitCost(world, factionId, quote.perShipCost, n, actionId, `${toDesign.name} refit`)) return;

            const refitJob = RecruitmentService.createJob(
                `formation-${fleet.id}`,
                factionId,
                target.spec.unitType as GroundUnitType,
                n,
                world.nowSeconds,
                {
                    // A Fleet Drydock in the system speeds the refit (yardRefitBonus).
                    buildTimePerUnit: Math.max(1, Math.round(quote.perShipSeconds
                        / (1 + yardRefitBonus(world.construction.planets.values() as any, factionId, fleet.currentSystemId!, world.nowSeconds) / 100))),
                    designId: toDesign.id,
                    designName: toDesign.name,
                    classKey: quote.hullId,
                    unitPower: quote.to.power,
                    unitProfile: quote.to.profile,
                    unitSpeedMult: quote.to.speedMult,
                    kind: 'refit',
                    refitFrom: { designId: fromId, designName: fromDesign?.name, unitPower: quote.from.power, unitProfile: quote.from.profile, unitSpeedMult: quote.from.speedMult },
                    paidPerUnit: quote.perShipCost,
                },
            );
            refitJob.targetFormationId = fleet.id;
            refitJob.isFleet = true;
            if (!world.combat) world.combat = {};
            if (!world.combat.recruitmentJobs) world.combat.recruitmentJobs = [];
            world.combat.recruitmentJobs.push(refitJob);
            console.log(`[Order] ${factionId} sent ${n}x ${fromName} of ${fleet.name || fleet.id} to refit as ${toDesign.name} (${quote.perShipCost.CREDITS} cr / ${quote.perShipCost.METALS} metals and ${quote.perShipSeconds}s each).`);
            break;
        }

        case 'MIL_ATTACK_FLEET': {
            // payload: { attackerFleetId, defenderFleetId }
            const attacker = world.movement.fleets.get(payload.attackerFleetId);
            const defender = world.movement.fleets.get(payload.defenderFleetId);
            if (!attacker || !defender || attacker.factionId !== factionId) return;

            // Attacking a fleet IS an act of war. Setting the rivalry to war level
            // makes the combat-manager start (and keep advancing) the engagement
            // this same cycle. registerActOfWar also auto-breaks a live NAP with
            // an oathbreaker reputation hit and pulls the defender's
            // mutual-defense allies into the war.
            if (!isAtWar(world, attacker.factionId, defender.factionId)) {
                registerActOfWar(world, attacker.factionId, defender.factionId);
                console.log(`[Order] SKIRMISH: ${attacker.factionId} opened fire on ${defender.factionId} — state of war declared.`);
            }
            console.log(`[Order] Engagement ordered: ${payload.attackerFleetId} vs ${payload.defenderFleetId} — combat begins this cycle.`);
            break;
        }

        case 'MIL_TACTICAL_ENGAGE': {
            // payload: { systemId, enemyFactionId }
            // The player is opening the real-time tactical battle view for this
            // system. Lock it so the auto-resolver (processSectorCombats) leaves
            // this PAIR alone until the client submits MIL_TACTICAL_RESULT — or
            // the lock times out (client crashed / tab closed mid-battle).
            const { systemId, enemyFactionId } = payload;
            const allFleets: any[] = Array.from(world.movement.fleets.values());
            const ownFleets = allFleets.filter((f: any) =>
                f.factionId === factionId && f.currentSystemId === systemId && isFleetOperational(f));
            const hostileFleets = allFleets.filter((f: any) =>
                f.factionId === enemyFactionId && f.currentSystemId === systemId);
            if (ownFleets.length === 0) {
                recordOrderFailure(world, factionId, actionId, 'No operational fleet of yours is holding in that system.');
                return;
            }
            if (hostileFleets.length === 0) {
                recordOrderFailure(world, factionId, actionId, 'No enemy fleets remain in that system to engage.');
                return;
            }
            world.tacticalLocks = world.tacticalLocks || {};

            // One live battle per system: an unexpired lock can't be replaced —
            // not by another faction (lock theft would discard their in-flight
            // battle) and not by its own holder (free indefinite renewal would
            // freeze the system's combats forever).
            const existingLock = world.tacticalLocks[systemId];
            if (existingLock && existingLock.until > world.nowSeconds) {
                recordOrderFailure(world, factionId, actionId, 'A tactical battle is already in progress in that system.');
                return;
            }

            // Engaging IS an act of war — same rule as MIL_ATTACK_FLEET. Without
            // this, tactical combat would bypass the war declaration entirely.
            if (!isAtWar(world, factionId, enemyFactionId)) {
                registerActOfWar(world, factionId, enemyFactionId);
                console.log(`[Order] TACTICAL ENGAGE: ${factionId} opened hostilities with ${enemyFactionId} — state of war declared.`);
            }

            // Pre-battle snapshot per side — the client-authored result is
            // clamped against these numbers when it comes back.
            const snapshotSide = (fleets: any[]) => {
                const composition: Record<string, number> = {};
                let totalBasePower = 0;
                let maxStrength = 0;
                for (const f of fleets) {
                    for (const [k, v] of Object.entries(f.composition || {})) {
                        const n = Math.floor(Number(v) || 0);
                        if (n > 0) composition[k] = (composition[k] ?? 0) + n;
                    }
                    totalBasePower += Number(f.basePower) || 0;
                    maxStrength = Math.max(maxStrength, Math.min(1, Number(f.strength) || 0));
                }
                // Ship-less fleets fight as synthesized corvettes (see
                // fleetsToReserves) — mirror that so their survivors aren't
                // clamped out of existence.
                if (Object.keys(composition).length === 0) {
                    const power = fleets.reduce((s: number, f: any) => s + (Number(f.basePower) || 0) * (Number(f.strength) || 1), 0);
                    composition['interceptor'] = Math.max(1, Math.round(power / 25));
                }
                const shipCount = Object.values(composition).reduce((a: number, b: any) => a + b, 0);
                return { composition, maxStrength: maxStrength || 1, totalBasePower, shipCount };
            };

            // 30 REAL minutes, expressed in sim-seconds. The battle runs on the
            // player's wall clock while world.nowSeconds advances
            // TIME_STEP_SECONDS per POLL_INTERVAL_MS cycle (15× real time) —
            // a plain `+ 1800` expired after ~2 real minutes, mid-battle.
            const LOCK_SIM_SECONDS = 30 * 60 * (TIME_STEP_SECONDS / (POLL_INTERVAL_MS / 1000));
            world.tacticalLocks[systemId] = {
                systemId,
                factionId,
                enemyFactionId,
                until: world.nowSeconds + LOCK_SIM_SECONDS,
                preBattle: {
                    player: snapshotSide(ownFleets),
                    enemy: snapshotSide(hostileFleets),
                },
            };
            console.log(`[Order] TACTICAL ENGAGE at ${systemId}: ${factionId} (${ownFleets.length} fleets) vs ${enemyFactionId} (${hostileFleets.length} fleets) — auto-resolve locked for this pair.`);
            break;
        }

        case 'MIL_TACTICAL_ABORT': {
            // payload: { systemId } — player closed the battle view without a
            // result. Release the lock so auto-resolve resumes immediately.
            const lock = world.tacticalLocks?.[payload.systemId];
            if (lock && lock.factionId === factionId) {
                delete world.tacticalLocks[payload.systemId];
                console.log(`[Order] TACTICAL ABORT at ${payload.systemId} by ${factionId} — lock released.`);
            }
            break;
        }

        case 'MIL_TACTICAL_RESULT': {
            // payload: TacticalResultPayload (lib/tactical/fleet-adapter.ts)
            // The client-simulated battle finished — apply the outcome to the
            // strategic fleets, clear any auto-resolve engagement for the pair,
            // and release the system lock.
            const { systemId, enemyFactionId, playerResult, enemyResult } = payload;
            const playerFleetIds: string[] = Array.isArray(payload.playerFleetIds) ? payload.playerFleetIds : [];
            const enemyFleetIds: string[] = Array.isArray(payload.enemyFleetIds) ? payload.enemyFleetIds : [];

            const lock = world.tacticalLocks?.[systemId];
            if (!lock || lock.factionId !== factionId) {
                recordOrderFailure(world, factionId, actionId, 'No tactical battle lock for that system is held by you.');
                return;
            }
            if (world.nowSeconds > lock.until) {
                // Stale credential — the battle timed out and auto-resolve took
                // back over; a late result must not rewrite fleets.
                delete world.tacticalLocks[systemId];
                recordOrderFailure(world, factionId, actionId, 'The tactical battle lock has expired — auto-resolve already resumed.');
                return;
            }
            if (enemyFactionId !== lock.enemyFactionId) {
                // The lock only authorizes a result against the faction that was
                // actually engaged.
                recordOrderFailure(world, factionId, actionId, 'Result names a different enemy faction than was engaged.');
                return;
            }

            // Every listed fleet that still exists must belong to the side it
            // was submitted for — otherwise the result could rewrite someone
            // else's fleets.
            for (const fid of playerFleetIds) {
                const f = world.movement.fleets.get(fid);
                if (f && f.factionId !== factionId) {
                    recordOrderFailure(world, factionId, actionId, `Fleet ${fid} does not belong to your faction.`);
                    return;
                }
            }
            for (const fid of enemyFleetIds) {
                const f = world.movement.fleets.get(fid);
                if (f && f.factionId !== enemyFactionId) {
                    recordOrderFailure(world, factionId, actionId, `Fleet ${fid} does not belong to ${enemyFactionId}.`);
                    return;
                }
            }

            // Clamp a client-authored side result against the pre-battle
            // snapshot: no new ship types, no count above what entered, finite
            // strength capped at the entry maximum.
            const sanitizeSide = (side: any, pre: any) => {
                if (!side || typeof side !== 'object') return null;
                const preComp = pre?.composition ?? null;
                const composition: Record<string, number> = {};
                for (const [k, v] of Object.entries(side.composition || {})) {
                    const n = Math.floor(Number(v) || 0);
                    if (n <= 0) continue;
                    if (preComp) {
                        if (!(k in preComp)) continue;
                        composition[k] = Math.min(n, preComp[k]);
                    } else {
                        composition[k] = n; // legacy lock without snapshot
                    }
                }
                let strength = Number(side.strength);
                if (!Number.isFinite(strength)) strength = 0;
                strength = Math.max(0.05, Math.min(strength, pre?.maxStrength ?? 1));
                const destroyed = !!side.destroyed || Object.keys(composition).length === 0;
                return { destroyed, composition, strength };
            };

            // Apply one side's outcome: destroyed → all its listed fleets die;
            // survived → the FIRST listed fleet that still exists becomes the
            // merged survivor (composition + strength from the sim), the rest
            // are deleted (they merged into it). Only fleets still HOLDING in
            // the locked system are touched — a fleet that jumped out
            // mid-battle escaped the engagement.
            const applySideResult = (fleetIds: string[], rawSide: any, pre: any, opponentId: string) => {
                const side = sanitizeSide(rawSide, pre);
                const existing = fleetIds.filter((fid) => {
                    const f = world.movement.fleets.get(fid);
                    return f && f.currentSystemId === systemId && !f.destinationSystemId;
                });
                if (!side || existing.length === 0) return;
                if (side.destroyed) {
                    // The saga: a fleet that dies on the tactical screen is as
                    // lost as one the auto-resolver kills — the auto-resolver
                    // skips a locked pair, so this is the only writer here.
                    for (const fid of existing) {
                        const dead = world.movement.fleets.get(fid);
                        if (dead) {
                            bumpMetric(world, dead.factionId, DEED_FLEETS_LOST);
                            bumpMetric(world, opponentId, DEED_FLEETS_DESTROYED);
                        }
                        world.movement.fleets.delete(fid);
                    }
                    return;
                }
                const survivor = world.movement.fleets.get(existing[0]);
                const pooledBasePower = existing.reduce(
                    (sum, fid) => sum + (Number(world.movement.fleets.get(fid)?.basePower) || 0), 0);

                // The absorbed fleets merge into the survivor exactly as
                // MIL_MERGE_FLEETS would: books, crews, lane speed, carried
                // armies and open yard jobs. This used to rewrite composition
                // and power only, so the absorbed ships showed up as
                // "unregistered hulls" (refit then sold them their own modules
                // again) and a paid refit on an absorbed fleet was lost.
                survivor.composition = normalizeComposition(survivor.composition);
                for (const fid of existing.slice(1)) {
                    const absorbed = world.movement.fleets.get(fid);
                    if (!absorbed) continue;
                    const absorbedComp = normalizeComposition(absorbed.composition);
                    const absorbedShips = shipCountOf(absorbedComp);
                    survivor.designSpeedBonus = blendSpeedBonus(
                        survivor.designSpeedBonus, shipCountOf(survivor.composition),
                        absorbed.designSpeedBonus, absorbedShips);
                    for (const [type, count] of Object.entries(absorbedComp)) {
                        (survivor.composition as any)[type] = ((survivor.composition as any)[type] || 0) + (count as number);
                    }
                    survivor.experience = blendExperience(survivor.experience, survivor.basePower ?? 0, absorbed.experience, absorbed.basePower ?? 0);
                    survivor.basePower = (survivor.basePower ?? 0) + (absorbed.basePower ?? 0);
                    mergeBooks(survivor, absorbed);
                    if (absorbed.transportedArmyIds?.length) {
                        survivor.transportedArmyIds = [...(survivor.transportedArmyIds || []), ...absorbed.transportedArmyIds];
                        for (const armyId of absorbed.transportedArmyIds) {
                            const army = world.movement.armies?.get(armyId);
                            if (army) army.transportFleetId = survivor.id;
                        }
                    }
                    for (const job of (world.combat?.recruitmentJobs || [])) {
                        if ((job as any).targetFormationId === fid) (job as any).targetFormationId = survivor.id;
                    }
                }

                // Survivors can never outnumber what is actually here: a
                // fleet that jumped out mid-battle took its ships with it.
                const pooledComp: Record<string, number> = { ...(survivor.composition as any) };
                const pooledShips = shipCountOf(pooledComp);
                const surviving: Record<string, number> = {};
                for (const [rawType, count] of Object.entries(side.composition)) {
                    const type = normalizeUnitKey(rawType);
                    const n = pooledShips > 0 ? Math.min(count as number, pooledComp[type] ?? 0) : (count as number);
                    if (n > 0) surviving[type] = (surviving[type] ?? 0) + n;
                }

                // The losses leave the books the way a detachment would
                // (splitRoster): each hull's dead come off that hull's own
                // designs, and power by what those ships were rated, so losing
                // corvettes no longer costs what losing battleships does.
                const lost: Record<string, number> = {};
                for (const [type, have] of Object.entries(pooledComp)) {
                    const gone = (Number(have) || 0) - (surviving[type] ?? 0);
                    if (gone > 0) lost[type] = gone;
                }
                const lostShips = shipCountOf(lost);
                if (pooledShips > 0 && lostShips >= pooledShips) {
                    // Nothing that is here survived the clamp.
                    for (const fid of existing) world.movement.fleets.delete(fid);
                    bumpMetric(world, survivor.factionId, DEED_FLEETS_LOST);
                    bumpMetric(world, opponentId, DEED_FLEETS_DESTROYED);
                    return;
                }
                if (pooledShips > 0 && lostShips > 0) {
                    const ownDesigns = factionDesigns(world, survivor.factionId);
                    const books = splitRoster(
                        { ...survivor, basePower: pooledBasePower },
                        lost,
                        (id: string) => resolveShipDesign(id, survivor.factionId, ownDesigns));
                    if (survivor.designCounts) survivor.designCounts = books.keptCounts;
                    if (survivor.designProfile && books.keptProfile) survivor.designProfile = books.keptProfile;
                    survivor.basePower = Math.max(1, pooledBasePower - books.movedPower);
                } else if (pooledShips === 0) {
                    // Shipless fleets fought as synthesized craft: scale the
                    // rating by the share of them that came back.
                    const survivingCount = shipCountOf(surviving);
                    const preCount = pre?.shipCount ?? 0;
                    const ratio = preCount > 0 ? Math.min(1, survivingCount / preCount) : 1;
                    survivor.basePower = Math.max(1, Math.round((pooledBasePower || pre?.totalBasePower || 100) * ratio));
                }
                survivor.composition = pooledShips > 0 ? surviving : { ...side.composition };
                survivor.strength = side.strength;
                for (const fid of existing.slice(1)) world.movement.fleets.delete(fid);
                return survivor;
            };
            const playerSurvivor = applySideResult(playerFleetIds, playerResult, lock.preBattle?.player, enemyFactionId);
            const enemySurvivor = applySideResult(enemyFleetIds, enemyResult, lock.preBattle?.enemy, factionId);

            // A side that ordered a full withdrawal left the field, so it
            // leaves the system too, the way a rout does. Left holding, the
            // auto-resolver re-engaged it the very next cycle and the
            // withdrawal bought nothing. With nowhere to go it stays.
            if (playerSurvivor && playerResult?.withdrew === true && payload.winner !== 'player') {
                withdrawFleetHome(world, playerSurvivor);
            }
            if (enemySurvivor && enemyResult?.withdrew === true && payload.winner !== 'enemy') {
                withdrawFleetHome(world, enemySurvivor);
            }

            // Drop any auto-resolve engagement for this pair — ids look like
            // combat-<systemId>-<facA>-<facB> (either faction order).
            for (const combatId of Array.from(world.activeCombats.keys()) as string[]) {
                if (combatId.includes(systemId) && combatId.includes(factionId) && combatId.includes(enemyFactionId)) {
                    world.activeCombats.delete(combatId);
                }
            }

            delete world.tacticalLocks[systemId];
            const sideSummary = (label: string, side: any) => side?.destroyed
                ? `${label} destroyed`
                : `${label} survives at strength ${(side?.strength ?? 0).toFixed(2)}`;
            console.log(`[Order] TACTICAL RESULT at ${systemId}: winner=${payload.winner} (${payload.reason}) after ${payload.durationSeconds}s — ${sideSummary(factionId, playerResult)}, ${sideSummary(enemyFactionId, enemyResult)}.`);
            break;
        }

        case 'MIL_MERGE_FLEETS': {
            // payload: { sourceFleetId, targetFleetId } — source is absorbed into target.
            const src = world.movement.fleets.get(payload.sourceFleetId);
            const tgt = world.movement.fleets.get(payload.targetFleetId);
            if (!src || !tgt || src.id === tgt.id) return;
            if (src.factionId !== factionId || tgt.factionId !== factionId) {
                console.error(`[Security] ${factionId} tried to merge fleets they don't own.`);
                return;
            }
            if (!src.currentSystemId || src.currentSystemId !== tgt.currentSystemId) {
                console.warn(`[Order] MERGE rejected: fleets must be holding in the same system.`);
                return;
            }
            if (src.destinationSystemId || tgt.destinationSystemId) {
                console.warn(`[Order] MERGE rejected: fleets in transit cannot merge.`);
                return;
            }
            // Civilian ships fly with civilian ships only (lib/combat/civilian-ships.ts).
            const armed = (f: any) => Object.entries(f.composition ?? {}).some(([k, n]) => Number(n) > 0 && !isCivilianShip(k));
            if ((isCivilianFleet(src) && armed(tgt)) || (isCivilianFleet(tgt) && armed(src))) {
                recordOrderFailure(world, factionId, actionId, 'Civilian ships and warships fly in separate fleets.');
                return;
            }

            // Combine ship compositions (lowercase-merged, so a legacy
            // CORVETTE and a new corvette land in one bucket).
            tgt.composition = normalizeComposition(tgt.composition);
            for (const [type, count] of Object.entries(normalizeComposition(src.composition))) {
                (tgt.composition as any)[type] = ((tgt.composition as any)[type] || 0) + (count as number);
            }

            // Design signatures and per-design counts add up too.
            if (src.designProfile || tgt.designProfile) {
                tgt.designProfile = addDesignProfile(tgt.designProfile, src.designProfile);
            }
            if (src.designCounts) {
                tgt.designCounts = { ...(tgt.designCounts ?? {}) };
                for (const [designId, n] of Object.entries(src.designCounts)) {
                    tgt.designCounts[designId] = (tgt.designCounts[designId] ?? 0) + (Number(n) || 0);
                }
            }
            // Lane-speed bonus blends by ship count (the composition above is
            // already merged, so the target's own count is the difference).
            {
                const srcShips = shipCountOf(src.composition);
                tgt.designSpeedBonus = blendSpeedBonus(
                    tgt.designSpeedBonus, shipCountOf(tgt.composition) - srcShips,
                    src.designSpeedBonus, srcShips);
            }

            // Strength becomes the power-weighted average; power adds up.
            const srcPower = src.basePower ?? 0;
            const tgtPower = tgt.basePower ?? 0;
            if (srcPower + tgtPower > 0) {
                tgt.strength = ((tgt.strength ?? 1) * tgtPower + (src.strength ?? 1) * srcPower) / (srcPower + tgtPower);
            }
            // Crews average by power too: a veteran squadron absorbing a green one.
            tgt.experience = blendExperience(tgt.experience, tgtPower, src.experience, srcPower);
            tgt.basePower = tgtPower + srcPower;
            tgt.originSystemId = null;

            // Carried armies transfer to the merged fleet
            if (src.transportedArmyIds?.length) {
                tgt.transportedArmyIds = [...(tgt.transportedArmyIds || []), ...src.transportedArmyIds];
                for (const armyId of src.transportedArmyIds) {
                    const army = world.movement.armies?.get(armyId);
                    if (army) army.transportFleetId = tgt.id;
                }
            }

            // In-flight ship recruitment aimed at the absorbed fleet retargets
            for (const job of (world.combat?.recruitmentJobs || [])) {
                if ((job as any).targetFormationId === src.id) (job as any).targetFormationId = tgt.id;
            }

            world.movement.fleets.delete(src.id);
            console.log(`[Order] ${factionId} merged ${src.name || src.id} into ${tgt.name || tgt.id} (power ${tgt.basePower}).`);
            break;
        }

        case 'MIL_SPLIT_FLEET': {
            // payload: { fleetId, composition?: {shipType: countToDetach}, name? }
            // Detaches ships into a NEW fleet in the same system. With no
            // composition (or a shipless fleet), splits base power 50/50.
            const src = world.movement.fleets.get(payload.fleetId);
            if (!src) return;
            if (src.factionId !== factionId) {
                console.error(`[Security] ${factionId} tried to split a fleet they don't own.`);
                return;
            }
            if (!src.currentSystemId || src.destinationSystemId) {
                console.warn(`[Order] SPLIT rejected: fleet must be holding in a system.`);
                return;
            }

            src.composition = normalizeComposition(src.composition);
            const totalShips = Object.values(src.composition).reduce((a: number, b: any) => a + (Number(b) || 0), 0);

            const moved: Record<string, number> = {};
            let movedCount = 0;
            for (const [rawType, want] of Object.entries(payload.composition || {})) {
                const type = normalizeUnitKey(rawType);
                const have = (src.composition as any)[type] || 0;
                const take = Math.max(0, Math.min(have, Math.floor(Number(want) || 0)));
                if (take > 0) { moved[type] = (moved[type] ?? 0) + take; movedCount += take; }
            }
            if (movedCount > 0 && movedCount >= totalShips) {
                console.warn(`[Order] SPLIT rejected: cannot detach ALL ships — merge or rename instead.`);
                return;
            }
            // A fleet WITH ships must name the ships that leave. The 50/50
            // branch used to halve designCounts while every hull stayed put,
            // which turned fitted ships into "unregistered" ones that refit
            // then sold their own modules a second time.
            if (movedCount === 0 && totalShips > 0) {
                recordOrderFailure(world, factionId, actionId, 'Choose the ships to detach.');
                return;
            }
            // Ships in the yard's hands are reserved by count, not by hull
            // number: a split underneath an open refit could take them away.
            const shipsInRefit = (world.combat?.recruitmentJobs ?? [])
                .filter((j: any) => j.kind === 'refit' && j.targetFormationId === src.id)
                .reduce((sum: number, j: any) => sum + (Number(j.count) || 0), 0);
            if (shipsInRefit > 0) {
                recordOrderFailure(world, factionId, actionId, `Refit in progress: ${shipsInRefit} ship${shipsInRefit === 1 ? ' is' : 's are'} in the yard's hands.`);
                return;
            }

            const srcPower = src.basePower ?? 100;
            let newPower: number;
            let detachedProfile: any;
            let detachedCounts: Record<string, number> | undefined;
            if (movedCount > 0) {
                // The books follow the ships (lib/combat/fleet-roster.ts
                // splitRoster): each hull's ships come off that hull's own
                // designs, power moves by what those ships are rated, and the
                // signature is the moved designs' own. The old split moved all
                // three by the overall ship ratio, so detaching two battleships
                // from ten corvettes and two battleships took a sixth of the
                // power and a sixth of every design, and designCounts drifted
                // away from composition. Refit reads designCounts, so it cannot.
                const ownDesigns = factionDesigns(world, factionId);
                const split = splitRoster(src, moved, (id: string) => resolveShipDesign(id, factionId, ownDesigns));
                for (const [type, count] of Object.entries(moved)) {
                    (src.composition as any)[type] -= count;
                    if ((src.composition as any)[type] <= 0) delete (src.composition as any)[type];
                }
                newPower = Math.max(1, split.movedPower);
                if (src.designCounts) { detachedCounts = split.movedCounts; src.designCounts = split.keptCounts; }
                if (src.designProfile) { detachedProfile = split.movedProfile; src.designProfile = split.keptProfile; }
            } else {
                // A shipless shell (legacy fleets are power only): halve the
                // rating. The books never move without ships, so whatever
                // designCounts and signature it has stay with the source.
                if (srcPower < 2) {
                    recordOrderFailure(world, factionId, actionId, 'Nothing left in that fleet to detach.');
                    return;
                }
                newPower = Math.max(1, Math.round(srcPower / 2));
            }
            src.basePower = Math.max(1, srcPower - newPower);

            // The Muster screen names the id, so its next order can board troops.
            const wanted = String(payload.newFleetId ?? '');
            const newFleetId = wanted.startsWith(`fleet-${factionId}-`) && !world.movement.fleets.has(wanted)
                ? wanted : `fleet-${factionId}-${Date.now()}`;
            world.movement.fleets.set(newFleetId, {
                ...src,
                id: newFleetId,
                reserveOf: undefined,
                name: payload.name || `${src.name || 'Task Force'} Detachment`,
                composition: moved,
                designProfile: detachedProfile,
                designCounts: detachedCounts,
                basePower: newPower,
                strength: src.strength ?? 1,
                transportedArmyIds: [],
                orders: [],
                plannedPath: [],
                destinationSystemId: null,
                originSystemId: null,
                transitProgress: 0,
                etaSeconds: 0,
                activeLayer: null,
            });
            console.log(`[Order] ${factionId} split ${movedCount > 0 ? `${movedCount} ships` : 'half power'} from ${src.name || src.id} into ${newFleetId}.`);
            break;
        }

        case 'MIL_COMBAT_RETREAT': {
            // Disengage: break off the battle and send this faction's fleets in
            // the contested system home to lick their wounds.
            const combat = world.activeCombats.get(payload.combatId);
            if (!combat) return;
            if (combat.attacker.factionId !== factionId && combat.defender.factionId !== factionId) {
                console.error(`[Security] ${factionId} tried to retreat from a battle they're not in.`);
                return;
            }
            // The battle lives at combat.target.systemId; this read `location`,
            // which no CombatState has, so no fleet ever moved and deleting the
            // state just let a fresh battle start against the same fleets.
            const battleSystemId = combat.target?.systemId ?? (combat as any).location?.systemId;
            let moved = 0;
            if (battleSystemId) {
                for (const fleet of Array.from(world.movement.fleets.values()) as import('../lib/movement/types').Fleet[]) {
                    if (fleet.factionId !== factionId || fleet.currentSystemId !== battleSystemId) continue;
                    if (withdrawFleetHome(world, fleet)) moved += 1;
                }
            }
            if (!moved) {
                recordOrderFailure(world, factionId, actionId, 'Nowhere to withdraw to — the fleet has to fight.');
                return;
            }
            // The battle itself closes on the next combat pass, once the fleets
            // have left (combat-manager sweepStaleCombats records the outcome).
            console.log(`[Order] ${factionId} DISENGAGED from battle ${payload.combatId} — ${moved} fleet(s) withdrawing home.`);
            break;
        }

        case 'MIL_COMBAT_STANCE': {
            const combat = world.activeCombats.get(payload.combatId);
            if (!combat) return;
            if (combat.attacker.factionId === factionId) {
                combat.attacker.selectedStance = payload.stance;
                combat.attacker.selectedPrediction = payload.prediction;
                combat.attacker.manualStance = true;
            } else if (combat.defender.factionId === factionId) {
                combat.defender.selectedStance = payload.stance;
                combat.defender.selectedPrediction = payload.prediction;
                combat.defender.manualStance = true;
            }
            break;
        }

        case 'MIL_COMBAT_DIRECTIVE': {
            // Post-battle directive (consolidate / exploit / pillage / pursue /
            // orderly_retreat). This used to write selectedStance, so picking a
            // directive silently changed the player's stance instead, and the
            // directive itself was applied by nobody. combat-manager now runs
            // applyPostBattleDirective when the battle ends and `pursue` bites
            // fleets that break off.
            const combat = world.activeCombats.get(payload.combatId);
            if (!combat) return;
            const directive = payload.directive ?? payload.stance;
            const DIRECTIVES = new Set(['consolidate', 'exploit', 'pillage', 'pursue', 'orderly_retreat']);
            if (!DIRECTIVES.has(directive)) {
                recordOrderFailure(world, factionId, actionId, `Unknown battle directive '${directive}'.`);
                return;
            }
            if (combat.attacker.factionId === factionId) { combat.attacker.selectedDirective = directive; combat.attacker.manualDirective = true; }
            else if (combat.defender.factionId === factionId) { combat.defender.selectedDirective = directive; combat.defender.manualDirective = true; }
            else console.error(`[Security] ${factionId} tried to set a directive in a battle they are not in.`);
            break;
        }

        case 'DIP_PROPOSE_TREATY': {
            // Bilateral consent: this queues an offer; the treaty only becomes
            // active when the target accepts via DIP_RESPOND_OFFER.
            const result = createOffer(world, factionId, {
                kind: 'treaty',
                toFactionId: payload.targetFactionId,
                treatyType: payload.treatyType,
            });
            if (!result.success) recordOrderFailure(world, factionId, actionId, result.message);
            else {
                evaluateSupportAndApply(world, factionId, 'treaty', payload.targetFactionId);
                console.log(`[Order] ${factionId} proposed ${payload.treatyType} to ${payload.targetFactionId}`);
            }
            break;
        }

        case 'DIP_DEMAND_TRIBUTE': {
            const result = createOffer(world, factionId, {
                kind: 'tribute_demand',
                toFactionId: payload.targetFactionId,
                tributeResourceType: 'credits',
                tributeAmountPerTick: payload.amount,
            });
            if (!result.success) recordOrderFailure(world, factionId, actionId, result.message);
            else {
                evaluateSupportAndApply(world, factionId, 'tribute_demand', payload.targetFactionId);
                console.log(`[Order] ${factionId} demanded tribute from ${payload.targetFactionId}`);
            }
            break;
        }

        case 'DIP_TRADE_PACT': {
            const result = createOffer(world, factionId, {
                kind: 'trade_pact',
                toFactionId: payload.targetFactionId,
                resource: payload.resource,
                volumePerHour: payload.volume,
            });
            if (!result.success) recordOrderFailure(world, factionId, actionId, result.message);
            else {
                evaluateSupportAndApply(world, factionId, 'trade_pact', payload.targetFactionId);
                console.log(`[Order] ${factionId} proposed trade pact to ${payload.targetFactionId}`);
            }
            break;
        }

        case 'BUT_DEPLOY_CHAMPION': {
            const result = deployChampion(world, factionId, payload.championId, payload.targetId);
            if (!result.success) recordOrderFailure(world, factionId, actionId, result.message);
            else console.log(`[Order] ${factionId} called ${payload.championId} upon ${payload.targetId}`);
            break;
        }

        case 'SAR_ADMINISTER_SERUM': {
            // The gate above already refused non-Sarrak and mid-withdrawal doses.
            if (administerSerum(world, factionId)) {
                console.log(`[Order] ${factionId} administered the Divine Serum to its legions`);
            } else {
                recordOrderFailure(world, factionId, actionId, 'The rite could not be performed.');
            }
            break;
        }

        case 'DIP_OFFER_CONTRACT': {
            const result = createOffer(world, factionId, {
                kind: 'mercenary_contract',
                toFactionId: payload.targetFactionId,
                contractTerms: {
                    resourceKey: String(payload.resourceKey || 'CREDITS').toUpperCase(),
                    retainerPerTick: Number(payload.retainerPerTick),
                    termSeconds: Number(payload.termSeconds),
                    againstFactionId: payload.againstFactionId,
                },
            });
            if (!result.success) recordOrderFailure(world, factionId, actionId, result.message);
            else {
                // Evaluated domestically as a commercial accord: DiplomaticActionKind
                // is exhaustive over MANDATE_KIND_BY_ACTION, and a retainer is the
                // same sort of act to a parliament as any other paid agreement.
                evaluateSupportAndApply(world, factionId, 'trade_pact', payload.targetFactionId);
                console.log(`[Order] ${factionId} offered a mercenary contract to ${payload.targetFactionId}`);
            }
            break;
        }

        case 'ECON_ASSIGN_ESCORTS': {
            const route = world.economy.tradeRoutes?.get(payload.routeId);
            if (!route) {
                recordOrderFailure(world, factionId, actionId, 'Trade route not found.');
                break;
            }
            const agreement = world.economy.tradeAgreements?.get(route.agreementId);
            if (!agreement || (agreement.aFactionId !== factionId && agreement.bFactionId !== factionId)) {
                recordOrderFailure(world, factionId, actionId, 'You are not a party to this trade route.');
                break;
            }
            route.escortLevel = Math.max(0, Math.min(8, Math.floor(payload.level ?? 0)));
            console.log(`[Order] Faction ${factionId} set escort level ${route.escortLevel} on route ${route.id}`);
            break;
        }

        case 'ECON_UPDATE_POLICY': {
             // payload: { updates }
             if (!world.economy.policies) world.economy.policies = new Map();
             let policy = world.economy.policies.get(factionId);
             if (!policy) {
                 policy = {
                     tariffsByResource: new Map(),
                     subsidiesByResource: new Map(),
                     sanctions: new Set(),
                     embargoes: [],
                     chokepointRules: new Map(),
                     productionFocus: null
                 };
                 world.economy.policies.set(factionId, policy);
             }
             if (payload.updates.tariffs) {
                 payload.updates.tariffs.forEach((t: any) => policy.tariffsByResource.set(t.resource, t.value));
             }
             if (payload.updates.subsidies) {
                 payload.updates.subsidies.forEach((s: any) => policy.subsidiesByResource.set(s.resource, s.value));
             }
             if (payload.updates.sanctions) {
                 payload.updates.sanctions.forEach((fid: string) => policy.sanctions.add(fid));
             }
             if (payload.updates.embargoes) {
                 for (const emb of payload.updates.embargoes) {
                     const existing = policy.embargoes.findIndex((e: any) => e.factionId === emb.factionId);
                     if (existing >= 0) policy.embargoes[existing] = emb;
                     else policy.embargoes.push(emb);
                 }
             }
             console.log(`[Order] Faction ${factionId} updated Economic Policy`);
             break;
        }

        case 'ECON_SET_FOCUS': {
             if (!world.economy.policies) world.economy.policies = new Map();
             let policy = world.economy.policies.get(factionId);
             if (!policy) {
                 policy = {
                     tariffsByResource: new Map(),
                     subsidiesByResource: new Map(),
                     sanctions: new Set(),
                     embargoes: [],
                     chokepointRules: new Map(),
                     productionFocus: null
                 };
                 world.economy.policies.set(factionId, policy);
             }
             policy.productionFocus = payload.resource;
             console.log(`[Order] Faction ${factionId} set Production Focus to ${payload.resource}`);
             break;
        }

        case 'ECON_MARKET_BUY':
        case 'ECON_MARKET_SELL': {
            const side = actionId === 'ECON_MARKET_BUY' ? 'buy' as const : 'sell' as const;
            const result = executeMarketOrder(world, factionId, side, payload.resource, payload.amount, payload.planetId);
            if (!result.success) {
                recordOrderFailure(world, factionId, actionId, result.reason ?? 'Market order failed.');
            } else {
                console.log(`[Order] Faction ${factionId} ${side} ${result.unitsFilled} ${payload.resource} @ ${result.pricePerUnit?.toFixed(2)} (Δ credits ${Math.round(result.creditsDelta ?? 0)})`);
            }
            break;
        }

        case 'ECON_ESTABLISH_ROUTE':
        case 'TRADE_ESTABLISH_ROUTE': {
            // Old route orders: they deleted the fleet they named and built
            // nothing. Routes are run by freighters now (CIV_SET_TRADE_ROUTE).
            refundOrderCost(world, factionId, actionId);
            recordOrderFailure(world, factionId, actionId,
                'Trade routes are run by freighters: build one at a shipyard and set its route from its card in Military → Forces.');
            return;
        }

        case 'MIL_ESTABLISH_GARRISON': {
             const planet = world.construction.planets.get(payload.targetId);
             if (planet && planet.ownerId === factionId) {
                 planet.stability = Math.min(100, (planet.stability || 60) + 15);
                 planet.unrest = Math.max(0, (planet.unrest || 0) - 10);
                 console.log(`[Order] Faction ${factionId} established Garrison on ${planet.name}`);
             }
             break;
        }

        case 'ECON_ESTABLISH_COMPANY': {
             // payload: { baseName, headquartersSystemId, powers? }
             try {
                 const unlocked = new Set<string>(world.tech?.get?.(factionId)?.unlockedTechIds ?? []);
                 const company = charterNewCompany(
                     world.corporate,
                     payload.baseName,
                     factionId,
                     payload.headquartersSystemId,
                     payload.powers ?? [CharterPower.MONOPOLY],
                     world.nowSeconds,
                     unlocked
                 );
                 console.log(`[Order] Faction ${factionId} chartered "${company.charter.fullName}" (HQ ${company.headquartersSystemId})`);
             } catch (e: any) {
                 recordOrderFailure(world, factionId, actionId, e.message ?? 'Charter failed.');
             }
             break;
        }

        case 'ECON_INVEST_COMPANY': {
             // payload: { companyId, amount } — buys newly issued shares at the
             // current share price; capital lands in the company treasury.
             const company = world.corporate?.companies?.get?.(payload.companyId);
             if (!company) { recordOrderFailure(world, factionId, actionId, 'Company not found.'); break; }
             const amount = Math.max(0, Number(payload.amount) || 0);
             const reserves = world.economy.factions.get(factionId)?.reserves;
             if (!reserves || (reserves['CREDITS'] ?? 0) < amount || amount <= 0) {
                 recordOrderFailure(world, factionId, actionId, 'Insufficient credits for investment.');
                 break;
             }
             const shares = Math.floor(amount / Math.max(0.01, company.sharePrice));
             if (shares <= 0) { recordOrderFailure(world, factionId, actionId, 'Investment too small for a single share.'); break; }
             reserves['CREDITS'] -= amount;
             issueNewShares(
                 company, shares, factionId, company.sharePrice,
                 getOrCreateFactionState(world.corporate, factionId),
                 world.corporate.eventLog, world.nowSeconds
             );
             console.log(`[Order] Faction ${factionId} invested ${amount} in ${company.charter.fullName} (${shares} shares)`);
             break;
        }

        case 'ECON_LIQUIDATE_COMPANY': {
             const company = world.corporate?.companies?.get?.(payload.companyId);
             if (!company) { recordOrderFailure(world, factionId, actionId, 'Company not found.'); break; }
             if (company.foundingFactionId !== factionId) {
                 recordOrderFailure(world, factionId, actionId, 'Only the founding faction can liquidate a company.');
                 break;
             }
             // Distribute remaining treasury to shareholders pro-rata, then dissolve.
             const totalShares = Math.max(1, company.sharesOutstanding);
             for (const [holderId, shares] of Object.entries(company.shareholders)) {
                 if ((shares as number) <= 0) continue;
                 const payout = company.treasury * ((shares as number) / totalShares);
                 const holderReserves = world.economy.factions.get(holderId)?.reserves;
                 if (holderReserves && payout > 0) holderReserves['CREDITS'] = (holderReserves['CREDITS'] ?? 0) + payout;
                 const st = world.corporate.factionStates.get(holderId);
                 if (st) {
                     delete st.companySharesOwned[company.id];
                     st.charteredCompanyIds = st.charteredCompanyIds.filter((id: string) => id !== company.id);
                 }
             }
             world.corporate.companies.delete(company.id);
             console.log(`[Order] Faction ${factionId} liquidated ${company.charter.fullName} (treasury ${Math.round(company.treasury)} distributed)`);
             break;
        }

        case 'ECON_GRANT_MONOPOLY': {
             // payload: { companyId, resource, systemIds }
             const company = world.corporate?.companies?.get?.(payload.companyId);
             if (!company) { recordOrderFailure(world, factionId, actionId, 'Company not found.'); break; }
             if (company.foundingFactionId !== factionId) {
                 recordOrderFailure(world, factionId, actionId, 'Only the founding faction can grant monopolies.');
                 break;
             }
             const systemIds: string[] = payload.systemIds ?? (payload.systemId ? [payload.systemId] : []);
             if (systemIds.length === 0) { recordOrderFailure(world, factionId, actionId, 'No systems specified.'); break; }
             grantMonopolyRight(company, payload.resource, systemIds, world.corporate.eventLog, world.nowSeconds);
             console.log(`[Order] Faction ${factionId} granted ${payload.resource} monopoly in ${systemIds.length} system(s) to ${company.charter.fullName}`);
             break;
        }

        case 'ECON_ISSUE_SHARES': {
             // payload: { companyId, shareCount, pricePerShare? } — buyer is the issuer faction.
             const company = world.corporate?.companies?.get?.(payload.companyId);
             if (!company) { recordOrderFailure(world, factionId, actionId, 'Company not found.'); break; }
             const shareCount = Math.max(0, Math.floor(Number(payload.shareCount) || 0));
             const price = Number(payload.pricePerShare) > 0 ? Number(payload.pricePerShare) : company.sharePrice;
             const cost = shareCount * price;
             const reserves = world.economy.factions.get(factionId)?.reserves;
             if (shareCount <= 0) { recordOrderFailure(world, factionId, actionId, 'Share count must be positive.'); break; }
             if (!reserves || (reserves['CREDITS'] ?? 0) < cost) {
                 recordOrderFailure(world, factionId, actionId, `Insufficient credits: need ${Math.ceil(cost)}.`);
                 break;
             }
             reserves['CREDITS'] -= cost;
             issueNewShares(
                 company, shareCount, factionId, price,
                 getOrCreateFactionState(world.corporate, factionId),
                 world.corporate.eventLog, world.nowSeconds
             );
             console.log(`[Order] Faction ${factionId} bought ${shareCount} new shares of ${company.charter.fullName} @ ${price.toFixed(2)}`);
             break;
        }

        case 'ECON_COMMAND_PRIVATEERS': {
             const company = world.corporate?.companies?.get?.(payload.companyId);
             if (!company) { recordOrderFailure(world, factionId, actionId, 'Company not found.'); break; }
             if (company.foundingFactionId !== factionId) {
                 recordOrderFailure(world, factionId, actionId, 'Only the founding faction can command privateers.');
                 break;
             }
             try {
                 commandPrivateers(company, world.corporate.eventLog, world.nowSeconds);
                 console.log(`[Order] ${company.charter.fullName} expanded privateer fleet to ${company.privateFleetSize}`);
             } catch (e: any) {
                 recordOrderFailure(world, factionId, actionId, e.message ?? 'Privateer expansion failed.');
             }
             break;
        }

        case 'ECON_TAX_COLONIES': {
             const company = world.corporate?.companies?.get?.(payload.companyId);
             if (!company) { recordOrderFailure(world, factionId, actionId, 'Company not found.'); break; }
             if (company.foundingFactionId !== factionId) {
                 recordOrderFailure(world, factionId, actionId, 'Only the founding faction can tax the company.');
                 break;
             }
             try {
                 const amount = collectCorporateTax(
                     company,
                     getOrCreateFactionState(world.corporate, factionId),
                     world.corporate.eventLog,
                     world.nowSeconds
                 );
                 const reserves = world.economy.factions.get(factionId)?.reserves;
                 if (reserves) reserves['CREDITS'] = (reserves['CREDITS'] ?? 0) + amount;
                 console.log(`[Order] Faction ${factionId} taxed ${company.charter.fullName} for ${Math.round(amount)} credits`);
             } catch (e: any) {
                 recordOrderFailure(world, factionId, actionId, e.message ?? 'Corporate tax failed.');
             }
             break;
        }

        // ─── Charter Corporations ────────────────────────────────────────────

        case 'CORP_FOUND_CHARTER': {
             // payload: { baseName, headquartersSystemId, mission, territory,
             //            rights[], ownership{}, profitShareToState, foundingCapital }
             // grantCharter is the one implementation — AI governments charter
             // through it too (lib/ai/charter-ai.ts).
             const terms: CharterTerms = {
                 mission: payload.mission ?? 'trade',
                 territory: payload.territory ?? 'domestic',
                 rights: Array.isArray(payload.rights) ? payload.rights : [],
                 ownership: payload.ownership ?? { government: 100, privateInvestors: 0, foreignInvestors: 0, publicShares: 0 },
                 profitShareToState: Number(payload.profitShareToState ?? 0.15),
                 termDays: payload.termDays === undefined ? undefined : Number(payload.termDays),
             };
             const result = grantCharter(world, factionId, {
                 baseName: payload.baseName ?? '',
                 headquartersSystemId: payload.headquartersSystemId,
                 terms,
                 foundingCapital: payload.foundingCapital,
             });
             if (!result.ok) { recordOrderFailure(world, factionId, actionId, result.error); break; }
             const company = result.company;
             console.log(`[Order] Faction ${factionId} chartered "${company.charter.fullName}" — ${terms.mission}/${terms.territory}, ${terms.rights.length} rights, personality ${company.personality}`);
             break;
        }

        case 'CORP_RESPOND_DEMAND': {
             const corp = ensureCorporateState(world);
             const demand = corp.demands.get(payload.demandId);
             if (!demand) { recordOrderFailure(world, factionId, actionId, 'That demand is no longer on the table.'); break; }
             if (demand.factionId !== factionId) {
                 recordOrderFailure(world, factionId, actionId, 'That demand was not addressed to your government.');
                 break;
             }
             const response = payload.response as DemandResponse;
             if (!['accept', 'reject', 'negotiate'].includes(response)) {
                 recordOrderFailure(world, factionId, actionId, 'Unknown response.');
                 break;
             }
             const result = resolveDemand(corp, payload.demandId, response, world, world.nowSeconds);
             if (!result.ok) { recordOrderFailure(world, factionId, actionId, result.error); break; }
             console.log(`[Order] Faction ${factionId} ${response}ed corporate demand ${demand.type}`);
             break;
        }

        case 'CORP_RESPOND_PROPOSAL': {
             const corp = ensureCorporateState(world);
             const proposal = corp.megaprojects.get(payload.proposalId);
             if (!proposal) { recordOrderFailure(world, factionId, actionId, 'That proposal is no longer on the table.'); break; }
             if (proposal.factionId !== factionId) {
                 recordOrderFailure(world, factionId, actionId, 'That proposal was not put to your government.');
                 break;
             }
             const response = payload.response as ProposalResponse;
             if (!['approve', 'delay', 'modify', 'reject'].includes(response)) {
                 recordOrderFailure(world, factionId, actionId, 'Unknown response.');
                 break;
             }
             const result = respondToMegaproject(corp, payload.proposalId, response, world, world.nowSeconds);
             if (!result.ok) { recordOrderFailure(world, factionId, actionId, result.error); break; }
             console.log(`[Order] Faction ${factionId} ${response}d megaproject "${proposal.name}"`);
             break;
        }

        case 'CORP_RESOLVE_CRISIS': {
             const corp = ensureCorporateState(world);
             const crisis = corp.crises.get(payload.crisisId);
             if (!crisis) { recordOrderFailure(world, factionId, actionId, 'That crisis is no longer live.'); break; }
             if (crisis.factionId !== factionId) {
                 recordOrderFailure(world, factionId, actionId, 'That crisis is not yours to settle.');
                 break;
             }
             const result = resolveCorporateCrisis(corp, payload.crisisId, payload.optionId, world, world.nowSeconds);
             if (!result.ok) { recordOrderFailure(world, factionId, actionId, result.error); break; }
             console.log(`[Order] Faction ${factionId} settled corporate crisis ${crisis.type} via ${payload.optionId}`);
             break;
        }

        case 'CORP_BUY_SHARES': {
             const corp = ensureCorporateState(world);
             const result = buyShares(corp, world, payload.companyId, factionId, Number(payload.shareCount) || 0, world.nowSeconds);
             if (!result.ok) { recordOrderFailure(world, factionId, actionId, result.error); break; }
             console.log(`[Order] Faction ${factionId} bought ${result.shares} shares for ${Math.round(result.cost)}cr`);
             break;
        }

        case 'CORP_SELL_SHARES': {
             const corp = ensureCorporateState(world);
             const result = sellShares(corp, world, payload.companyId, factionId, Number(payload.shareCount) || 0, world.nowSeconds);
             if (!result.ok) { recordOrderFailure(world, factionId, actionId, result.error); break; }
             console.log(`[Order] Faction ${factionId} sold ${result.shares} shares for ${Math.round(result.proceeds)}cr`);
             break;
        }

        case 'CORP_HOSTILE_TAKEOVER': {
             const corp = ensureCorporateState(world);
             const result = hostileTakeover(corp, world, payload.companyId, factionId, world.nowSeconds);
             if (!result.ok) { recordOrderFailure(world, factionId, actionId, result.error); break; }
             console.log(`[Order] Faction ${factionId} bid ${Math.round(result.cost)}cr for control of ${payload.companyId} (control: ${result.controlled})`);
             break;
        }

        case 'CORP_MERGE': {
             const corp = ensureCorporateState(world);
             const result = mergeCompanies(corp, world, payload.survivorId, payload.absorbedId, factionId, world.nowSeconds);
             if (!result.ok) { recordOrderFailure(world, factionId, actionId, result.error); break; }
             console.log(`[Order] Faction ${factionId} merged ${payload.absorbedId} into ${payload.survivorId}`);
             break;
        }

        case 'CORP_SET_HOST_POLICY': {
             const corp = ensureCorporateState(world);
             const result = setHostPolicy(
                 corp, world, factionId, payload.companyId,
                 payload.stance, Number(payload.tariffRate) || 0, world.nowSeconds
             );
             if (!result.ok) { recordOrderFailure(world, factionId, actionId, result.error); break; }
             console.log(`[Order] Faction ${factionId} set policy '${payload.stance}' for foreign company ${payload.companyId}`);
             break;
        }

        case 'CORP_NATIONALIZE': {
             // The state seizes the company outright. Expensive in political
             // capital and in every relationship the company was part of.
             const result = nationalizeCompany(world, factionId, payload.companyId);
             if (!result.ok) { recordOrderFailure(world, factionId, actionId, result.error); break; }
             console.log(`[Order] Faction ${factionId} nationalised ${result.company.charter.fullName}`);
             break;
        }

        case 'CORP_REVOKE_CHARTER': {
             const corp = ensureCorporateState(world);
             const company = corp.companies.get(payload.companyId);
             if (!company) { recordOrderFailure(world, factionId, actionId, 'Company not found.'); break; }
             if (company.foundingFactionId !== factionId) {
                 recordOrderFailure(world, factionId, actionId, 'Only the chartering government can revoke a charter.');
                 break;
             }
             const revokeCost = 25 + Math.round((company.influence ?? 0) * 0.4);
             if (!spendPoliticalCapital(world, factionId, revokeCost, `revoking the ${company.charter.baseName} charter`)) {
                 recordOrderFailure(world, factionId, actionId, `Revoking this charter costs ${revokeCost} political capital.`);
                 break;
             }
             // Mid-break, how far gone the board is decides what the revocation
             // does: under half the rogue clock it ends the break; past it the
             // board ignores the revocation and leaves at the next cycle.
             const wasRogue = Boolean(company.hasGoneRogue);
             const againstRogue = revokeAgainstRogue(world, company);
             if (againstRogue !== 'hastened') company.charterRevocationPending = true;
             company.loyalty = Math.max(0, (company.loyalty ?? 50) - 30);
             company.autonomyLevel = Math.min(100, company.autonomyLevel + 15);
             corp.eventLog.push({
                 type: 'charter_revoked',
                 companyId: company.id,
                 payload: { reason: 'Revoked by the chartering government', politicalCapital: revokeCost, againstRogue },
                 timestamp: world.nowSeconds,
             });
             chronicle.record(world, {
                 type: 'charter_revoked',
                 actorIds: [factionId],
                 location: company.headquartersSystemId,
                 facts: { companyName: company.charter.fullName, wasRogue, rogueOutcome: againstRogue },
             });
             console.log(`[Order] Faction ${factionId} revoked the charter of ${company.charter.fullName}${wasRogue ? ` (rogue: ${againstRogue})` : ''}`);
             break;
        }

        case 'CORP_GRANT_RIGHT':
        case 'CORP_REVOKE_RIGHT': {
             const corp = ensureCorporateState(world);
             const company = corp.companies.get(payload.companyId);
             if (!company) { recordOrderFailure(world, factionId, actionId, 'Company not found.'); break; }
             if (company.foundingFactionId !== factionId) {
                 recordOrderFailure(world, factionId, actionId, 'Only the chartering government can amend a charter.');
                 break;
             }
             const right = payload.right as CorporateRight;
             const def = RIGHT_DEFS[right];
             if (!def) { recordOrderFailure(world, factionId, actionId, 'Unknown charter right.'); break; }

             const granting = actionId === 'CORP_GRANT_RIGHT';
             const has = (company.rights ?? []).includes(right);
             if (!granting && company.boardIndependent) {
                 recordOrderFailure(world, factionId, actionId, 'The board no longer answers to the ministry; rights it holds cannot be struck out.');
                 break;
             }
             if (granting && has) { recordOrderFailure(world, factionId, actionId, 'The charter already grants that right.'); break; }
             if (!granting && !has) { recordOrderFailure(world, factionId, actionId, 'The charter does not grant that right.'); break; }

             // Amending a charter costs the same capital either way — writing a
             // right in is a concession, writing one out is a fight.
             if (!spendPoliticalCapital(world, factionId, def.charterCost, `amending the ${company.charter.baseName} charter`)) {
                 recordOrderFailure(world, factionId, actionId, `Amending the charter costs ${def.charterCost} political capital.`);
                 break;
             }
             company.rights = granting
                 ? [...(company.rights ?? []), right]
                 : (company.rights ?? []).filter(r => r !== right);
             company.charter.powers = derivePowersFromRights(company.rights);
             company.loyalty = Math.max(0, Math.min(100, (company.loyalty ?? 50) + (granting ? 8 : -12)));
             if (!granting) company.autonomyLevel = Math.min(100, company.autonomyLevel + 4);
             company.influence = computeInfluence(company);
             company.standing = computeStanding(company);
             console.log(`[Order] Faction ${factionId} ${granting ? 'granted' : 'revoked'} right '${right}' for ${company.charter.fullName}`);
             break;
        }

        case 'CORP_SET_PROFIT_SHARE': {
             const corp = ensureCorporateState(world);
             const company = corp.companies.get(payload.companyId);
             if (!company) { recordOrderFailure(world, factionId, actionId, 'Company not found.'); break; }
             if (company.foundingFactionId !== factionId) {
                 recordOrderFailure(world, factionId, actionId, 'Only the chartering government sets the profit share.');
                 break;
             }
             const next = Math.max(0, Math.min(0.6, Number(payload.profitShareToState) || 0));
             const previous = company.profitShareToState ?? 0.15;
             const delta = next - previous;
             // Raising the state's cut is a tax rise on a political actor.
             if (delta > 0 && company.boardIndependent) {
                 recordOrderFailure(world, factionId, actionId, 'The board no longer answers to the ministry; the state cannot raise its own share.');
                 break;
             }
             if (delta > 0) {
                 const cost = Math.ceil(delta * 100);
                 if (!spendPoliticalCapital(world, factionId, cost, `raising the state share in ${company.charter.baseName}`)) {
                     recordOrderFailure(world, factionId, actionId, `Raising the state's share costs ${cost} political capital.`);
                     break;
                 }
                 company.loyalty = Math.max(0, (company.loyalty ?? 50) - delta * 120);
                 company.autonomyLevel = Math.min(100, company.autonomyLevel + delta * 40);
             } else if (delta < 0) {
                 company.loyalty = Math.min(100, (company.loyalty ?? 50) + Math.abs(delta) * 80);
             }
             company.profitShareToState = next;
             company.standing = computeStanding(company);
             console.log(`[Order] Faction ${factionId} set ${company.charter.fullName} profit share to ${(next * 100).toFixed(0)}%`);
             break;
        }

        case 'CORP_SUBSIDIZE': {
             const corp = ensureCorporateState(world);
             const company = corp.companies.get(payload.companyId);
             if (!company) { recordOrderFailure(world, factionId, actionId, 'Company not found.'); break; }
             const amount = Math.max(0, Math.floor(Number(payload.amount) || 0));
             if (amount <= 0) { recordOrderFailure(world, factionId, actionId, 'Subsidy must be positive.'); break; }
             const subsidyReserves = world.economy.factions.get(factionId)?.reserves;
             if (!subsidyReserves || (subsidyReserves['CREDITS'] ?? 0) < amount) {
                 recordOrderFailure(world, factionId, actionId, 'Insufficient credits for the subsidy.');
                 break;
             }
             subsidyReserves['CREDITS'] -= amount;
             company.treasury += amount;
             // Money buys goodwill, and a little of the leash back.
             company.loyalty = Math.min(100, (company.loyalty ?? 50) + Math.min(15, amount / 4_000));
             company.autonomyLevel = Math.max(0, company.autonomyLevel - Math.min(6, amount / 12_000));
             company.standing = computeStanding(company);
             console.log(`[Order] Faction ${factionId} subsidised ${company.charter.fullName} with ${amount}cr`);
             break;
        }

        case 'CORP_RESPOND_RENEWAL': {
             const corp = ensureCorporateState(world);
             const renewal = corp.renewals.get(payload.renewalId);
             if (!renewal) { recordOrderFailure(world, factionId, actionId, 'That renewal is no longer on the table.'); break; }
             if (renewal.factionId !== factionId) {
                 recordOrderFailure(world, factionId, actionId, 'That charter is not yours to renew.');
                 break;
             }
             const response = payload.response as RenewalResponse;
             if (!['company_terms', 'as_written', 'state_terms', 'lapse'].includes(response)) {
                 recordOrderFailure(world, factionId, actionId, 'Unknown response.');
                 break;
             }
             const result = resolveRenewal(world, payload.renewalId, response);
             if (!result.ok) { recordOrderFailure(world, factionId, actionId, result.error); break; }
             console.log(`[Order] Faction ${factionId} answered renewal ${payload.renewalId} with ${response}: ${result.outcome}`);
             break;
        }

        case 'CORP_REFLAG': {
             // A foreign majority holder moves the charter to its own flag.
             const result = reflagCharter(world, factionId, payload.companyId);
             if (!result.ok) { recordOrderFailure(world, factionId, actionId, result.error); break; }
             console.log(`[Order] Faction ${factionId} reflagged ${result.company.charter.fullName}`);
             break;
        }

        case 'CORP_BORROW': {
             // The state draws on a banking company it chartered.
             const result = drawStateLoan(world, factionId, payload.companyId, Number(payload.amount) || 0);
             if (!result.ok) { recordOrderFailure(world, factionId, actionId, result.error); break; }
             console.log(`[Order] Faction ${factionId} borrowed ${result.amount}cr from ${payload.companyId} (owes ${Math.round(result.owed)})`);
             break;
        }

        case 'FACTION_JOIN': {
             console.log(`[Order] New Faction Join: ${payload.name}`);
             if (!world.factions) (world as any).factions = new Map();
             (world as any).factions.set(factionId, { id: factionId, name: payload.name, resources: {} });
             break;
        }

        case 'PLANET_CLAIM': {
             // Colonization: unowned, surveyed worlds only — owned worlds must
             // be taken by invasion. The registry cost was already charged by
             // chargeOrderCost, so a refused claim must refund it.
             const result = settleWorld(world, factionId, payload?.planetId); // lands as a Settlement-tier outpost
             if (!result.ok) {
                 refundOrderCost(world, factionId, 'PLANET_CLAIM');
                 recordOrderFailure(world, factionId, 'PLANET_CLAIM', result.reason ?? 'Colonization failed.');
                 return;
             }
             break;
        }

        case 'EXPLORE_ISSUE_ORDER': {
             // payload: { fleetId, targetSystemId, mode: 'ping' | 'scan' | 'survey' }
             // The registry cost was charged centrally before this switch, so
             // every refusal below must refund — a refused order is never billed.
             const refuse = (reason: string) => {
                 refundOrderCost(world, factionId, 'EXPLORE_ISSUE_ORDER');
                 recordOrderFailure(world, factionId, 'EXPLORE_ISSUE_ORDER', reason);
             };
             const { fleetId, targetSystemId, mode } = payload ?? {};
             const fleet = world.movement.fleets.get(fleetId);
             if (!fleet || fleet.factionId !== factionId) {
                 refuse('No such fleet under your command.');
                 return;
             }
             if (!['ping', 'scan', 'survey'].includes(mode)) {
                 refuse(`Unknown exploration mode: ${mode}`);
                 return;
             }
             const target = world.movement.systems.get(targetSystemId);
             if (!target) {
                 refuse('No such system.');
                 return;
             }
             // Scans and surveys need the fleet on-site or one hyperlane hop
             // out; a ping can reach anywhere sensors do.
             // An exploration ship aboard reaches two hops.
             const hasExplorer = civilianCount(fleet.composition, 'explorer') > 0;
             if (mode !== 'ping') {
                 const inSystem = fleet.currentSystemId === targetSystemId;
                 const adjacent = (target.hyperlaneNeighbors ?? []).includes(fleet.currentSystemId);
                 const twoHops = hasExplorer && !!fleet.currentSystemId && (target.hyperlaneNeighbors ?? []).some((n: string) =>
                     (world.movement.systems.get(n)?.hyperlaneNeighbors ?? []).includes(fleet.currentSystemId!));
                 if (!inSystem && !adjacent && !twoHops) {
                     refuse(`${target.name ?? targetSystemId} is beyond ${fleet.name ?? 'the fleet'}'s sensor reach — move within ${hasExplorer ? 'two hyperlanes' : 'one hyperlane'} first.`);
                     return;
                 }
             }
             // One in-flight order per (faction, system): the client disables
             // the button while an order runs, but the worker is authoritative —
             // without this, every extra click through a stale UI bills 500cr.
             const inFlight = world.movement.explorationOrders.some((o: any) =>
                 o.targetSystemId === targetSystemId &&
                 (o.factionId === factionId || world.movement.fleets.get(o.fleetId)?.factionId === factionId));
             if (inFlight) {
                 refuse(`An exploration order for ${target.name ?? targetSystemId} is already underway.`);
                 return;
             }
             const order = issueExploreOrder(fleetId, targetSystemId, mode, world.movement, hasExplorer ? EXPLORER_TIME_FACTOR : 1);
             if (!order) {
                 refuse('Could not issue exploration order.');
                 return;
             }
             console.log(`[Order] ${factionId} began ${mode} of ${target.name ?? targetSystemId} with ${fleet.name ?? fleetId}.`);
             break;
        }

        case 'EXPLORE_RELAY_PING': {
             // payload: { targetSystemId }
             // A sensor ping bounced from the nearest shipyard: no fleet needed,
             // priced by distance. The registry cost is empty, so nothing was
             // charged centrally — quote, check and deduct here, and only after
             // every refusal below, so a refused ping never bills.
             const { targetSystemId } = payload ?? {};
             const target = world.movement.systems.get(targetSystemId);
             if (!target) {
                 recordOrderFailure(world, factionId, actionId, 'No such system.');
                 return;
             }
             const stage = world.movement.factionVisibility.get(factionId)?.[targetSystemId]?.revealStage ?? 'unknown';
             if (stage !== 'unknown') {
                 recordOrderFailure(world, factionId, actionId,
                     `${target.name ?? targetSystemId} is already charted — bring a fleet within one jump to scan or survey it.`);
                 return;
             }
             const inFlight = world.movement.explorationOrders.some((o: any) =>
                 o.targetSystemId === targetSystemId &&
                 (o.factionId === factionId || world.movement.fleets.get(o.fleetId)?.factionId === factionId));
             if (inFlight) {
                 recordOrderFailure(world, factionId, actionId,
                     `An exploration order for ${target.name ?? targetSystemId} is already underway.`);
                 return;
             }
             const quote = quoteRelayPing(world, factionId, targetSystemId);
             const reserves = world.economy?.factions?.get?.(factionId)?.reserves as Record<string, number> | undefined;
             if (reserves && reserves.CREDITS !== undefined && (reserves.CREDITS ?? 0) < quote.credits) {
                 recordOrderFailure(world, factionId, actionId,
                     `Relay ping of ${target.name ?? targetSystemId} costs ${quote.credits} credits (${quote.jumps} jumps from your nearest yard); the treasury holds ${Math.floor(reserves.CREDITS ?? 0)}.`);
                 return;
             }
             if (reserves && reserves.CREDITS !== undefined) reserves.CREDITS -= quote.credits;
             issueRelayPing(factionId, targetSystemId, quote.anchorSystemId, quote.credits, world.movement);
             console.log(`[Order] ${factionId} relay-pinged ${target.name ?? targetSystemId} from ${quote.anchorSystemId ?? 'nowhere'} (${quote.jumps} jumps, ${quote.credits}cr).`);
             break;
        }

        case 'DISCOURSE_POST_OPINION': {
             // payload: { content, topic }
             console.log(`[Order] Faction ${factionId} posted opinion on ${payload.topic}`);
             break;
        }

        case 'DISCOURSE_VOTE_OPINION': {
             console.log(`[Order] Faction ${factionId} voted on discourse ${payload.opinionId}`);
             break;
        }

        case 'AIR_LAUNCH_SORTIE': {
            const { parentBaseId, targetId, missionType, numInterceptors, numBombers } = payload;
            const parent = world.movement.fleets.get(parentBaseId); // To support planets we'd check economy.planets
            if (parent && parent.factionId === factionId) {
                // Validate they have enough planes
                const comp = parent.composition || {};
                const availableInts = comp['interceptor'] || 0;
                const availableBombers = comp['bomber'] || 0;

                if (availableInts >= numInterceptors && availableBombers >= numBombers) {
                    // Deduct
                    if (numInterceptors > 0) comp['interceptor'] = availableInts - numInterceptors;
                    if (numBombers > 0) comp['bomber'] = availableBombers - numBombers;

                    // Spawn sortie
                    const sortieId = `sortie-${Date.now()}`;
                    world.movement.sorties.set(sortieId, {
                        id: sortieId,
                        factionId,
                        parentBaseId,
                        missionType,
                        composition: { interceptor: numInterceptors, bomber: numBombers },
                        originSystemId: parent.destinationSystemId || '', 
                        targetId,
                        status: 'outbound',
                        maxRadius: payload.maxRadius || 2, // Default 2 jump limit
                        currentSystemId: parent.destinationSystemId || '',
                        launchedAt: world.nowSeconds
                    });
                    console.log(`[Tick Worker] Launched Air Sortie ${sortieId} from ${parentBaseId} to execute ${missionType}`);
                }
            }
            break;
        }

        case 'INFRA_UPGRADE': {
            // payload: { planetId, serviceId }
            const planet = world.economy.planets.get(payload.planetId);
            if (planet && planet.factionId === factionId) {
                if (planet.services) {
                    const svc = planet.services[payload.serviceId];
                    if (svc) {
                        svc.level += 1;
                        console.log(`[Tick Worker] Upgraded ${svc.serviceId} on planet ${payload.planetId} to level ${svc.level}.`);
                    }
                }
            }
            break;
        }

        case 'INTERNAL_PURGE_FACTION': {
             // payload: { targetFactionId }
             // In a full impl, remove faction or reduce their influence.
             console.log(`[Order] Faction ${factionId} purged internal branch ${payload.targetFactionId}`);
             break;
        }

        case 'RENAME_PLANET': {
            // payload: { planetId, newName }
            // Rename BOTH planet records — economy and construction hold separate
            // copies, and renaming only one made the new name show in some panels
            // but not on the map.
            const econPlanet = world.economy.planets.get(payload.planetId);
            if (econPlanet && econPlanet.factionId === factionId) {
                econPlanet.name = payload.newName;
            }
            const conPlanet = world.construction.planets.get(payload.planetId);
            if (conPlanet && conPlanet.ownerId === factionId) {
                conPlanet.name = payload.newName;
            }
            if (econPlanet || conPlanet) {
                console.log(`[Tick Worker] Faction ${factionId} renamed planet ${payload.planetId} to ${payload.newName}`);
            }
            break;
        }

        default:
            console.warn(`[Tick Worker] No worker-side handler for action: ${actionId}`);
    }
}

/**
 * Authoritative Tick: Evaluates all active planetary sieges using Ground Combat logic.
 * Phase 16: Uses GroundSiegeEngine for complex logistics and tactical stances.
 */
/**
 * A planet changes hands.
 *
 * This was three verbatim copies of the same five lines (capital district falls,
 * mop-up after the garrison is wiped, and the legacy abstract occupation timer),
 * which is how the bug below survived: the construction planet's ownerId moved
 * and the ECONOMY planet's factionId did not.
 *
 * PlanetProduction.factionId is what economy-service reads to credit taxes and
 * to attribute production, so every world ever conquered in this game kept
 * paying its former owner. That is not a Sarrak problem — it affects all
 * fourteen factions and every conquest since the siege system was written.
 */
function capturePlanet(world: GameWorldState, planet: any, attackerId: string, label: string) {
    // A camp world's inmates took the capital: the world breaks free.
    if (isInmatesId(attackerId)) { campBreaksFree(world, planet); return; }
    // A field battle on empty ground takes the field, not the planet.
    if (planet.siege?.contested || isEmptyWorld(planet)) {
        contestWon(world, planet, attackerId);
        return;
    }
    const previousOwnerId = planet.ownerId;
    const siege: GroundSiegeState | null = planet.siege ?? null;

    // Taking a world takes its archives (diffusion: conquest). Must run before
    // ownerId is overwritten — the previous owner is what makes spoils meaningful.
    absorbConqueredTechnology(world, attackerId, previousOwnerId, planet, world.nowSeconds);

    // A capital's rank belongs to the empire that gave it; the conqueror takes
    // a world. If it was the seat and a sector capital still stands, the
    // government flees there (lib/government/capitals.ts).
    const wasSeat = !!previousOwnerId && isSeat(world, planet);
    delete planet.capitalRank;

    planet.ownerId = attackerId;
    if (wasSeat) {
        const refuge = relocateFallenSeat(world, previousOwnerId, planet.systemId);
        if (refuge) {
            console.log(`[Tick Worker] ${previousOwnerId}: the seat at ${planet.name} fell; the government moves to ${refuge.name}.`);
            fireNotification({
                id: `seat-relocated-${previousOwnerId}-${world.nowSeconds}`,
                factionId: previousOwnerId,
                category: 'crisis',
                priority: 'urgent',
                title: 'THE GOVERNMENT FLEES',
                body: `${planet.name} has fallen. The government has moved to ${refuge.name}, which is now the seat.`,
                createdAt: new Date().toISOString(),
                read: false,
            });
        }
    }
    planet.isOccupied = false;
    // An outpost goes with its world: crises end, prisoners there go free or change keepers.
    try { outpostCaptured(world, planet, previousOwnerId, attackerId); } catch (e: any) { console.warn('[Tick Worker] outpostCaptured failed:', e.message); }

    // The winner's survivors garrison the world they took; the loser's
    // remnant is marched off as prisoners. This used to leave `planet.garrison`
    // untouched — the LOSER's garrison object, with the loser's ownerEmpireId
    // and leftover pool — while the invader's surviving formations simply
    // evaporated. The next invasion of a conquered world was then fought by
    // the previous owner's remnant on the new owner's behalf.
    {
        const formations = allPieces(siege?.districts);
        const positional = formations.length > 0;
        const survivors = positional ? tallySide(formations, 'attacker').comp : (siege?.attackerState.unitComposition ?? {});
        const beaten = positional ? tallySide(formations, 'defender').comp : (siege?.defenderState.unitComposition ?? {});
        if (siege) {
            siege.winner = attackerId;
            siege.endReason = 'OCCUPATION';
            const ledger = ensureLedger(world.combat ?? (world.combat = { recruitmentJobs: [] }));
            for (const [unitType, count] of Object.entries(beaten)) {
                if (!count || count <= 0) continue;
                ledger.groups.push({
                    id: `pow-${planet.id}-capture-${unitType}-${world.nowSeconds}`,
                    ownerEmpireId: previousOwnerId,
                    captorEmpireId: attackerId,
                    planetId: planet.id,
                    planetName: planet.name,
                    unitType: unitType as any,
                    count: Math.floor(count as number),
                    capturedAtSeconds: world.nowSeconds,
                });
            }
        }
        planet.garrison = defaultGarrison(planet, attackerId, survivors, siege?.defenderState.fortificationLevel ?? 0);
    }
    if (siege) {
        reportSiegeEvent(world, planet, siege, 'planet_lost',
            { surfaceHeld: Math.round(siege.defenderState.occupationProgress ?? 100) }, id => empireName(world, id));
    }
    planet.siege = null;
    planet.stability = Math.max(10, (planet.stability || 60) - 40);

    // The half that was missing. Without it the conqueror gets the territory and
    // the loser keeps the revenue.
    const economyPlanet = world.economy?.planets?.get(planet.id);
    if (economyPlanet) economyPlanet.factionId = attackerId;

    // The population does not leave when the flag changes — recompute who lives
    // here now, with the former owner's people still on the ground.
    refreshPlanetDemographics(world, planet, previousOwnerId);

    bumpMetric(world, attackerId, 'mil.planetsConquered');
    // Faction-specific bookkeeping; a no-op for everyone but the Sarrak.
    recordConquest(world, attackerId, planet.id, previousOwnerId);

    // The LOSER'S chamber convenes: a fallen world demands an answer — rally,
    // blame the generals, or purge them. A no-op for factions without politics.
    {
        const attacker: any = world.economy?.factions?.get?.(attackerId);
        openDebate(world, previousOwnerId, 'territory_lost', {
            aggressor: attacker?.name ?? attackerId,
            place: planet.name ?? planet.id,
        }, attackerId);
    }

    console.log(`[Tick Worker] ${label}: ${planet.name} taken by ${attackerId} (was ${previousOwnerId})`);
}

/**
 * The siege ends with the defender still standing: the invasion collapsed,
 * or the invader withdrew. The defender's formations are already the
 * garrison pool (the siege's defenderState IS planet.garrison); this clears
 * the siege flags on it and records the outcome. `withdrawingFleet`, when
 * given, takes the invader's survivors off-world as one army; without it the
 * survivors are prisoners of the defender.
 */
function endSiegeDefenderHolds(
    world: GameWorldState,
    planet: any,
    siege: GroundSiegeState,
    reason: 'ATTACKER_COLLAPSE' | 'RETREAT',
    withdrawingFleet?: any,
): void {
    siege.winner = siege.defenderEmpireId;
    siege.endReason = reason;
    const formations = allPieces(siege.districts);
    const survivors = formations.length
        ? tallySide(formations, 'attacker').comp
        : (siege.attackerState.unitComposition ?? {});
    const men = Object.values(survivors).reduce((s, n) => s + (n ?? 0), 0);
    if (men > 0 && withdrawingFleet) {
        if (!world.movement.armies) world.movement.armies = new Map();
        const armyId = `army-${siege.attackerEmpireId}-evac-${planet.id}-${world.nowSeconds}`;
        world.movement.armies.set(armyId, {
            id: armyId,
            factionId: siege.attackerEmpireId,
            name: `Survivors of ${planet.name}`,
            currentPlanetId: null,
            currentSystemId: planet.systemId,
            transportFleetId: withdrawingFleet.id,
            composition: { ...survivors },
            stance: 'fortified',
            strength: 1.0,
            basePower: 100,
            supplyLevel: 1.0,
            morale: Math.max(0, siege.attackerState.morale ?? 50),
            leaderId: undefined,
        } as any);
        withdrawingFleet.transportedArmyIds = [...(withdrawingFleet.transportedArmyIds ?? []), armyId];
        console.log(`[Tick Worker] ${men} invaders lift off ${planet.name} aboard ${withdrawingFleet.name ?? withdrawingFleet.id}`);
    } else if (men > 0 && !isPseudoEmpireId(siege.defenderEmpireId) && !isPseudoEmpireId(siege.attackerEmpireId)) {
        const ledger = ensureLedger(world.combat ?? (world.combat = { recruitmentJobs: [] }));
        for (const [unitType, count] of Object.entries(survivors)) {
            if (!count || count <= 0) continue;
            ledger.groups.push({
                id: `pow-${planet.id}-${reason.toLowerCase()}-${unitType}-${world.nowSeconds}`,
                ownerEmpireId: siege.attackerEmpireId,
                captorEmpireId: siege.defenderEmpireId,
                planetId: planet.id,
                planetName: planet.name,
                unitType: unitType as any,
                count: Math.floor(count as number),
                capturedAtSeconds: world.nowSeconds,
            });
        }
    }
    if (isInmatesId(siege.attackerEmpireId)) {
        if (planet.camp) { planet.camp.revolt = false; planet.camp.breakouts = (planet.camp.breakouts ?? 0) + 1; }
        const garrison: any = planet.garrison ?? siege.defenderState;
        garrison.isUnderSiege = false;
        garrison.siegeId = undefined;
        planet.garrison = garrison;
        planet.siege = null;
        notifyContest(world, planet, planet.ownerId, '', `${planet.name}: the revolt is crushed`,
            `The breakout on ${planet.name} was put down. The camp goes on.`, '');
        console.log(`[Tick Worker] CAMP REVOLT on ${planet.name} crushed.`);
        return;
    }
    if (isNativesId(siege.defenderEmpireId) && planet.natives) {
        // The people won: they go back to their villages, and remember.
        const held = formations.length ? tallySide(formations, 'defender').total : 0;
        planet.natives.warriors = Math.max(0, Math.round(held));
        planet.natives.status = 'free';
        planet.natives.relations[siege.attackerEmpireId] = 0;
        delete planet.garrison;
        notifyContest(world, planet, siege.attackerEmpireId, '', `${planet.name}: thrown back`,
            `The ${planet.natives.speciesName} drove our troops off ${planet.name}. None of ours came back.`, '');
        planet.siege = null;
        return;
    }
    if (siege.contested) {
        // No world to garrison: the holder's survivors stand as a field army.
        const held = formations.length ? tallySide(formations, 'defender').comp : (siege.defenderState.unitComposition ?? {});
        standAsArmy(world, planet, siege.defenderEmpireId, held, `Holders of ${planet.name}`);
        delete planet.garrison;
        notifyContest(world, planet, siege.defenderEmpireId, siege.attackerEmpireId, `${planet.name}: the ground is held`,
            `The attack on our position at ${planet.name} collapsed.`, `Our landing at ${planet.name} was thrown back.`);
        planet.siege = null;
        return;
    }
    const garrison: any = planet.garrison ?? siege.defenderState;
    garrison.isUnderSiege = false;
    garrison.siegeId = undefined;
    garrison.blockadedCycles = 0;
    planet.garrison = garrison;
    reportSiegeEvent(world, planet, siege, 'invasion_collapsed', { men: withdrawingFleet ? 0 : men }, id => empireName(world, id));
    planet.siege = null;
}

// ─── Contested ground (lib/combat/siege/contested-ground.ts) ────────────────

/** Put men on a world as a stationed field army (a contest's survivors). */
function standAsArmy(world: GameWorldState, planet: any, factionId: string, comp: Record<string, number | undefined>, name: string): void {
    const composition: Record<string, number> = {};
    let men = 0;
    for (const [type, n] of Object.entries(comp)) {
        const count = Math.max(0, Math.floor(Number(n) || 0));
        if (count > 0) { composition[type] = count; men += count; }
    }
    if (men <= 0) return;
    if (!world.movement.armies) world.movement.armies = new Map();
    const id = `army-${factionId}-field-${planet.id}-${world.nowSeconds}`;
    world.movement.armies.set(id, {
        id, factionId, name, currentPlanetId: planet.id, currentSystemId: planet.systemId, transportFleetId: null,
        composition, stance: 'fortified', strength: 1.0, basePower: 100, supplyLevel: 0.5, morale: 60,
        stationedAt: world.nowSeconds, dugIn: 0.3,
    } as any);
}

/** Send planet-ruin notices ([factionId, title, body]); never to natives or inmates. */
function sendRuinNotices(world: GameWorldState, notices: RuinNotice[]): void {
    const at = new Date(world.nowSeconds * 1000).toISOString();
    notices.forEach(([factionId, title, body], i) => {
        if (!factionId || isPseudoEmpireId(factionId)) return;
        try {
            fireNotification({ id: `ruin-${factionId}-${world.nowSeconds}-${i}`, factionId, category: 'combat', priority: 'urgent', title, body, createdAt: at, read: false } as any);
        } catch { /* probes run without the queue */ }
    });
}

function notifyContest(world: GameWorldState, planet: any, a: string, b: string, title: string, toA: string, toB: string): void {
    const at = new Date(world.nowSeconds * 1000).toISOString();
    for (const [who, body] of [[a, toA], [b, toB]] as const) {
        if (!who || isPseudoEmpireId(who)) continue;
        try {
            fireNotification({ id: `contest-${planet.id}-${who}-${world.nowSeconds}`, factionId: who, category: 'combat', priority: 'urgent', title, body, createdAt: at, read: false } as any);
        } catch { /* probes run without the queue */ }
    }
}

/**
 * Land everything aboard `fleet` on an empty world. Unopposed, the troops
 * just stand there (staging); with an enemy army at war already on the
 * ground, the ground is contested.
 */
function landOnEmptyWorld(world: GameWorldState, factionId: string, fleet: any, planet: any): { ok: boolean; reason?: string } {
    if (!canSeeSystem(world, factionId, planet.systemId)) return { ok: false, reason: `${planet.name} has not been surveyed: you cannot land blind.` };
    if (!fleet.currentSystemId || fleet.destinationSystemId || fleet.currentSystemId !== planet.systemId) return { ok: false, reason: `${fleet.name ?? 'The fleet'} is not parked in ${planet.name}'s system.` };
    if (planet.siege) {
        const side = planet.siege.attackerEmpireId === factionId ? 'attacker' : planet.siege.defenderEmpireId === factionId ? 'defender' : null;
        if (!side) return { ok: false, reason: `${planet.name} is a battlefield between others; you have no side in it.` };
    }
    const aboard: string[] = (fleet.transportedArmyIds ?? []).filter((id: string) => world.movement.armies?.get(id)?.factionId === factionId);
    if (!aboard.length) return { ok: false, reason: `${fleet.name ?? 'The fleet'} carries no troops to land.` };
    for (const id of aboard) {
        const army: any = world.movement.armies!.get(id)!;
        if (planet.siege) landUnderFire(world, planet, factionId, planet.siege.attackerEmpireId === factionId ? 'attacker' : 'defender', army.composition ?? {});
        army.transportFleetId = null;
        army.currentPlanetId = planet.id;
        army.currentSystemId = planet.systemId;
        army.stationedAt = world.nowSeconds;
        army.dugIn = 0;
    }
    fleet.transportedArmyIds = (fleet.transportedArmyIds ?? []).filter((id: string) => !aboard.includes(id));
    console.log(`[Order] ${factionId} landed ${aboard.length} army(ies) on open ground at ${planet.name}.`);
    // Mid-battle, the reinforcements are absorbed into their side by the siege tick.
    if (!planet.siege) maybeStartContest(world, planet, factionId);
    return { ok: true };
}

/** Enemy armies at war on the same empty world: the ground is contested. */
function maybeStartContest(world: GameWorldState, planet: any, arrivingFactionId: string): void {
    if (planet.siege || !isEmptyWorld(planet)) return;
    // A native people (lib/natives) fights troops it did not invite.
    if (nativesResist(planet, arrivingFactionId)) { startNativeWar(world, planet, arrivingFactionId); return; }
    const enemies = [...new Set(armiesOnGround(world, planet.id).map(a => a.factionId))]
        .filter(id => id !== arrivingFactionId && isAtWar(world, id, arrivingFactionId));
    if (!enemies.length) return;
    const holder = groundHolder(world, planet.id, enemies)!;
    startContest(world, planet, holder, arrivingFactionId);
}

/**
 * A field battle on the planet's own 64-district board, built the way an
 * invasion is: both sides' stationed armies are absorbed into their pools and
 * cut into formations. The holder defends, dug in by how long it has stood
 * there; nobody's world, so no buildings, no shield, no levy.
 */
function startContest(world: GameWorldState, planet: any, holderId: string, attackerId: string): void {
    const surface = generateSurface(planet.id, planet.planetType, planet.tags);
    const fort = digInFortification(world, planet.id, holderId);
    const defenseState: PlanetaryDefenseState = defaultGarrison(planet, holderId, {}, fort);
    defenseState.isUnderSiege = true;
    const siegeId = `contest-${planet.id}-${world.nowSeconds}`;
    const overhead = [...world.movement.fleets.values()].filter((f: any) => f.factionId === attackerId && f.currentSystemId === planet.systemId && !f.destinationSystemId);
    planet.siege = {
        siegeId,
        planetId: planet.id,
        attackerEmpireId: attackerId,
        defenderEmpireId: holderId,
        contested: true,
        phase: 'LANDING',
        tickCount: 0,
        cycleCount: 0,
        cycleLengthTicks: pacing.cycleLengthTicks,
        currentFrontage: 500,
        maxFrontage: 1000,
        attackerState: {
            siegeId,
            attackerEmpireId: attackerId,
            sourceFleetIds: overhead.map((f: any) => f.id),
            totalLandedTroops: 0,
            reserveTroops: 0,
            unitComposition: {} as any,
            supply: 1000, maxSupply: 1000, morale: 100, maxMorale: 100, cohesion: 100, maxCohesion: 100,
            orbitalSupportPower: overhead.reduce((s: number, f: any) => s + (f.basePower ?? 0), 0),
            retreatRequested: false,
            reinforcementQueue: [],
            occupationControl: 0,
            devastationCaused: 0,
        },
        defenderState: defenseState,
        battleLog: [],
        lastResolvedCycle: 0,
        districts: initDistrictWar(surface, fort, null, entrenchmentBonus(surface, [])),
    } as any;
    absorbStationedArmies(world, planet, planet.siege);
    const war = planet.siege.districts!;
    war.formations = [
        ...seedFormations(surface, war, 'attacker', planet.siege.attackerState.unitComposition, `f-a-${world.nowSeconds}`),
        ...seedFormations(surface, war, 'defender', defenseState.unitComposition, `f-d-${world.nowSeconds}`),
    ];
    war.contested = computeFront(surface, war);
    war.strongpoints = computeStrongpoints(surface, planet, war);
    war.defenderAuto = true;
    applyDefaultDefence(surface, war, war.formations, war.strongpoints, world.nowSeconds);
    // The holder's camp: where its men stood when the fight began. Its supply
    // comes in there, for as long as that ground is still its own.
    (planet.siege as any).contestCamp = [...new Set(war.formations.filter((f: Formation) => f.side === 'defender').map((f: Formation) => f.sectorIndex))];
    planet.garrison = defenseState;
    notifyContest(world, planet, holderId, attackerId, `Battle for ${planet.name}`,
        `Enemy troops have landed on ${planet.name}, where our army stands. We hold the ground${fort ? ', dug in' : ''}; the fight is on.`,
        `Our troops are down on ${planet.name}, but the enemy got there first and holds the ground. The fight is on.`);
    console.log(`[Tick Worker] CONTESTED GROUND at ${planet.name}: ${attackerId} attacks ${holderId}'s position (fortification ${fort}).`);
}

/**
 * Troops landed uninvited on a native world: the people fight for it, on the
 * world's own district board, as a contest against the pseudo-empire
 * natives:<planetId>. They are guerrillas (Formation.guerrilla), live off the
 * whole land (every district they hold feeds them), pay no upkeep and take
 * no prisoners. It ends when one side has nobody left: beaten, the people's
 * fate is the victor's (NATIVE_ACTION integrate / displace / enslave).
 */
function startNativeWar(world: GameWorldState, planet: any, attackerId: string): void {
    const n = planet.natives;
    const nativesId = nativesIdFor(planet.id);
    const surface = generateSurface(planet.id, planet.planetType, planet.tags);
    const fort = 3; // they have always been here
    const defenseState: PlanetaryDefenseState = defaultGarrison(planet, nativesId, nativeComposition(n) as any, fort);
    defenseState.isUnderSiege = true;
    const siegeId = `natives-${planet.id}-${world.nowSeconds}`;
    planet.siege = {
        siegeId, planetId: planet.id, attackerEmpireId: attackerId, defenderEmpireId: nativesId,
        contested: true, nativeWar: true, phase: 'LANDING', tickCount: 0, cycleCount: 0,
        cycleLengthTicks: pacing.cycleLengthTicks, currentFrontage: 500, maxFrontage: 1000,
        attackerState: {
            siegeId, attackerEmpireId: attackerId, sourceFleetIds: [], totalLandedTroops: 0, reserveTroops: 0,
            unitComposition: {} as any, supply: 1000, maxSupply: 1000, morale: 100, maxMorale: 100, cohesion: 100, maxCohesion: 100,
            orbitalSupportPower: 0, retreatRequested: false, reinforcementQueue: [], occupationControl: 0, devastationCaused: 0,
        },
        defenderState: defenseState,
        battleLog: [],
        lastResolvedCycle: 0,
        districts: initDistrictWar(surface, fort, null, entrenchmentBonus(surface, [])),
    } as any;
    absorbStationedArmies(world, planet, planet.siege);
    const war = planet.siege.districts!;
    const defenders = seedFormations(surface, war, 'defender', defenseState.unitComposition, `f-n-${world.nowSeconds}`);
    for (const f of defenders) f.guerrilla = true;
    war.formations = [...seedFormations(surface, war, 'attacker', planet.siege.attackerState.unitComposition, `f-a-${world.nowSeconds}`), ...defenders];
    war.contested = computeFront(surface, war);
    war.strongpoints = computeStrongpoints(surface, planet, war);
    war.defenderAuto = true;
    applyDefaultDefence(surface, war, war.formations, war.strongpoints, world.nowSeconds);
    // The whole land is theirs: every district they still hold feeds them.
    (planet.siege as any).contestCamp = surface.sectors.filter(s => s.terrain !== 'ocean').map(s => s.index);
    planet.garrison = defenseState;
    n.status = 'at_war';
    n.observers = {};
    n.relations[attackerId] = 0;
    n.uplift = undefined;
    const ps: any = (world as any).politics?.empires?.get?.(attackerId);
    if (ps) ps.infamy = (ps.infamy ?? 0) + 3;
    notifyContest(world, planet, attackerId, '', `${planet.name}: the ${n.speciesName} fight`,
        `Our troops landed uninvited on ${planet.name}, and the ${n.speciesName} are fighting for their home: ${n.warriors.toLocaleString()} of them, at home in every forest. They take no prisoners.`, '');
    console.log(`[Tick Worker] NATIVE WAR at ${planet.name}: ${attackerId} against ${n.warriors} ${n.speciesName}.`);
}

/**
 * A camp world breaks out (lib/camps/labour-camp.ts): the able inmates rise
 * where the camps stand and fight the garrison and every army of the owner on
 * the world, on its district board, under the pseudo-empire inmates:<planetId>.
 * The AI general commands them; they hold the camp stores so they are never
 * cut off from orbit. Taking the capital frees the world (campBreaksFree);
 * being wiped out ends the revolt (endSiegeDefenderHolds).
 */
export function startCampBreakout(world: GameWorldState, planet: any): void {
    const camp = planet.camp;
    if (!camp || planet.siege || !planet.ownerId) return;
    const rising = Math.floor(camp.inmates * 0.6);
    if (rising < 100) return;
    camp.inmates -= rising;
    camp.revolt = true;
    const forged = camp.mode === 'forge' ? Math.floor(rising * 0.1) : 0;
    const composition: Record<string, number> = { MILITIA: rising - forged, ...(forged ? { SPECIAL_OPS: forged } : {}) };
    const surface = generateSurface(planet.id, planet.planetType, planet.tags);
    const inmatesId = inmatesIdFor(planet.id);
    const ownerId = planet.ownerId;
    const defenseState: PlanetaryDefenseState = planet.garrison || defaultGarrison(planet, ownerId, DEFAULT_GARRISON_TROOPS);
    defenseState.ownerEmpireId = ownerId;
    defenseState.isUnderSiege = true;
    // The camps stand away from the city: the rising starts out in the open.
    const campSector = surface.sectors.filter(s => s.ring >= 3 && s.terrain !== 'ocean' && s.terrain !== 'mountains')
        .sort((a, b) => a.index - b.index)[Math.floor(camp.breakouts * 7) % 5] ?? surface.sectors.find(s => s.terrain !== 'ocean');
    const siegeId = `breakout-${planet.id}-${world.nowSeconds}`;
    planet.siege = {
        siegeId, planetId: planet.id, attackerEmpireId: inmatesId, defenderEmpireId: ownerId,
        campRevolt: true, phase: 'LANDING', tickCount: 0, cycleCount: 0,
        cycleLengthTicks: pacing.cycleLengthTicks, currentFrontage: 500, maxFrontage: 1000,
        attackerState: {
            siegeId, attackerEmpireId: inmatesId, sourceFleetIds: [], totalLandedTroops: rising, reserveTroops: 0,
            unitComposition: composition as any, supply: 1000, maxSupply: 1000, morale: 100, maxMorale: 100, cohesion: 100, maxCohesion: 100,
            orbitalSupportPower: 0, retreatRequested: false, reinforcementQueue: [], occupationControl: 0, devastationCaused: 0,
        },
        defenderState: defenseState,
        battleLog: [],
        lastResolvedCycle: 0,
        districts: initDistrictWar(surface, defenseState.fortificationLevel ?? 0, campSector?.index ?? null, entrenchmentBonus(surface, [])),
    } as any;
    absorbStationedArmies(world, planet, planet.siege);
    const war = planet.siege.districts!;
    war.formations = [
        ...seedFormations(surface, war, 'attacker', composition as any, `f-i-${world.nowSeconds}`),
        ...seedFormations(surface, war, 'defender', defenseState.unitComposition, `f-d-${world.nowSeconds}`),
    ];
    war.contested = computeFront(surface, war);
    war.strongpoints = computeStrongpoints(surface, planet, war);
    war.defenderAuto = true;
    applyDefaultDefence(surface, war, war.formations, war.strongpoints, world.nowSeconds);
    planet.garrison = defenseState;
    notifyContest(world, planet, ownerId, '', `${planet.name}: BREAKOUT`,
        `${rising.toLocaleString()} inmates have overrun the wire on ${planet.name} and are fighting for the capital${forged ? `, ${forged.toLocaleString()} of them forged soldiers` : ''}. Hold it, or the world is lost.`, '');
    console.log(`[Tick Worker] CAMP BREAKOUT on ${planet.name}: ${rising} inmates rise.`);
}

/**
 * The inmates took the capital: the camp world breaks free. Nobody owns it any
 * more; the freed convicts are its people now (a native people of kind
 * 'convicts', lib/natives), hostile to their old masters, and anyone may deal
 * with them or try to take it back.
 */
function campBreaksFree(world: GameWorldState, planet: any): void {
    const siege: GroundSiegeState | null = planet.siege ?? null;
    const formations = allPieces(siege?.districts);
    const fighters = formations.length ? Math.round(tallySide(formations, 'attacker').total) : 0;
    const former = planet.ownerId;
    const freed = (planet.camp?.inmates ?? 0) + fighters;
    // Release the world: no owner, no economy record, no garrison.
    planet.ownerId = '';
    world.economy.planets.delete(planet.id);
    delete planet.garrison;
    delete planet.camp;
    planet.siege = null;
    planet.tags = (planet.tags ?? []).filter((t: string) => t !== 'labour_camp' && t !== 'colony');
    if (!planet.tags.includes('natives')) planet.tags.push('natives');
    planet.natives = {
        speciesName: `Free of ${planet.name}`, kind: 'convicts', gift: 'warriors', techLevel: 'iron', disposition: 'proud',
        population: Math.max(10, Math.round(freed / 20)), warriors: Math.max(100, fighters), maxWarriors: Math.max(200, Math.round(freed * 0.6)),
        status: 'free', contacted: true, relations: { [former]: 0 }, observers: {},
    };
    notifyContest(world, planet, former, '', `${planet.name} is lost`,
        `The inmates of ${planet.name} took the capital. The world has broken free, and its people will remember us.`, '');
    console.log(`[Tick Worker] CAMP WORLD ${planet.name} BREAKS FREE from ${former}.`);
}

/** The natives were beaten: they lay down their spears, and their fate is the victor's. */
function nativesDefeated(world: GameWorldState, planet: any, attackerId: string): void {
    const n = planet.natives;
    const siege: GroundSiegeState | null = planet.siege ?? null;
    const formations = allPieces(siege?.districts);
    const survivors = formations.length ? tallySide(formations, 'attacker').comp : (siege?.attackerState.unitComposition ?? {});
    if (siege) { siege.winner = attackerId; siege.endReason = 'OCCUPATION'; }
    standAsArmy(world, planet, attackerId, survivors, `Victors of ${planet.name}`);
    delete planet.garrison;
    planet.siege = null;
    n.status = 'pacified';
    n.overlordId = attackerId;
    n.warriors = 0;
    n.population = Math.max(1, Math.round(n.population * 0.85));
    notifyContest(world, planet, attackerId, '', `${planet.name}: the ${n.speciesName} are beaten`,
        `The ${n.speciesName} have laid down their spears. Their fate is ours: integrate them as subjects, drive them into reserves${'' }, or put them to work. Decide on the world's card.`, '');
    console.log(`[Tick Worker] NATIVE WAR at ${planet.name} won by ${attackerId}.`);
}

/**
 * Returns true when the contest ended this cycle: one side has no men left on
 * the board (killed, or starved into surrender). There is no clock; a
 * contest both sides keep paying for goes on (see contestSupply).
 */
function resolveContestCycle(world: GameWorldState, planet: any, siege: GroundSiegeState): boolean {
    const formations = allPieces(siege.districts);
    const men = (side: 'attacker' | 'defender') => formations.filter(f => f.side === side).reduce((n, f) => n + Math.max(0, f.strength), 0);
    if (men('defender') <= 0) {
        if (isNativesId(siege.defenderEmpireId)) nativesDefeated(world, planet, siege.attackerEmpireId);
        else contestWon(world, planet, siege.attackerEmpireId);
        return true;
    }
    if (men('attacker') <= 0) { endSiegeDefenderHolds(world, planet, siege, 'ATTACKER_COLLAPSE'); return true; }
    return false;
}

/**
 * A contest's supply, decided each cycle: a side is fed if it paid this
 * cycle's upkeep and the enemy does not hold the sky over the world. The
 * holder draws from the camp it dug when the fight began; the attacker from
 * its landing zones. Unpaid or blockaded, a side's sources are gone and
 * updateSupply starves it. Each side is told once when its supply fails, and
 * once when it is restored.
 */
function contestSupply(world: GameWorldState, planet: any, siege: GroundSiegeState, formations: Formation[]): { attacker: boolean; defender: boolean; trickle: { attacker: boolean; defender: boolean }; log: string[] } {
    const log: string[] = [];
    const holder = siege.orbit?.holder;
    const result = { attacker: false, defender: false, trickle: { attacker: false, defender: false }, log };
    for (const side of ['attacker', 'defender'] as const) {
        const empire = side === 'attacker' ? siege.attackerEmpireId : siege.defenderEmpireId;
        if (isNativesId(empire)) { result[side] = true; continue; } // they live off their own land
        const men = formations.filter(f => f.side === side).reduce((n, f) => n + Math.max(0, f.strength), 0);
        const paid = payContestUpkeep(world, empire, men);
        const blockaded = holder === (side === 'attacker' ? 'defender' : 'attacker');
        const fed = paid && !blockaded;
        // Paid but blockaded: a lone ship may slip something through.
        if (paid && blockaded && blockadeRunGetsThrough(world, empire, planet, siege.cycleCount)) {
            result.trickle[side] = true;
            log.push(`A runner slipped supplies past the blockade to ${empireName(world, empire)}'s men.`);
        }
        const state: any = side === 'attacker' ? siege.attackerState : siege.defenderState;
        if (!fed && state.contestFed !== false) {
            const why = !paid ? 'the treasury cannot pay to supply them' : 'the enemy holds the sky and nothing gets down';
            log.push(`${empireName(world, empire)}'s men on ${planet.name} are cut off: ${why}.`);
            notifyContest(world, planet, empire, '', `${planet.name}: our troops are cut off`,
                `Our men on ${planet.name} are going hungry: ${why}. Starving formations bleed, then surrender.`, '');
        } else if (fed && state.contestFed === false) {
            log.push(`${empireName(world, empire)}'s supply lines to ${planet.name} are open again.`);
        }
        state.contestFed = fed;
        result[side] = fed;
    }
    return result;
}

/** The attacker took the field. The world stays empty; the survivors stand on it. */
function contestWon(world: GameWorldState, planet: any, attackerId: string): void {
    const siege: GroundSiegeState | null = planet.siege ?? null;
    const formations = allPieces(siege?.districts);
    const survivors = formations.length ? tallySide(formations, 'attacker').comp : (siege?.attackerState.unitComposition ?? {});
    const beaten = formations.length ? tallySide(formations, 'defender').comp : (siege?.defenderState.unitComposition ?? {});
    const loser = siege?.defenderEmpireId;
    if (siege && loser) {
        siege.winner = attackerId;
        siege.endReason = 'OCCUPATION';
        const ledger = ensureLedger(world.combat ?? (world.combat = { recruitmentJobs: [] }));
        for (const [unitType, count] of Object.entries(beaten)) {
            if (!count || count <= 0) continue;
            ledger.groups.push({
                id: `pow-${planet.id}-field-${unitType}-${world.nowSeconds}`,
                ownerEmpireId: loser, captorEmpireId: attackerId, planetId: planet.id, planetName: planet.name,
                unitType: unitType as any, count: Math.floor(count as number), capturedAtSeconds: world.nowSeconds,
            });
        }
    }
    standAsArmy(world, planet, attackerId, survivors, `Victors of ${planet.name}`);
    delete planet.garrison;
    planet.siege = null;
    if (loser) {
        notifyContest(world, planet, attackerId, loser, `${planet.name}: the field is taken`,
            `Our troops broke the enemy at ${planet.name}. The ground is ours to settle, plant an outpost on, or strike onward from.`,
            `Our position at ${planet.name} was overrun.`);
    }
    console.log(`[Tick Worker] CONTESTED GROUND at ${planet.name} won by ${attackerId}.`);
}

/** Display name for an empire id, for notifications. */
function empireName(world: GameWorldState, id: string): string {
    if (isNativesId(id)) {
        const p: any = world.construction.planets.get(id.slice('natives:'.length));
        return p?.natives ? `the ${p.natives.speciesName}` : 'the natives';
    }
    if (isInmatesId(id)) {
        const p: any = world.construction.planets.get(id.slice('inmates:'.length));
        return `the inmates of ${p?.name ?? 'the camp'}`;
    }
    const f: any = world.economy?.factions?.get?.(id);
    return f?.name ?? String(id).replace(/^faction-/, '').replace(/[-_]/g, ' ');
}

/**
 * What the invader actually has in orbit THIS tick, as fire support for the
 * ground war. Used to be set once at the landing from the landing fleet's
 * power and never touched again: a fleet that left, died or was driven off
 * kept bombarding for the rest of the siege, and a second fleet arriving
 * added nothing. Now it is the operational, stationary attacker fleets in the
 * planet's system — and nothing at all while a hostile fleet contests the
 * orbit or the planet's own orbital defences are back up.
 */
function orbitalSupportFor(world: GameWorldState, planet: any, siege: GroundSiegeState): number {
    const shieldUp = heldBy(siege.districts?.strongpoints ?? [], 'shield', 'defender');
    siege.orbit = orbitState({
        fleets: world.movement.fleets.values() as Iterable<any>,
        systemId: planet.systemId,
        attackerEmpireId: siege.attackerEmpireId,
        defenderEmpireId: siege.defenderEmpireId,
        suppressed: isOrbitSuppressed(planet),
        shieldUp,
        isAtWar: (a, b) => isAtWar(world, a, b),
        isFleetOperational,
    });
    // The guns below fire back (lib/combat/surface-guns.ts): less gets through.
    return orbitalFireFor(siege.orbit) * bombardmentScreen(surfaceGuns(planet, siege.districts?.strongpoints));
}

/**
 * Field armies standing on a world fight for it. An army of a belligerent
 * that is on the planet and not aboard a transport is folded into that side's
 * pool and removed from the army ledger — it is on the board now.
 *
 * Before this, a defender who had raised two thousand infantry at home met an
 * invasion with the planet's 500-man default garrison while the two thousand
 * watched from the ledger. Returns the men absorbed per side.
 */
function absorbStationedArmies(world: GameWorldState, planet: any, siege: GroundSiegeState): Record<'attacker' | 'defender', number> {
    const absorbed = { attacker: 0, defender: 0 };
    const armies: Map<string, any> | undefined = (world as any).movement?.armies;
    if (!armies) return absorbed;
    for (const [id, army] of armies) {
        if (army.currentPlanetId !== planet.id || army.transportFleetId) continue;
        const side = army.factionId === siege.attackerEmpireId ? 'attacker'
            : army.factionId === siege.defenderEmpireId ? 'defender' : null;
        if (!side) continue;
        const pool: any = side === 'attacker' ? siege.attackerState : siege.defenderState;
        let men = 0;
        for (const [type, n] of Object.entries(army.composition ?? {})) {
            const count = Math.max(0, Math.floor(Number(n) || 0));
            if (count <= 0) continue;
            const key = String(type).toUpperCase();
            pool.unitComposition[key] = (pool.unitComposition[key] ?? 0) + count;
            men += count;
        }
        if (side === 'attacker') pool.totalLandedTroops = (pool.totalLandedTroops ?? 0) + men;
        else pool.garrisonTroops = (pool.garrisonTroops ?? 0) + men;
        absorbed[side] += men;
        armies.delete(id);
        if (men > 0) console.log(`[Tick Worker] ${army.name ?? id} (${army.factionId}) joins the ${side === 'attacker' ? 'invasion of' : 'defence of'} ${planet.name}: ${men} men`);
    }
    return absorbed;
}

/**
 * Men in a side's pool that have no piece on the board come ashore as new
 * formations. The pool is rewritten FROM the formations every cycle, so any
 * surplus is an arrival since then: a garrison recruit completing mid-siege,
 * prisoners who took the oath, an army that just disembarked. Attackers
 * muster at the beachhead, defenders at the capital. Before this the recruit
 * was added to the pool and the next tally erased it — paid for, never fought.
 */
function seedArrivals(
    world: GameWorldState,
    surface: ReturnType<typeof generateSurface>,
    siege: GroundSiegeState,
    side: 'attacker' | 'defender',
    /** Districts to muster at first — the defender's held barracks/airbase. */
    preferred: number[] = [],
): number {
    const war = siege.districts;
    if (!war?.formations) return 0;
    const pool: any = side === 'attacker' ? siege.attackerState : siege.defenderState;
    const onBoard: Record<string, number> = {};
    // Men held in reserve are accounted for: they are not arrivals.
    for (const f of allPieces(war)) {
        if (f.side !== side || f.strength <= 0) continue;
        onBoard[f.unitType] = (onBoard[f.unitType] ?? 0) + f.strength;
    }
    const arriving: Partial<Record<GroundUnitType, number>> = {};
    let men = 0;
    for (const [type, n] of Object.entries(pool.unitComposition ?? {})) {
        const surplus = Math.floor((Number(n) || 0) - (onBoard[type] ?? 0));
        if (surplus <= 0) continue;
        arriving[type as GroundUnitType] = surplus;
        men += surplus;
    }
    if (men <= 0) return 0;
    const at = musterDistrict(surface, war, side, preferred);
    if (at == null) return 0;
    const added = seedFormations(surface, war, side, arriving, `f-${side[0]}-m-${world.nowSeconds}-${siege.tickCount}`, [at]);
    for (const piece of added) {
        // A trickle (the barracks levy, a few recruits) reinforces the piece of
        // its kind already standing at the muster point instead of becoming a
        // piece of its own: fifty men a cycle used to leave dozens of tiny
        // militia counters in one district. Big arrivals stay their own piece.
        const host = piece.strength < STRAGGLER_BELOW ? war.formations.find(f =>
            f.side === side && f.unitType === piece.unitType && f.strength > 0 && f.sectorIndex === at
            && f.moveTo == null && !(f.path?.length) && !f.redeploying && !f.encircled) : undefined;
        if (!host) { war.formations.push(piece); continue; }
        const total = host.strength + piece.strength;
        // Fresh men are organised and fed, and green: they dilute the veterans.
        host.organization = ((host.organization ?? 100) * host.strength + 100 * piece.strength) / total;
        host.supply = (host.supply * host.strength + piece.supply * piece.strength) / total;
        if (host.xp) host.xp = Math.floor(host.xp * host.strength / total);
        host.maxStrength = (host.maxStrength ?? host.strength) + piece.strength;
        host.strength = total;
    }
    return men;
}

/**
 * Will to fight (lib/combat/siege/will.ts) for a planetary battle between an
 * invader and a world's owner. Field battles on empty ground, native wars and
 * camp revolts end their own way and carry none.
 */
/** Will a defender's research adds as a battle opens (lib/tech/perks.ts). */
const WILL_RESOLVE_TECH = 6;
const WILL_DISCIPLINE_TECH = 4;
/** Will a fought round costs a side whose enemy wages attrition, and how much harder losses bite under morale-collapse doctrine. */
const WILL_ATTRITION_TECH = 1;
const WILL_MORALE_TECH = 0.25;

function ensureWill(world: GameWorldState, planet: any, siege: any): SiegeWill | null {
    if (siege.contested || siege.nativeWar || siege.campRevolt) return null;
    const war = siege.districts;
    if (!war?.formations?.length) return null;
    if (siege.will) return siege.will;
    const surface = generateSurface(planet.id, planet.planetType, planet.tags);
    const points: Strongpoint[] = war.strongpoints ?? computeStrongpoints(surface, planet, war);
    const defenderId = siege.defenderEmpireId;
    const commander: Commander = isPseudoEmpireId(defenderId) ? 'irregulars'
        : sideGeneral(world, war, 'defender', defenderId)?.human ? 'player' : 'empire_ai';
    siege.will = openingWill({
        fortificationLevel: siege.defenderState?.fortificationLevel ?? 0,
        strongpoints: points.filter(p => p.active && p.holder === 'defender').map(p => p.kind),
        capitalRank: capitalRank(world, planet),
        commander,
        development: tierOf(planet),
        resolve: (hasPerk(world, defenderId, 'WAR_RESOLVE') ? WILL_RESOLVE_TECH : 0) + (hasPerk(world, defenderId, 'WAR_DISCIPLINE') ? WILL_DISCIPLINE_TECH : 0),
    });
    return siege.will;
}

/**
 * A battle that has ended, however it ended, is told back
 * (lib/combat/siege/battle-story.ts): the round-by-round log left on the planet
 * becomes planet.lastBattle, and both sides are told it is there to read.
 * Sieges end in a dozen places; this catches all of them by what they leave.
 */
function closeBattleStories(world: GameWorldState): void {
    for (const planet of world.construction.planets.values() as Iterable<any>) {
        const log: BattleLog | undefined = planet.battleLog;
        if (!log || planet.siege) continue;
        delete planet.battleLog;
        if (!log.rounds.length) continue;
        const winner = planet.ownerId === log.attackerId ? 'attacker' : 'defender';
        const story = buildStory(log, {
            planetId: planet.id, planetName: planet.name, winner, endedAt: world.nowSeconds,
            names: { attacker: empireName(world, log.attackerId), defender: empireName(world, log.defenderId) },
        });
        planet.lastBattle = story;
        for (const [factionId, won] of [[log.attackerId, winner === 'attacker'], [log.defenderId, winner === 'defender']] as Array<[string, boolean]>) {
            if (!factionId || isPseudoEmpireId(factionId)) continue;
            fireNotification({
                id: `battle-story-${story.id}-${factionId}`,
                factionId,
                category: 'combat',
                priority: 'normal',
                title: `${planet.name}: how the battle went`,
                body: `${won ? 'Won' : 'Lost'} in ${story.rounds} round${story.rounds === 1 ? '' : 's'}. ${story.verdict} Open the world's surface to read the whole battle.`,
                createdAt: new Date().toISOString(),
                read: false,
            } as any);
        }
    }
}

export function processSieges(world: GameWorldState) {
    closeBattleStories(world);
    for (const planet of world.construction.planets.values()) {
        const siege = planet.siege;
        if (!siege) continue;

        const cycleBefore = siege.cycleCount;

        const nameOfEmpire = (id: string) => empireName(world, id);
        ensureWill(world, planet, siege);
        // What each side's research is worth on this board (lib/tech/perks.ts).
        if (siege.districts?.formations?.length) {
            setEdges(siege.districts, {
                attacker: groundEdge(world, siege.attackerEmpireId, siege.defenderEmpireId),
                defender: groundEdge(world, siege.defenderEmpireId, siege.attackerEmpireId),
            });
        }

        // What is in orbit decides what falls on the board this tick — and
        // whether the beachhead eats. A change of hands overhead is news to
        // both sides.
        if (siege.districts?.formations?.length) {
            const holderBefore = siege.orbit?.holder;
            siege.attackerState.orbitalSupportPower = orbitalSupportFor(world, planet, siege);
            const holderAfter = siege.orbit?.holder;
            if (holderAfter !== holderBefore) {
                if (holderAfter === 'attacker') {
                    reportSiegeEvent(world, planet, siege, 'blockade_established', { power: siege.orbit?.attackerPower }, nameOfEmpire);
                } else if (holderBefore === 'attacker') {
                    reportSiegeEvent(world, planet, siege, 'blockade_broken', { power: siege.orbit?.defenderPower }, nameOfEmpire);
                }
            }
        }

        // Resolve common per-tick logic (attrition, cycle checks)
        // Every player at the board has ended their turn: resolve it now.
        if (siege.districts?.formations?.length) {
            const human = {
                attacker: !!sideGeneral(world, siege.districts, 'attacker', siege.attackerEmpireId)?.human,
                defender: !!sideGeneral(world, siege.districts, 'defender', siege.defenderEmpireId)?.human,
            };
            if (shouldResolveEarly(siege, human)) fastForward(siege);
        }
        const updatedSiege = GroundSiegeEngine.resolveTick(siege);
        planet.siege = updatedSiege;

        // ── The ground war on the district board ──────────────────────────
        // A tactical cycle just resolved: turn its outcome into movement on
        // the surface. Terrain does the arguing — a defender holding mountain
        // passes and dug-in cities gives ground far more slowly than one
        // caught on open plains.
        // Surface guns the defender still mans fire on the invader's ships
        // overhead once a cycle (lib/combat/surface-guns.ts). Not on contested
        // ground: nobody's world has no guns.
        let gunLog = '';
        if (updatedSiege.cycleCount > cycleBefore && !updatedSiege.contested && planet.ownerId === updatedSiege.defenderEmpireId) {
            const guns = surfaceGuns(planet, updatedSiege.districts?.strongpoints);
            const overhead = guns.power > 0 ? [...world.movement.fleets.values()].filter((f: any) =>
                f.factionId === updatedSiege.attackerEmpireId && f.currentSystemId === planet.systemId && !f.destinationSystemId) : [];
            const knocked = overhead.length ? returnFire(overhead, guns, gunTargetOf(planet)) : 0;
            if (knocked > 0) gunLog = `The guns fire on the ships overhead: ${Math.round(knocked)} power knocked off.`;
        }

        if (updatedSiege.districts && updatedSiege.cycleCount > cycleBefore) {
            const surface = generateSurface(planet.id, planet.planetType, planet.tags);
            const war = updatedSiege.districts;
            const last = updatedSiege.battleLog[updatedSiege.battleLog.length - 1];
            const attackerLosses = last?.attackerLosses ?? 0;
            const defenderLosses = last?.defenderLosses ?? 0;

            // Swing: who bled less this cycle, damped by the terrain the
            // defender is standing on.
            const terrainMult = frontDefenseMultiplier(surface, war);
            const total = attackerLosses + defenderLosses;
            const rawSwing = total > 0 ? (defenderLosses - attackerLosses) / total : 0;
            const swing = rawSwing / Math.max(0.5, terrainMult);

            // Deterministic per-cycle jitter so replays match.
            let seed = (updatedSiege.cycleCount * 2654435761) >>> 0;
            const rng = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 0xffffffff; };

            // ── Positional warfare ────────────────────────────────────────
            // Where the board has pieces on it, the war is fought by them:
            // orders resolve simultaneously, battles happen where formations
            // meet, and districts change hands because someone was pushed off
            // them. The abstract front swing is the fallback for old sieges.
            const res = { captured: [] as number[], liberated: [] as number[], log: [] as string[] };
            if (gunLog) res.log.push(gunLog);
            const battleLosses = {
                attacker: {} as Record<string, number>,
                defender: {} as Record<string, number>,
            };
            // Men who broke with nowhere to go — prisoners to the last man.
            const surrendered = {
                attacker: {} as Record<string, number>,
                defender: {} as Record<string, number>,
            };
            // Districts where a battle resolved this cycle.
            const fought = new Set<number>();

            if (Array.isArray(war.formations) && war.formations.length) {
                // Woundedness is measured against maxStrength, and every
                // formation in a siege that predates the field has none. Without
                // this back-fill the Infernoid Pain-is-Honor bonus would be
                // wired, run every cycle, and read zero forever.
                //
                // Owned compromise: a siege already in progress rebaselines at
                // its CURRENT reduced strength, so damage taken before deploy
                // never counts. New sieges track from full.
                for (const f of war.formations) {
                    if ((f as any).maxStrength === undefined) (f as any).maxStrength = f.strength;
                }

                const stances = {
                    attacker: updatedSiege.attackerState.activeAttackerTactic ?? 'DEFENSIVE_HOLD',
                    defender: updatedSiege.defenderState.activeDefenderTactic ?? 'DEFENSIVE_HOLD',
                } as any;
                const morale = {
                    attacker: updatedSiege.attackerState.morale ?? 100,
                    defender: updatedSiege.defenderState.morale ?? 100,
                };
                // The cycle's stance reads, scored by the engine, as multipliers.
                const reads = {
                    attacker: GroundSiegeEngine.readMultiplier(updatedSiege.reads?.attacker),
                    defender: GroundSiegeEngine.readMultiplier(updatedSiege.reads?.defender),
                };

                // ── Strongpoints ──────────────────────────────────────────
                // The districts worth holding, recomputed from the tiles so
                // ruins and captures both show. Snapshot the holders first
                // so a change of hands this cycle can be reported.
                const pointsBefore: Strongpoint[] = war.strongpoints ?? computeStrongpoints(surface, planet, war);
                const ruinStrongpoint = (sp: Strongpoint, why: string) => {
                    const tile = (planet.tiles ?? []).find((t: any) => t.tileId === sp.tileId);
                    if (!tile || tile.constructionState !== 'active') return false;
                    tile.constructionState = 'ruined';
                    updatedSiege.attackerState.devastationCaused += 10;
                    res.log.push(`${why}: the ${sp.buildingId?.replace(/_/g, ' ')} in district ${sp.sectorIndex} is destroyed.`);
                    return true;
                };
                // Sappers: a shield or fortress the invader has held for
                // SAPPER_CYCLES is demolished. One cycle is not enough — a
                // fast counter-attack saves it.
                const held = war.strongpointHeldCycles ?? (war.strongpointHeldCycles = {});
                // Breaching gear shortens the work; hardened works lengthen it (lib/tech/perks.ts).
                const sapperCycles = Math.max(1, SAPPER_CYCLES
                    - (hasPerk(world, updatedSiege.attackerEmpireId, 'WAR_SAPPERS') ? 1 : 0)
                    + (hasPerk(world, updatedSiege.defenderEmpireId, 'WAR_HARD_WORKS') ? 1 : 0));
                for (const sp of pointsBefore) {
                    if (!sp.active || !SAPPER_KINDS.includes(sp.kind)) continue;
                    if (controllerOf(war, sp.sectorIndex) === 'attacker') {
                        held[sp.sectorIndex] = (held[sp.sectorIndex] ?? 0) + 1;
                        if (held[sp.sectorIndex] >= sapperCycles && ruinStrongpoint(sp, 'Sappers finish their work')) {
                            delete held[sp.sectorIndex];
                            if (sp.kind === 'shield') reportSiegeEvent(world, planet, updatedSiege, 'shield_down', { strongpoint: sp }, nameOfEmpire);
                        }
                    } else {
                        delete held[sp.sectorIndex];
                    }
                }
                // A shield that has taken a fleet's whole weight for long enough fails.
                for (const sp of pointsBefore) {
                    if (sp.kind !== 'shield' || !sp.active) continue;
                    if ((war.strongpointDamage?.[sp.sectorIndex] ?? 0) >= 100 && ruinStrongpoint(sp, 'The generator overloads under bombardment')) {
                        reportSiegeEvent(world, planet, updatedSiege, 'shield_down', { strongpoint: sp }, nameOfEmpire);
                    }
                }
                war.strongpoints = computeStrongpoints(surface, planet, war);
                const points = war.strongpoints;
                // A contest has no buildings: the holder's dig-in, set at the start, stands.
                updatedSiege.defenderState.fortificationLevel = updatedSiege.contested ? (updatedSiege.defenderState.fortificationLevel ?? 0) : fortificationLevelFor(planet);

                // ── Militia levy ──────────────────────────────────────────
                // While the defender holds a barracks or a fortress, the
                // population keeps sending men. Added to the POOL, so the
                // arrivals pass below turns them into pieces.
                {
                    // A built-up world sends more, and a real city sends them with no barracks at all
                    // (lib/development/ladder.ts). Only for a people defending their own world.
                    const city = !updatedSiege.contested && planet.ownerId === updatedSiege.defenderEmpireId ? devEffects(planet) : null;
                    const crowd = city?.levyMult ?? 1;
                    const feeding = points.filter(p => p.active && p.holder === 'defender' && LEVY_KINDS.includes(p.kind)).length + (city?.levyFree ? 1 : 0);
                    const def: any = updatedSiege.defenderState;
                    const soFar = def.leviedTotal ?? 0;
                    const levy = Math.round(Math.min(LEVY_MAX_PER_CYCLE * crowd, feeding * LEVY_PER_CYCLE * crowd, Math.max(0, LEVY_MAX_TOTAL * crowd - soFar)));
                    if (levy > 0) {
                        def.unitComposition.MILITIA = (def.unitComposition.MILITIA ?? 0) + levy;
                        def.garrisonTroops = (def.garrisonTroops ?? 0) + levy;
                        def.leviedTotal = soFar + levy;
                        res.log.push(`${levy} militia answer the call.`);
                    }
                }

                // Arrivals: armies standing on the world, recruits that
                // completed since the last cycle, turned prisoners, the levy.
                // They are pieces before anything moves this cycle. Defenders
                // muster at the barracks, then the airbase, then the capital.
                absorbStationedArmies(world, planet, updatedSiege);
                const musterAt = strongpointSectors(points, 'defender', ['barracks', 'airbase']);
                for (const side of ['attacker', 'defender'] as const) {
                    const landed = seedArrivals(world, surface, updatedSiege, side, side === 'defender' ? musterAt : []);
                    if (landed > 0) {
                        res.log.push(`${landed} ${side === 'attacker' ? 'reinforcements come ashore' : 'fresh troops muster'}.`);
                        if (landed >= 200) reportSiegeEvent(world, planet, updatedSiege, 'reinforcements_landed', { men: landed }, nameOfEmpire);
                    }
                }

                // Stragglers fold into a piece of their kind (old sieges, levies).
                if (mergeStragglers(war.formations) > 0) war.formations = pruneFormations(war.formations);

                // A defender who has given no orders runs the default doctrine:
                // the capital and the strongpoints manned, the rest on the line.
                // AI empires, natives and camp revolts get it from the ground
                // general (lib/ai/ground-general.ts), which also counter-attacks;
                // running it again here would wipe those orders.
                if (war.defenderAuto && !isAIRunFaction(world as any, updatedSiege.defenderEmpireId) && !isPseudoEmpireId(updatedSiege.defenderEmpireId)) {
                    applyDefaultDefence(surface, war, war.formations, points, world.nowSeconds);
                }

                // Standing plans move their formations before manual orders,
                // so a commander can set a plan and let it run.
                for (const plan of (war.plans ?? [])) {
                    res.log.push(...tickPlan(surface, war, plan, war.formations));
                }

                // Strength each side brought into the cycle, for the morale maths.
                const menBefore = { attacker: 0, defender: 0 };
                for (const f of war.formations) if (f.strength > 0) menBefore[f.side] += f.strength;

                // ── The weather, the decisions, the call-ins, the friction ─
                // The last cycle's moments take their answer (or the default)
                // and the call-ins ordered since land, before anything moves.
                // Their kills fall inside this cycle, so the pools rewritten
                // below see them. Then the ways a move goes wrong.
                const cycleNo = updatedSiege.cycleCount;
                war.weather = rollWeather(surface, war.weather, cycleNo, rng);
                const weatherKind = war.weather.kind;
                // Roads: the world's road tree (the one the surface view draws),
                // less whatever has been blown and not yet repaired.
                {
                    const cut = war.roadsCut ?? {};
                    for (const [k, until] of Object.entries(cut)) if (until <= cycleNo) delete cut[k];
                    war.roads = roadLinkKeys(surface, computeSectorOccupancy(planet as any, surface).keys()).filter(k => !cut[k]);
                }
                const chaosEvents: ChaosEvent[] = [];
                const reports: DistrictReport[] = [];
                const buffs: DistrictBuff[] = [];
                const reserveIn = { attacker: false, defender: false };
                const reserveLandings: ReserveLanding[] = [];
                {
                    const answered = applyMoments(surface, war, war.formations, war.moments ?? [], cycleNo);
                    const landed = applyCallIns(war, war.formations, cycleNo);
                    // The duel: a side that gave no command order this round
                    // gets its general's, then the orders in effect lend their weight.
                    // Its own dice: the general's bluffing must not change how the rest of the round rolls.
                    let duelSeed = ((cycleNo + 104729) * 2246822519 + updatedSiege.tickCount) >>> 0;
                    const duelRng = () => { duelSeed = (duelSeed * 1664525 + 1013904223) >>> 0; return duelSeed / 0xffffffff; };
                    // The reserve: a side nobody is commanding has its general's,
                    // then whatever was ordered in for this round comes onto the board.
                    for (const side of ['attacker', 'defender'] as const) {
                        const general = sideGeneral(world, war, side, side === 'attacker' ? updatedSiege.attackerEmpireId : updatedSiege.defenderEmpireId);
                        if (!general || (general.human && !isAway(updatedSiege, side))) continue;
                        const w = (updatedSiege as any).will?.[side] as { value: number; max: number } | undefined;
                        autoReserve(surface, war, side, cycleNo, RESERVE_HABITS[general.temperament], w && w.max > 0 ? w.value / w.max : 1);
                    }
                    const reserves = landReserves(surface, war, cycleNo);
                    reserveLandings.push(...reserves.landed);
                    for (const r of reserves.landed) {
                        if (!r.forced) reserveIn[r.side] = true;
                        menBefore[r.side] += r.men;
                        res.log.push(r.forced
                            ? `The ${r.side === 'attacker' ? 'invader' : 'defender'} has nobody left on the line: the reserve, ${r.men} men, goes in at district ${r.at}.`
                            : `The ${r.side === 'attacker' ? "invader's" : "defender's"} reserve is committed: ${r.men} fresh men at district ${r.sector}.`);
                    }
                    buffs.push(...reserves.buffs);
                    for (const side of ['attacker', 'defender'] as const) {
                        if (gaveOrders(war, side, cycleNo)) continue;
                        const temperament = sideGeneral(world, war, side, side === 'attacker' ? updatedSiege.attackerEmpireId : updatedSiege.defenderEmpireId)?.temperament ?? 'balanced';
                        autoOrders(surface, war, side, cycleNo, COMMAND_HABITS[temperament], duelRng);
                    }
                    buffs.push(...answered.buffs, ...landed.buffs, ...commandBuffs(war, cycleNo));
                    // Call-ins are seen by both sides; decisions only by whoever made them.
                    res.log.push(...landed.log);
                    chaosEvents.push(...answered.events);
                    for (const side of ['attacker', 'defender'] as const) {
                        for (const [t, n] of Object.entries(answered.surrendered[side])) surrendered[side][t] = (surrendered[side][t] ?? 0) + (n as number);
                        for (const [t, n] of Object.entries(landed.killed[side])) battleLosses[side][t] = (battleLosses[side][t] ?? 0) + (n as number);
                    }
                    const pre = rollPreMoveChaos({
                        surface, war, formations: war.formations, cycle: cycleNo, weather: weatherKind, rng,
                        morale: { attacker: updatedSiege.attackerState.morale ?? 100, defender: updatedSiege.defenderState.morale ?? 100 },
                        partisansAllowed: false,
                    });
                    chaosEvents.push(...pre);
                    res.log.push(...pre.map(e => e.text));
                }

                // Who is standing still this cycle — they are the ones digging in.
                const stillIds = new Set(war.formations
                    .filter(f => f.strength > 0 && f.moveTo == null && !(f.path?.length) && !f.redeploying)
                    .map(f => f.id));

                res.log.push(...resolveMoves(surface, war, war.formations));

                // Undefended ground falls to whoever marched onto it.
                const walked = claimUndefended(surface, war, war.formations);
                res.captured.push(...walked.captured);
                res.liberated.push(...walked.liberated);

                // Best planning bonus each side brings to the field.
                const planBonus = { attacker: 0, defender: 0 };
                for (const plan of (war.plans ?? [])) {
                    if (!plan.executing) continue;
                    if (!assignedTo(war.formations, plan.id).length) continue;
                    planBonus[plan.side as 'attacker' | 'defender'] = Math.max(
                        planBonus[plan.side as 'attacker' | 'defender'], planningBonus(plan));
                }

                // Street fighting: built-up districts favour whoever holds them, more so the bigger the city.
                const cityFight = updatedSiege.contested ? 1 : devEffects(planet).cityFight;
                const builtUp = cityFight > 1 ? new Set(computeSectorOccupancy(planet as any, surface).keys()) : null;
                // Troops trained for siege work give up only half of it (lib/tech/perks.ts).
                const streetFight: Record<'attacker' | 'defender', number> = {
                    attacker: hasPerk(world, updatedSiege.defenderEmpireId, 'WAR_STREETS') ? 1 + (cityFight - 1) / 2 : cityFight,
                    defender: hasPerk(world, updatedSiege.attackerEmpireId, 'WAR_STREETS') ? 1 + (cityFight - 1) / 2 : cityFight,
                };
                for (const idx of contestedDistricts(war.formations)) {
                    // Civilization traits, resolved here because resolveDistrictBattle
                    // is faction-blind — Formation carries a side, not a faction id.
                    // The empire ids and the district's terrain are both in scope.
                    const terrain = surface.sectors[idx]?.terrain ?? 'plains';
                    const districtTraits = {
                        attacker: districtTraitsFor(world, updatedSiege.attackerEmpireId, terrain, planet),
                        defender: districtTraitsFor(world, updatedSiege.defenderEmpireId ?? planet.ownerId, terrain, planet),
                    };
                    // Pain is Honor: the more of an Infernoid stack is dead, the
                    // harder the survivors hit. Folded in HERE rather than inside
                    // districtTraitsFor because woundedness is per-district and
                    // the traits parameter is per-side — this loop is where the
                    // district index exists. Bounded by painMultiplier itself;
                    // the district layer has no clamp of its own.
                    districtTraits.attacker = {
                        ...districtTraits.attacker,
                        dealt: districtTraits.attacker.dealt
                            * painMultiplier(world, updatedSiege.attackerEmpireId, war.formations as any, 'attacker', idx),
                    };
                    districtTraits.defender = {
                        ...districtTraits.defender,
                        dealt: districtTraits.defender.dealt
                            * painMultiplier(world, updatedSiege.defenderEmpireId ?? planet.ownerId, war.formations as any, 'defender', idx),
                    };
                    // The weather on each side's mix of arms, and whatever a
                    // moment or a call-in put on this district this cycle.
                    const modifiers: Record<'attacker' | 'defender', BattleFactor[]> = { attacker: [], defender: [] };
                    for (const side of ['attacker', 'defender'] as const) {
                        const here = war.formations.filter(f => f.strength > 0 && f.sectorIndex === idx && f.side === side);
                        const w = weatherMultiplier(weatherKind, here, here[0]?.stance ?? stances[side]);
                        if (w !== 1) modifiers[side].push({ side, label: WEATHER_LABEL[weatherKind], mult: w });
                        if (builtUp?.has(idx) && controllerOf(war, idx) === side) modifiers[side].push({ side, label: 'City fighting', mult: streetFight[side] });
                        for (const b of buffs) if (b.sector === idx && b.side === side && b.cycle === cycleNo) modifiers[side].push({ side, label: b.reason, mult: b.mult });
                    }
                    const outcome = resolveDistrictBattle(surface, war, war.formations, idx, stances, morale, rng, planBonus, districtTraits, reads, modifiers);
                    if (!outcome) continue;
                    fought.add(idx);
                    reports.push(districtReport(outcome.beatInput, rng));
                    if (outcome.captured) {
                        (outcome.holder === 'attacker' ? res.captured : res.liberated).push(idx);
                    }
                    res.log.push(outcome.log);
                    for (const side of ['attacker', 'defender'] as const) {
                        for (const [t, n] of Object.entries(outcome.lossesBySide[side])) {
                            battleLosses[side][t] = (battleLosses[side][t] ?? 0) + (n as number);
                        }
                        for (const [t, n] of Object.entries(outcome.surrenderedBySide[side])) {
                            surrendered[side][t] = (surrendered[side][t] ?? 0) + (n as number);
                        }
                    }
                }

                // Zughra's Radiant Flame: while the Fire Bear walks this world,
                // whoever is besieging it burns. Applied to the ATTACKER's
                // formations only — the Council defends, it does not campaign.
                if (isPlanetScorched(world, planet.id)) {
                    let burned = 0;
                    for (const formation of war.formations) {
                        if (formation.side !== 'attacker') continue;
                        const before = formation.strength;
                        formation.strength = Math.max(0, formation.strength * (1 - ZUGHRA_ATTRITION));
                        burned += before - formation.strength;
                    }
                    if (burned > 0) {
                        res.log.push(`Zughra's flame scours the invaders — ${burned.toFixed(0)} strength burned away.`);
                    }
                }

                // What the fighting left behind: an officer down, short rounds,
                // a depot going up, partisans behind the line, deserters. Men
                // these kill are losses; partisans are new pieces, tallied
                // into the pools with everything else below.
                {
                    const post = rollPostBattleChaos({
                        surface, war, formations: war.formations, cycle: cycleNo, weather: weatherKind, rng,
                        morale,
                        partisansAllowed: !updatedSiege.contested && !isNativesId(updatedSiege.defenderEmpireId) && planet.ownerId === updatedSiege.defenderEmpireId,
                    }, fought);
                    war.formations.push(...post.spawned);
                    for (const e of post.events) {
                        if ((e.kind === 'friendly_fire' || e.kind === 'deserters') && e.men) {
                            const t = war.formations.find(f => f.id === e.formationId)?.unitType ?? 'INFANTRY';
                            battleLosses[e.side][t] = (battleLosses[e.side][t] ?? 0) + e.men;
                        }
                    }
                    chaosEvents.push(...post.events);
                    res.log.push(...post.events.map(e => e.text));
                }

                war.formations = pruneFormations(war.formations);
                // ── Supply, and who holds the sky ─────────────────────────
                // The beachhead is fed from orbit. Lose the orbit for longer
                // than the grace and the landing zones feed nobody; starve
                // long enough and the formations lay down their arms. A long
                // blockade works the other way on the defender: supply
                // shrinks to the capital core and the strongpoints it mans.
                const orbitHolder = updatedSiege.orbit?.holder;
                // A contested sky is not a blockade: both sides get half
                // their supply down, and nobody starves for it.
                const halfSupply = orbitHolder === 'contested';
                // Camp inmates in revolt hold the camp's stores; they are not fed from orbit.
                const groundRising = isPseudoEmpireId(updatedSiege.attackerEmpireId);
                const cutOff = orbitHolder !== 'attacker' && !halfSupply && !groundRising;
                const att: any = updatedSiege.attackerState;
                const def: any = updatedSiege.defenderState;
                // A beachhead with a proper supply chain behind it lasts a round longer (lib/tech/perks.ts).
                const graceCycles = BLOCKADE_GRACE_CYCLES + (hasPerk(world, updatedSiege.attackerEmpireId, 'WAR_SUPPLY') ? 1 : 0);
                att.cutOffCycles = cutOff ? (att.cutOffCycles ?? 0) + 1 : 0;
                def.blockadedCycles = orbitHolder === 'attacker' ? (def.blockadedCycles ?? 0) + 1 : 0;
                if (cutOff && att.cutOffCycles === graceCycles + 1) {
                    res.log.push('The beachhead is cut off from orbit — the invaders fight on what they carry.');
                }
                const phasedOut = (def.blockadedCycles ?? 0) >= BLOCKADE_PHASEOUT_CYCLES;
                if (phasedOut && def.blockadedCycles === BLOCKADE_PHASEOUT_CYCLES) {
                    res.log.push('The blockade bites: only the capital core and the manned strongpoints are still supplied.');
                }
                // A contest on empty ground runs on upkeep, not on an owner's
                // home districts (lib/combat/siege/contested-ground.ts).
                const contest = updatedSiege.contested ? contestSupply(world, planet, updatedSiege, war.formations) : null;
                if (contest) res.log.push(...contest.log);
                // Blockade runners (lib/combat/siege/blockade-runners.ts): a
                // starving side with a lone ship nearby may get a little through.
                const runnerTrickle = contest ? contest.trickle : {
                    attacker: att.cutOffCycles > graceCycles && blockadeRunGetsThrough(world, updatedSiege.attackerEmpireId, planet, updatedSiege.cycleCount),
                    defender: phasedOut && blockadeRunGetsThrough(world, updatedSiege.defenderEmpireId, planet, updatedSiege.cycleCount),
                };
                if (!contest && runnerTrickle.attacker) res.log.push('A runner slipped supplies down to the cut-off beachhead.');
                if (!contest && runnerTrickle.defender) res.log.push('A runner slipped past the blockade with supplies for the defenders.');
                const supplyResult = updateSupply(surface, war, war.formations, contest ? {
                    attackerBaseSupplied: contest.attacker,
                    defenderSources: contest.defender ? ((updatedSiege as any).contestCamp ?? []) : [],
                    starveSurrenderCycles: STARVE_SURRENDER_CYCLES,
                    trickle: runnerTrickle,
                    half: { attacker: halfSupply, defender: halfSupply },
                } : {
                    attackerBaseSupplied: att.cutOffCycles <= graceCycles,
                    defenderSources: phasedOut
                        ? [...surface.sectors.filter(s => s.ring <= 1).map(s => s.index), ...strongpointSectors(points, 'defender')]
                        : undefined,
                    starveSurrenderCycles: STARVE_SURRENDER_CYCLES,
                    trickle: runnerTrickle,
                    half: { attacker: halfSupply, defender: halfSupply },
                });
                res.log.push(...supplyResult.log);
                if (halfSupply && (updatedSiege as any).lastHalfSupplyCycle !== updatedSiege.cycleCount - 1) {
                    res.log.push('The sky is contested: only half the supply sent gets down, to either side.');
                }
                (updatedSiege as any).lastHalfSupplyCycle = halfSupply ? updatedSiege.cycleCount : undefined;
                for (const side of ['attacker', 'defender'] as const) {
                    for (const [t, n] of Object.entries(supplyResult.surrendered[side])) {
                        surrendered[side][t] = (surrendered[side][t] ?? 0) + (n as number);
                    }
                }
                // Formations that stood still and are fed pull themselves back
                // together; the redeployed, the encircled and the ones that
                // just fought do not.
                // Bad weather slows it: rain and snow are no place to rest.
                {
                    const orgBefore = new Map(war.formations.map(f => [f.id, f.organization ?? 100]));
                    recoverOrganization(war.formations, fought);
                    const slow = WEATHER_EFFECT[weatherKind].recovery;
                    if (slow < 1) for (const f of war.formations) {
                        const was = orgBefore.get(f.id) ?? 100;
                        if ((f.organization ?? 100) > was) f.organization = was + ((f.organization ?? 100) - was) * slow;
                    }
                }

                // Shovels: a formation that neither moved nor fought this
                // cycle, standing on ground its side holds, digs in.
                {
                    const holding = new Set<number>();
                    for (const f of war.formations) {
                        if (!stillIds.has(f.id) || fought.has(f.sectorIndex)) continue;
                        if (controllerOf(war, f.sectorIndex) !== f.side) continue;
                        holding.add(f.sectorIndex);
                    }
                    digIn(surface, war, holding, updatedSiege.defenderState.fortificationLevel ?? 0,
                        entrenchmentBonus(surface, points.filter(p => p.holder === 'defender')));
                }

                // Army pools follow the pieces, so the HUD and the old engine
                // keep seeing a consistent picture. Supply and cohesion on the
                // HUD are the formations' own averages, 0-100.
                // Men held in reserve are still the army's: they count.
                const a = tallySide(allPieces(war), 'attacker');
                const d = tallySide(allPieces(war), 'defender');
                updatedSiege.attackerState.unitComposition = a.comp as any;
                updatedSiege.attackerState.totalLandedTroops = a.total;
                updatedSiege.attackerState.supply = a.supply;
                updatedSiege.attackerState.maxSupply = 100;
                updatedSiege.attackerState.cohesion = a.org;
                updatedSiege.attackerState.maxCohesion = 100;
                updatedSiege.defenderState.unitComposition = d.comp as any;
                updatedSiege.defenderState.garrisonTroops = d.total;
                updatedSiege.defenderState.supply = d.supply;
                updatedSiege.defenderState.maxSupply = 100;
                updatedSiege.defenderState.cohesion = d.org;
                updatedSiege.defenderState.maxCohesion = 100;

                // Morale moves with what the army can see: ground won and
                // lost, the share of it that died, men marched off as
                // prisoners, and whether it is fed.
                const menLost = (side: 'attacker' | 'defender') =>
                    Object.values(battleLosses[side]).reduce((s, n) => s + n, 0)
                    + Object.values(surrendered[side]).reduce((s, n) => s + n, 0);
                const sides = { attacker: a, defender: d };
                for (const side of ['attacker', 'defender'] as const) {
                    const st: any = side === 'attacker' ? updatedSiege.attackerState : updatedSiege.defenderState;
                    st.morale = nextMorale(st.morale ?? 100, st.maxMorale ?? 100, {
                        captured: side === 'attacker' ? res.captured.length : res.liberated.length,
                        lost: side === 'attacker' ? res.liberated.length : res.captured.length,
                        lossShare: menBefore[side] > 0 ? menLost(side) / menBefore[side] : 0,
                        surrendered: Object.values(surrendered[side]).reduce((s, n) => s + n, 0),
                        encircledShare: sides[side].encircledShare,
                        fought: fought.size > 0,
                    });
                }
                // The Hall of Triumphs: a people reminded of what it has
                // survived does not break while the hall still stands.
                if (heldBy(points, 'hall', 'defender')) {
                    updatedSiege.defenderState.morale = Math.max(updatedSiege.defenderState.morale, DEFENDER_MORALE_FLOOR_HALL);
                }

                war.contested = computeFront(surface, war);

                // Strongpoints that changed hands this cycle.
                war.strongpoints = computeStrongpoints(surface, planet, war);
                for (const now of war.strongpoints) {
                    const before = pointsBefore.find(p => p.sectorIndex === now.sectorIndex && p.kind === now.kind);
                    if (!before || before.holder === now.holder) continue;
                    reportSiegeEvent(world, planet, updatedSiege,
                        now.holder === 'attacker' ? 'strongpoint_fallen' : 'strongpoint_retaken',
                        { strongpoint: now }, nameOfEmpire);
                }

                // Will to fight: what the round cost each side's resolve.
                const will = ensureWill(world, planet, updatedSiege);
                if (will) {
                    const changed = war.strongpoints.filter(now => {
                        const before = pointsBefore.find(p => p.sectorIndex === now.sectorIndex && p.kind === now.kind);
                        return before && before.holder !== now.holder;
                    });
                    const orbitHolder = updatedSiege.orbit?.holder;
                    // The most men each side has had here: what "bled white" is measured against.
                    const peak = ((updatedSiege as any).willPeak ??= { attacker: 0, defender: 0 }) as Record<'attacker' | 'defender', number>;
                    peak.attacker = Math.max(peak.attacker, menBefore.attacker, a.total);
                    peak.defender = Math.max(peak.defender, menBefore.defender, d.total);
                    const willCycles: Record<'attacker' | 'defender', WillCycle> = {
                        attacker: {
                            side: 'attacker',
                            lossShare: menBefore.attacker > 0 ? menLost('attacker') / menBefore.attacker : 0,
                            remainingShare: peak.attacker > 0 ? a.total / peak.attacker : 1,
                            captured: res.captured.length,
                            lost: res.liberated.length,
                            repulsed: reports.filter(r => !r.captured && r.holder === 'defender').length,
                            stoodFirm: reports.filter(r => !r.captured && r.holder === 'attacker').length,
                            strongpointsLost: changed.filter(p => p.holder === 'defender').map(p => p.kind),
                            strongpointsTaken: changed.filter(p => p.holder === 'attacker').map(p => p.kind),
                            encircledShare: sides.attacker.encircledShare,
                            supplied: (updatedSiege.attackerState.cutOffCycles ?? 0) === 0,
                            capitalOccupied: false,
                            fought: fought.size > 0,
                        },
                        defender: {
                            side: 'defender',
                            lossShare: menBefore.defender > 0 ? menLost('defender') / menBefore.defender : 0,
                            remainingShare: peak.defender > 0 ? d.total / peak.defender : 1,
                            captured: res.liberated.length,
                            lost: res.captured.length,
                            repulsed: reports.filter(r => !r.captured && r.holder === 'attacker').length,
                            stoodFirm: reports.filter(r => !r.captured && r.holder === 'defender').length,
                            strongpointsLost: changed.filter(p => p.holder === 'attacker').map(p => p.kind),
                            strongpointsTaken: changed.filter(p => p.holder === 'defender').map(p => p.kind),
                            encircledShare: sides.defender.encircledShare,
                            supplied: orbitHolder !== 'attacker' || !!updatedSiege.orbit?.shieldUp,
                            capitalOccupied: capitalTaken(war),
                            fought: fought.size > 0,
                        },
                    };
                    (updatedSiege as any).willReport = {
                        cycle: cycleNo,
                        attacker: willChange(willCycles.attacker),
                        defender: willChange(willCycles.defender),
                    };
                    will.attacker = nextWill(will.attacker, willCycles.attacker);
                    will.defender = nextWill(will.defender, willCycles.defender);
                }

                const storyReveals: CommandReveal[] = [];
                // Every order of the round is shown, and reading the enemy
                // (or being fooled by them) moves each side's will.
                {
                    const duel = resolveCommand(war, cycleNo);
                    pruneRecon(war, cycleNo);
                    storyReveals.push(...duel.report.reveals);
                    for (const side of ['attacker', 'defender'] as const) {
                        if (reserveIn[side]) duel.will[side].push({ label: 'The reserve went in', delta: WILL_RESERVE_IN });
                        // What the enemy's doctrine does to this side's resolve (lib/tech/perks.ts).
                        const foeId = side === 'attacker' ? updatedSiege.defenderEmpireId : updatedSiege.attackerEmpireId;
                        if (fought.size > 0 && hasPerk(world, foeId, 'WAR_ATTRITION')) duel.will[side].push({ label: 'Enemy attrition doctrine', delta: -WILL_ATTRITION_TECH });
                        const lossShare = menBefore[side] > 0 ? Math.min(1, menLost(side) / menBefore[side]) : 0;
                        const extra = lossShare * WILL_PER_LOSS_SHARE * WILL_MORALE_TECH;
                        if (extra >= 0.05 && hasPerk(world, foeId, 'WAR_MORALE')) duel.will[side].push({ label: 'Enemy morale warfare', delta: -extra });
                    }
                    if (will) {
                        for (const side of ['attacker', 'defender'] as const) {
                            const swing = duel.will[side].reduce((s, r) => s + r.delta, 0);
                            if (!duel.will[side].length) continue;
                            will[side] = { max: will[side].max, value: Math.max(0, Math.min(will[side].max, will[side].value + swing)) };
                            const rep = (updatedSiege as any).willReport?.[side];
                            if (rep) {
                                rep.delta += swing;
                                rep.reasons.push(...duel.will[side]);
                            }
                        }
                    }
                }

                // The round goes into the battle's log, to be told back when it is over.
                if (will) {
                    const p: any = planet;
                    const storyKey: number = ((updatedSiege as any).storyKey ??= world.nowSeconds);
                    if (!p.battleLog || p.battleLog.startedAt !== storyKey) {
                        p.battleLog = { startedAt: storyKey, attackerId: updatedSiege.attackerEmpireId, defenderId: updatedSiege.defenderEmpireId, rounds: [] } as BattleLog;
                    }
                    const heldBy = (side: 'attacker' | 'defender') => surface.sectors.filter(s => isPassable(s) && controllerOf(war, s.index) === side).length;
                    const pct = (w: { value: number; max: number }) => (w.max > 0 ? Math.round(100 * w.value / w.max) : 0);
                    logRound(p.battleLog, {
                        c: cycleNo,
                        men: [Math.round(a.total), Math.round(d.total)],
                        lost: [Math.round(menLost('attacker')), Math.round(menLost('defender'))],
                        held: [heldBy('attacker'), heldBy('defender')],
                        will: [pct(will.attacker), pct(will.defender)],
                        took: [...res.captured],
                        back: [...res.liberated],
                        reveals: storyReveals.filter(r => r.outcome !== 'idle' && r.outcome !== 'ignored'),
                        reserve: reserveLandings,
                        points: war.strongpoints
                            .filter(now => { const before = pointsBefore.find(q => q.sectorIndex === now.sectorIndex && q.kind === now.kind); return before && before.holder !== now.holder && (now.holder === 'attacker' || now.holder === 'defender'); })
                            .map(now => ({ kind: now.kind, sector: now.sectorIndex, holder: now.holder as 'attacker' | 'defender' })),
                        fed: [(att.cutOffCycles ?? 0) <= graceCycles, !phasedOut],
                    });
                }

                // The cycle as it will be replayed on the board, and the
                // decisions it leaves each commander before the next one.
                war.lastReport = { cycle: cycleNo, at: world.nowSeconds, districts: reports, events: chaosEvents, weather: weatherKind };
                war.moments = detectMoments(surface, war, war.formations, reports, cycleNo,
                    war.strongpoints.filter(p => p.active).map(p => p.sectorIndex));
            } else {
                const abstract = advanceFront(surface, war, swing, rng);
                res.captured.push(...abstract.captured);
                res.liberated.push(...abstract.liberated);
                res.log.push(...abstract.log);
            }

            // ── Prisoners ────────────────────────────────────────────────
            // Soldiers who break instead of dying end up in the winner's
            // hands. What happens to them is the player's call (POW_DISPOSE).
            const ledger = ensureLedger(world.combat ?? (world.combat = { recruitmentJobs: [] }));
            const takePrisoners = (
                lossesByType: Record<string, number> | undefined,
                moraleAtImpact: number,
                ownerEmpireId: string,
                captorEmpireId: string,
            ) => {
                if (!lossesByType) return 0;
                if (isPseudoEmpireId(ownerEmpireId) || isPseudoEmpireId(captorEmpireId)) return 0; // no prisoners with natives or inmates
                // The Infernoids are not taken alive — the one surviving
                // consequence of ground morale, and the only place their
                // "no fear of death" can express itself honestly.
                const taken = capturedFromLosses(
                    lossesByType as any,
                    moraleAtImpact ?? 100,
                    captureResistance(world, ownerEmpireId),
                );
                let total = 0;
                for (const [unitType, count] of Object.entries(taken)) {
                    if (!count) continue;
                    total += count;
                    ledger.groups.push({
                        id: `pow-${planet.id}-${updatedSiege.cycleCount}-${unitType}-${captorEmpireId}`,
                        ownerEmpireId,
                        captorEmpireId,
                        planetId: planet.id,
                        planetName: planet.name,
                        unitType: unitType as any,
                        count,
                        capturedAtSeconds: world.nowSeconds,
                    });
                }
                return total;
            };

            // With pieces on the board the casualties come from the district
            // battles themselves — and ONLY from them. The abstract engine's
            // cycle losses are discarded when the formation tally overwrites
            // the pools, so counting them too would mint prisoners out of
            // casualties that never happened.
            const usedFormations = Array.isArray(war.formations) && war.formations.length > 0;
            const defTaken = takePrisoners(
                usedFormations ? battleLosses.defender : (last as any)?.defenderLossesByType,
                (last as any)?.defenderMoraleAtImpact ?? updatedSiege.defenderState.morale,
                updatedSiege.defenderEmpireId, updatedSiege.attackerEmpireId,
            );
            const attTaken = takePrisoners(
                usedFormations ? battleLosses.attacker : (last as any)?.attackerLossesByType,
                (last as any)?.attackerMoraleAtImpact ?? updatedSiege.attackerState.morale,
                updatedSiege.attackerEmpireId, updatedSiege.defenderEmpireId,
            );
            // Surrenders are not casualties: every man who laid down his arms
            // with nowhere to run is a prisoner, whatever his type's capture
            // rate says about men who were merely beaten.
            const takeSurrendered = (byType: Record<string, number>, ownerEmpireId: string, captorEmpireId: string) => {
                let total = 0;
                if (isPseudoEmpireId(ownerEmpireId) || isPseudoEmpireId(captorEmpireId)) return 0; // they melt away, or die
                for (const [unitType, count] of Object.entries(byType)) {
                    if (!count) continue;
                    total += count;
                    ledger.groups.push({
                        id: `pow-${planet.id}-${updatedSiege.cycleCount}-${unitType}-${captorEmpireId}-s`,
                        ownerEmpireId,
                        captorEmpireId,
                        planetId: planet.id,
                        planetName: planet.name,
                        unitType: unitType as any,
                        count,
                        capturedAtSeconds: world.nowSeconds,
                    });
                }
                return total;
            };
            const defSurrendered = takeSurrendered(surrendered.defender, updatedSiege.defenderEmpireId, updatedSiege.attackerEmpireId);
            const attSurrendered = takeSurrendered(surrendered.attacker, updatedSiege.attackerEmpireId, updatedSiege.defenderEmpireId);
            if (defTaken || attTaken || defSurrendered || attSurrendered) {
                const parts: string[] = [];
                if (defTaken) parts.push(`${defTaken} defenders taken prisoner`);
                if (attTaken) parts.push(`${attTaken} attackers captured`);
                if (defSurrendered) parts.push(`${defSurrendered} defenders surrender, cut off`);
                if (attSurrendered) parts.push(`${attSurrendered} invaders surrender, cut off`);
                updatedSiege.battleLog.push({
                    cycle: updatedSiege.cycleCount,
                    message: `${parts.join('; ')}.`,
                    event: 'PRISONERS',
                });
            }

            // Overrun development is wrecked: the world the defender built is
            // the world the attacker breaks taking it.
            // Looked up through the occupancy map so legacy tiles that were
            // auto-placed (no stored sectorIndex) ruin like any other. Shields
            // and fortresses are exempt: they fall to sappers, not to the
            // first man through the door.
            const occupancy = computeSectorOccupancy(planet as any, surface);
            for (const idx of res.captured) {
                const occ = occupancy.get(idx);
                const tile = occ?.tileId ? (planet.tiles ?? []).find((t: any) => t.tileId === occ.tileId) : undefined;
                if (tile?.buildingId && SAPPER_KINDS.includes((STRONGPOINT_BUILDINGS as any)[tile.buildingId])) continue;
                if (tile && tile.constructionState === 'active' && rng() < 0.45) {
                    tile.constructionState = 'ruined';
                    updatedSiege.attackerState.devastationCaused += 5;
                }
            }

            const share = occupationShare(surface, war);
            updatedSiege.defenderState.occupationProgress = share;
            if (res.log.length) {
                // The cycle's real cost to each side — battles, call-ins,
                // friction and surrenders — which the system panel shows as
                // the last cycle's casualties.
                const lostThisCycle = (side: 'attacker' | 'defender') =>
                    Object.values(battleLosses[side]).reduce((s, n) => s + n, 0)
                    + Object.values(surrendered[side]).reduce((s, n) => s + n, 0);
                updatedSiege.battleLog.push({
                    cycle: updatedSiege.cycleCount,
                    message: `${res.log.join(' ')} Attacker holds ${share}% of the surface.`,
                    event: res.captured.length ? 'ADVANCE' : res.liberated.length ? 'COUNTERATTACK' : undefined,
                    attackerLosses: Math.round(lostThisCycle('attacker')),
                    defenderLosses: Math.round(lostThisCycle('defender')),
                });
            }
            if (updatedSiege.phase === 'LANDING' && share > 12) updatedSiege.phase = 'ACTIVE_SIEGE';

            // Capital falls → the government collapses and the planet changes
            // hands — once the invader has HELD it for CAPITAL_FALL_CYCLES.
            // The first cycle the enemy is in the capital the government is
            // in the bunkers and the garrison has one chance to throw them
            // out; a counter-attack that retakes it in time saves the world.
            // With no defender formation left on the board there is nobody to
            // counter-attack, and it falls at once.
            // Contested ground has no government to topple: it ends when one
            // side has nobody left (resolveContestCycle), never at a district.
            // One army has had enough. The defender breaking is checked first:
            // an invader who breaks the garrison in the same round has won.
            const brokenWill: SiegeWill | undefined = (updatedSiege as any).will;
            if (brokenWill && isBroken(brokenWill.defender)) {
                updatedSiege.battleLog.push({
                    cycle: updatedSiege.cycleCount,
                    message: 'The garrison has had enough. Its commanders ask for terms and lay down their arms.',
                    event: 'CAPITULATION',
                });
                console.log(`[Tick Worker] ${planet.name}: the garrison's will broke; it capitulates to ${updatedSiege.attackerEmpireId}.`);
                capturePlanet(world, planet, updatedSiege.attackerEmpireId, `THE GARRISON CAPITULATES (${share}% of surface held)`);
                recordSiegeCapture(world, planet, updatedSiege, share, 'capitulation');
                continue;
            }
            if (brokenWill && isBroken(brokenWill.attacker)) {
                const canLift = canCrossOrbit(updatedSiege.orbit, 'attacker');
                const lift = canLift
                    ? [...world.movement.fleets.values()].find((f: any) =>
                        f.factionId === updatedSiege.attackerEmpireId && f.currentSystemId === planet.systemId
                        && !f.destinationSystemId && isFleetOperational(f))
                    : undefined;
                console.log(`[Tick Worker] ${planet.name}: the invasion's will broke${lift ? '; survivors fall back to the fleet' : '; no fleet to lift the survivors'}.`);
                (updatedSiege as any).brokeWill = 'attacker';
                endSiegeDefenderHolds(world, planet, updatedSiege, 'ATTACKER_COLLAPSE', lift);
                continue;
            }

            const capitalLost = capitalTaken(war) && !updatedSiege.contested;
            if (capitalLost) {
                war.capitalHeldCycles = (war.capitalHeldCycles ?? 0) + 1;
            } else {
                war.capitalHeldCycles = 0;
            }
            const defendersLeft = (war.formations ?? []).some(f => f.side === 'defender' && f.strength > 0);
            if (capitalLost && war.capitalHeldCycles < CAPITAL_FALL_CYCLES && defendersLeft) {
                updatedSiege.battleLog.push({
                    cycle: updatedSiege.cycleCount,
                    message: 'The capital district is in enemy hands. The government holds out in the bunkers — retake it, or the world falls.',
                    event: 'CAPITAL_BESIEGED',
                });
            } else if (capitalLost) {
                // capturePlanet owns the whole transfer: tech absorption while
                // the previous owner is still on the record (diffusion:
                // conquest), the ownership flip, siege teardown, stability hit,
                // census recompute and the Sarrak registry. Calling
                // absorbConqueredTechnology here as well would award the
                // archives twice.
                capturePlanet(world, planet, updatedSiege.attackerEmpireId,
                    `CAPITAL DISTRICT FALLS (${share}% of surface held)`);
                // The chronicle remembers the fall (narrative branch).
                recordSiegeCapture(world, planet, updatedSiege, share, 'capital_district');
                continue;
            }
        }

        // Contested ground ends when one side has no men left (killed or starved).
        if (updatedSiege.contested && updatedSiege.cycleCount > cycleBefore && resolveContestCycle(world, planet, updatedSiege)) continue;

        // Resolve Phase transitions
        if (updatedSiege.defenderState.garrisonTroops <= 0) {
            // Occupation phase start
            updatedSiege.phase = 'OCCUPATION';

            if (updatedSiege.districts) {
                // The field army is gone: the remaining districts fall to a
                // mop-up sweep rather than a contested advance. Territory is
                // still the authority on who owns the planet — the capital
                // district has to actually be entered.
                const surface = generateSurface(planet.id, planet.planetType, planet.tags);
                const war = updatedSiege.districts;
                let seed = ((updatedSiege.tickCount + 7919) * 2654435761) >>> 0;
                const rng = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 0xffffffff; };
                advanceFront(surface, war, 1.2, rng);
                updatedSiege.defenderState.occupationProgress = occupationShare(surface, war);
                if (capitalTaken(war)) {
                    // capturePlanet owns the whole transfer, tech absorption
                    // included; the chronicle line is the narrative branch's.
                    capturePlanet(world, planet, updatedSiege.attackerEmpireId, 'PLANETARY CAPTURE');
                    recordSiegeCapture(world, planet, updatedSiege, 100, 'occupation');
                }
                continue;
            }

            // Legacy (no district board): abstract occupation timer.
            const infantryCount = updatedSiege.attackerState.unitComposition.INFANTRY || 0;
            const progress = (infantryCount / 1000) * 1.5; // 0.15% per 100 infantry
            updatedSiege.defenderState.occupationProgress += progress;

            if (updatedSiege.defenderState.occupationProgress >= 100) {
                capturePlanet(world, planet, updatedSiege.attackerEmpireId, 'PLANETARY CAPTURE (occupation timer)');
            }
        } else if (updatedSiege.attackerState.totalLandedTroops <= 0) {
            console.log(`[Tick Worker] INVASION COLLAPSED: Attackers on ${planet.name} eliminated.`);
            endSiegeDefenderHolds(world, planet, updatedSiege, 'ATTACKER_COLLAPSE');
        }
    }
}

// Watchdog: a HUNG cycle (one stuck await on a dead DB connection) leaves the
// process alive, so `restart: unless-stopped` never fires and the game freezes
// silently forever — SERVER.md's "the UI works, nothing ever changes" failure.
// A cycle that has been "in progress" this long is not slow, it is stuck; exit
// non-zero and let the supervisor (docker restart policy, or the operator's
// terminal) bring up a fresh worker, which now also self-clears the lease.
const CYCLE_HANG_LIMIT_MS = 5 * 60 * 1000;
let cycleStartedAtMs = 0;
function startHangWatchdog(): void {
    setInterval(() => {
        if (cycleInProgress && cycleStartedAtMs && Date.now() - cycleStartedAtMs > CYCLE_HANG_LIMIT_MS) {
            console.error(`[Tick Worker] WATCHDOG: cycle stuck for ${Math.round((Date.now() - cycleStartedAtMs) / 1000)}s — exiting so a fresh worker can take over.`);
            process.exit(1);
        }
    }, 60 * 1000);
}

// Start
async function main() {
    console.log(`[Tick Worker] Starting (worker id: ${WORKER_ID})...`);
    // Dev only: a faster ground clock for playtesting sieges (lib/combat/siege/siege-pacing.ts).
    // SIEGE_CYCLE_TICKS=6 makes a cycle 30 seconds; sieges started afterwards keep it.
    const devCycle = Number(process.env.SIEGE_CYCLE_TICKS);
    if (process.env.NODE_ENV !== 'production' && devCycle >= 1) {
        pacing.cycleLengthTicks = Math.floor(devCycle);
        console.log(`[Tick Worker] Dev siege pacing: ${pacing.cycleLengthTicks} ticks per cycle.`);
    }
    if (!(await acquireLease())) {
        console.error('[Tick Worker] Another worker already holds the lease and is demonstrably alive — refusing to start.');
        process.exit(1);
    }
    console.log('[Tick Worker] Galactic Heartbeat Started.');
    startHangWatchdog();
    setInterval(runGameTick, POLL_INTERVAL_MS);
}

// Only when this file IS the process. Importing it — which is the only way to
// drive an order handler without an HTTP round trip, and some orders cannot be
// reached any other way (a tactical battle needs two hostile fleets in one
// system, and the two dev factions start 39 jumps apart) — used to start a
// second worker, fail to take the lease and exit(1) out from under the caller.
const RUNNING_AS_WORKER = !!process.argv[1]
    && import.meta.url === pathToFileURL(process.argv[1]).href;

if (RUNNING_AS_WORKER) {
    // On shutdown, expire the lease so a replacement worker can start immediately.
    for (const sig of ['SIGINT', 'SIGTERM'] as const) {
        process.on(sig, () => {
            console.log(`\n[Tick Worker] ${sig} received — releasing lease...`);
            releaseLease().finally(() => process.exit(0));
        });
    }

    main().catch((e) => {
        console.error('[Tick Worker] Startup failed:', e.message);
        process.exit(1);
    });
}
