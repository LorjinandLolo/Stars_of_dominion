/**
 * lib/actions/registry.ts
 * 
 * Central registry for all player-facing actions.
 * Contains schemas for validation, cost calculation, and UI rendering.
 */

import { ActionSchema, PlayerActionId } from './types';

export const ACTION_DEFINITIONS: Record<PlayerActionId, ActionSchema> = {
  // --- Military Actions ---
  MIL_MOVE_FLEET: {
    id: "MIL_MOVE_FLEET",
    category: "military",
    params: { fleetId: "id", destinationId: "id" },
    cost: {}
  },
  MIL_BUILD_FLEET: {
    id: "MIL_BUILD_FLEET",
    category: "military",
    params: { planetId: "id", systemId: "id" },
    cost: { credits: 1000, metals: 500 }
  },
  MIL_CREATE_ARMY: {
    id: "MIL_CREATE_ARMY",
    category: "military",
    params: { planetId: "id", systemId: "id" },
    cost: { credits: 500 }
  },
  MIL_RECRUIT_FORMATION_UNIT: {
    id: "MIL_RECRUIT_FORMATION_UNIT",
    category: "military",
    params: { formationId: "id", isFleet: "boolean", unitType: "string", count: "number" },
    cost: {}
  },
  MIL_REFIT_FLEET: {
    id: "MIL_REFIT_FLEET",
    category: "military",
    // fromDesignId rides along too (string, or null for unregistered hulls).
    // Priced per ship by quoteRefit in the worker, like the recruit sibling.
    params: { fleetId: "id", toDesignId: "string", count: "number" },
    cost: {}
  },
  MIL_ATTACK_FLEET: {
    id: "MIL_ATTACK_FLEET",
    category: "military",
    params: { attackerFleetId: "id", defenderFleetId: "id" },
    cost: { ammo: 10, manpower: 5 }
  },
  MIL_BOMBARD_PLANET: {
    id: "MIL_BOMBARD_PLANET",
    category: "military",
    params: { fleetId: "id", targetId: "id" },
    cost: { ammo: 50 }
  },
  MIL_INVASION_PLANET: {
    id: "MIL_INVASION_PLANET",
    category: "military",
    params: { fleetId: "id", targetId: "id" },
    cost: { ammo: 100, manpower: 500 }
  },
  PLANET_SET_GUN_TARGET: {
    id: "PLANET_SET_GUN_TARGET",
    category: "military",
    // What a world's surface guns fire on (lib/combat/surface-guns.ts):
    // 'capital' | 'escorts' | 'transports' | 'spread'.
    params: { planetId: "id", target: "string" },
    cost: {}
  },
  NATIVE_ACTION: {
    id: "NATIVE_ACTION",
    category: "diplomatic",
    // A native people (lib/natives/natives.ts): observe | contact | gift | uplift
    // | integrate | enslave | displace. Costs are charged by the service.
    params: { planetId: "id", action: "string" },
    cost: {}
  },
  MIL_GLASS_PLANET: {
    id: "MIL_GLASS_PLANET",
    category: "military",
    // Burn a world to glass over ~2 real hours while holding its orbit (lib/combat/planet-ruin.ts); stop: true halts it.
    params: { planetId: "id" },
    cost: {}
  },
  MIL_BUILD_WORLDBREAKER: {
    id: "MIL_BUILD_WORLDBREAKER",
    category: "military",
    // Lay down a World Breaker at a tier-3 yard (3 real days); the handler charges BREAKER_COST.
    params: { planetId: "id" },
    cost: {}
  },
  MIL_CRACK_PLANET: {
    id: "MIL_CRACK_PLANET",
    category: "military",
    // Charge the World Breaker over a world (~30 real minutes holding the orbit), then it is gone.
    params: { fleetId: "id", planetId: "id" },
    cost: {}
  },
  MIL_AIR_DROP: {
    id: "MIL_AIR_DROP",
    category: "military",
    // Airborne / Special Ops aboard drop onto any district of our siege (lib/combat/siege/air-drop.ts).
    params: { fleetId: "id", planetId: "id", sectorIndex: "number" },
    cost: {}
  },
  MIL_GROUND_MOMENT: {
    id: "MIL_GROUND_MOMENT",
    category: "military",
    // Answer a decision the last ground cycle raised (lib/combat/siege/moments.ts).
    params: { planetId: "id", momentId: "string", choiceId: "string" },
    cost: {}
  },
  MIL_GROUND_CALL_IN: {
    id: "MIL_GROUND_CALL_IN",
    category: "military",
    // Orbital strike / barrage / smoke / rally, landing next cycle (lib/combat/siege/call-ins.ts).
    params: { planetId: "id", kind: "string", sectorIndex: "number" },
    cost: {}
  },
  MIL_COMMANDO_RAID: {
    id: "MIL_COMMANDO_RAID",
    category: "military",
    // Special Ops / Airborne aboard a parked fleet hit one installation
    // (lib/combat/commando-raid.ts). target: 'shield' | 'guns' | 'uplink'.
    params: { fleetId: "id", planetId: "id", target: "string" },
    cost: {}
  },
  MIL_ORBIT_PLANET: {
    id: "MIL_ORBIT_PLANET",
    category: "military",
    params: { fleetId: "id", planetId: "id" },
    cost: {}
  },
  MIL_BUILD_CIVILIAN: {
    id: "MIL_BUILD_CIVILIAN",
    category: "military",
    // An unarmed ship (lib/combat/civilian-ships.ts); the handler charges its price.
    params: { planetId: "id", shipType: "string" },
    cost: {}
  },
  CIV_SET_TRADE_ROUTE: {
    id: "CIV_SET_TRADE_ROUTE",
    category: "military",
    // A freighter's standing route between two of the owner's worlds, or clear: true.
    params: { fleetId: "id", fromPlanetId: "id", toPlanetId: "id" },
    cost: {}
  },
  CIV_FOUND_OUTPOST: {
    id: "CIV_FOUND_OUTPOST",
    category: "military",
    // Spend a builder ship to claim an empty world; the handler charges OUTPOST_COST.
    params: { fleetId: "id", planetId: "id" },
    cost: {}
  },
  OUTPOST_ORDER: {
    id: "OUTPOST_ORDER",
    category: "economic",
    // Every outpost action (lib/outposts/outpost-service.ts): op = build | clear |
    // toggle | demolish | resolve | charter | advance | supply | resettle |
    // experiment | transfer_prisoners | labour. Costs are charged by the op.
    params: { planetId: "id", op: "string" },
    cost: {}
  },
  MIL_RENAME_FORMATION: {
    id: "MIL_RENAME_FORMATION",
    category: "military",
    // A player's own name for one of their fleets or armies.
    params: { formationId: "id", name: "string" },
    cost: {}
  },
  CAMPAIGN_SKIP: {
    id: "CAMPAIGN_SKIP",
    category: "internal",
    params: {},
    cost: {}
  },
  TECH_CRASH_PROGRAM: {
    id: "TECH_CRASH_PROGRAM",
    category: "research",
    // Charged in the handler: the price follows the work left.
    params: { techId: "id" },
    cost: {}
  },
  // lib/tech/queue.ts: the road to techId, started as slots come free.
  TECH_QUEUE_RESEARCH: {
    id: "TECH_QUEUE_RESEARCH",
    category: "research",
    params: { techId: "id" },
    cost: {}
  },
  // lib/government/capitals.ts: raise a world to a sector capital; move the seat to one.
  GOV_FOUND_SECTOR_CAPITAL: {
    id: "GOV_FOUND_SECTOR_CAPITAL",
    category: "internal",
    params: { planetId: "id" },
    cost: { credits: 25000, metals: 4000 }
  },
  GOV_MOVE_CAPITAL: {
    id: "GOV_MOVE_CAPITAL",
    category: "internal",
    params: { planetId: "id" },
    cost: { credits: 10000 }
  },
  // lib/development/ladder.ts: raise a world one rung. Its price depends on the rung, so the handler charges it.
  DEV_RAISE_WORLD: {
    id: "DEV_RAISE_WORLD",
    category: "internal",
    params: { planetId: "id" },
    cost: {}
  },
  // lib/combat/siege/command-orders.ts: main effort, feint, brace (or cancel one).
  MIL_COMMAND_ORDER: {
    id: "MIL_COMMAND_ORDER",
    category: "military",
    params: { planetId: "id" },
    cost: {}
  },
  // lib/combat/siege/ready.ts: the player ends their turn in a ground war.
  MIL_GROUND_READY: {
    id: "MIL_GROUND_READY",
    category: "military",
    params: { planetId: "id" },
    cost: {}
  },
  // lib/ai/ground-general.ts: the temperament of the general fighting a player's ground war.
  MIL_SET_GENERAL: {
    id: "MIL_SET_GENERAL",
    category: "military",
    params: { planetId: "id" },
    cost: {}
  },
  TECH_CLEAR_QUEUE: {
    id: "TECH_CLEAR_QUEUE",
    category: "research",
    params: {},
    cost: {}
  },
  // lib/tech/reform.ts: abandon a fork's chosen path. Political capital is
  // charged by executeOrder (POLITICAL_CAPITAL_COSTS), cohesion by the handler.
  TECH_DOCTRINAL_REFORM: {
    id: "TECH_DOCTRINAL_REFORM",
    category: "research",
    params: { group: "id" },
    cost: {}
  },
  MIL_SET_RESERVE: {
    id: "MIL_SET_RESERVE",
    category: "military",
    // With planetId: joins that world's reserve. Without: leaves it as a task force.
    params: { fleetId: "id" },
    cost: {}
  },
  MIL_MUSTER_ARMY: {
    id: "MIL_MUSTER_ARMY",
    category: "military",
    // Troops leave the garrison as an army, boarding embarkFleetId if named.
    params: { planetId: "id" },
    cost: {}
  },
  MIL_STAND_DOWN_ARMY: {
    id: "MIL_STAND_DOWN_ARMY",
    category: "military",
    params: { armyId: "id" },
    cost: {}
  },
  MIL_FLEET_STANCE: {
    id: "MIL_FLEET_STANCE",
    category: "military",
    // stance: 'open' | 'belt' — belt lurking needs a parked fleet in a belt system.
    params: { fleetId: "id", stance: "string" },
    cost: {}
  },
  MIL_ESTABLISH_GARRISON: {
    id: "MIL_ESTABLISH_GARRISON",
    category: "military",
    params: { targetId: "id", unitCount: "number" },
    cost: { credits: 200, manpower: 100 }
  },
  MIL_COMBAT_STANCE: {
    id: "MIL_COMBAT_STANCE",
    category: "military",
    params: { combatId: "id", stance: "string", prediction: "string" },
    cost: {}
  },
  MIL_COMBAT_DIRECTIVE: {
    id: "MIL_COMBAT_DIRECTIVE",
    category: "military",
    params: { combatId: "id", directive: "string" },
    cost: {}
  },
  MIL_MOVE_ARMY: {
    id: "MIL_MOVE_ARMY",
    category: "military",
    params: { armyId: "id", targetPlanetId: "id" },
    cost: { manpower: 10 }
  },
  MIL_EMBARK_ARMY: {
    id: "MIL_EMBARK_ARMY",
    category: "military",
    params: { armyId: "id", fleetId: "id" },
    cost: { credits: 50 }
  },
  MIL_DISEMBARK_ARMY: {
    id: "MIL_DISEMBARK_ARMY",
    category: "military",
    params: { armyId: "id", planetId: "id" },
    cost: { credits: 50 }
  },
  MIL_ESTABLISH_FORTIFICATION: {
    id: "MIL_ESTABLISH_FORTIFICATION",
    category: "military",
    params: { planetId: "id" },
    cost: { metals: 100, manpower: 200 }
  },
  MIL_ESTABLISH_FORWARD_BASE: {
    id: "MIL_ESTABLISH_FORWARD_BASE",
    category: "military",
    params: { systemId: "id" },
    cost: { credits: 800, metals: 400 }
  },
  MIL_LEAVE_SIEGE: {
    id: "MIL_LEAVE_SIEGE",
    category: "military",
    params: { planetId: "id" },
    cost: {}
  },
  MIL_SET_GROUND_TACTIC: {
    id: "MIL_SET_GROUND_TACTIC",
    category: "military",
    params: { planetId: "id", tacticId: "string" },
    cost: {}
  },
  MIL_MOVE_FORMATION: {
    id: "MIL_MOVE_FORMATION",
    category: "military",
    params: { planetId: "id", formationId: "id", sectorIndex: "number" },
    cost: {}
  },
  MIL_BATTLE_PLAN: {
    id: "MIL_BATTLE_PLAN",
    category: "military",
    params: { planetId: "id", mode: "string" },
    cost: {}
  },
  POW_DISPOSE: {
    id: "POW_DISPOSE",
    category: "military",
    params: { groupId: "id", disposition: "string" },
    cost: {}
  },
  MIL_SET_GROUND_PREDICTION: {
    id: "MIL_SET_GROUND_PREDICTION",
    category: "military",
    params: { planetId: "id", tacticId: "string" },
    cost: {}
  },
  MIL_TACTICAL_ENGAGE: {
    id: "MIL_TACTICAL_ENGAGE",
    category: "military",
    params: { systemId: "id", enemyFactionId: "id" },
    cost: {}
  },
  MIL_TACTICAL_RESULT: {
    id: "MIL_TACTICAL_RESULT",
    // Full payload is a TacticalResultPayload (lib/tactical/fleet-adapter.ts);
    // params lists only the scalar keys the queue can schema-check.
    category: "military",
    params: { systemId: "id", enemyFactionId: "id" },
    cost: {}
  },
  MIL_TACTICAL_ABORT: {
    id: "MIL_TACTICAL_ABORT",
    // Player closed the battle view without a result — release the
    // auto-resolve lock immediately instead of waiting for its timeout.
    category: "military",
    params: { systemId: "id" },
    cost: {}
  },

  // --- Diplomacy Actions ---
  DIP_DECLARE_WAR: {
    id: "DIP_DECLARE_WAR",
    category: "diplomatic",
    params: { targetFactionId: "id" },
    cost: {}
  },
  DIP_OFFER_PEACE: {
    id: "DIP_OFFER_PEACE",
    category: "diplomatic",
    params: { targetFactionId: "id" },
    cost: {}
  },
  DIP_PROPOSE_TREATY: {
    id: "DIP_PROPOSE_TREATY",
    category: "diplomatic",
    params: { targetFactionId: "id", treatyType: "string" },
    cost: {}
  },
  DIP_DEMAND_TRIBUTE: {
    id: "DIP_DEMAND_TRIBUTE",
    category: "diplomatic",
    params: { targetFactionId: "id", amount: "number" },
    cost: {}
  },
  DIP_SEND_ENVOY: {
    id: "DIP_SEND_ENVOY",
    category: "diplomatic",
    params: { targetFactionId: "id" },
    cost: { credits: 100 }
  },
  DIP_TRADE_PACT: {
    id: "DIP_TRADE_PACT",
    category: "diplomatic",
    params: { targetFactionId: "id", resource: "string", volume: "number" },
    cost: {}
  },
  // Kaer'Ruun only — the proposer check lives in createOffer, not here, so the
  // refusal reaches the player as an order failure with a reason.
  DIP_OFFER_CONTRACT: {
    id: "DIP_OFFER_CONTRACT",
    category: "diplomatic",
    params: { targetFactionId: "id", retainerPerTick: "number", termSeconds: "number" },
    cost: {}
  },
  // Sarrak only — the civilization check lives in checkSerumGate so a refusal
  // reaches the player with a reason. The COST is not optional: chargeOrderCost
  // returns true for any action it cannot find in this registry, so an
  // unregistered ability is a free one.
  SAR_ADMINISTER_SERUM: {
    id: "SAR_ADMINISTER_SERUM",
    category: "military",
    params: {},
    cost: { chemicals: 400, food: 200 }
  },
  // Gabagoonian only. NO cost here on purpose: the serving is paid in CAPACOLA
  // inside capacolaSurge, because the amount is chosen by the player and scales
  // the effect, which a fixed registry cost cannot express. The handler debits
  // the reserve itself and refuses when the pantry is bare.
  GAB_CAPACOLA_SURGE: {
    id: "GAB_CAPACOLA_SURGE",
    category: "military",
    params: { amount: "number" },
    cost: {}
  },
  // Banking Clan only. No registry cost on either: the principal is chosen by
  // the player and moved inside issueSovereignLoan, and a foreclosure collects
  // rather than spends. The civilization checks live in those functions so a
  // refusal reaches the player with a reason.
  BNK_ISSUE_LOAN: {
    id: "BNK_ISSUE_LOAN",
    category: "economic",
    params: { targetFactionId: "id", principal: "number", termTicks: "number" },
    cost: {}
  },
  BNK_FORECLOSE: {
    id: "BNK_FORECLOSE",
    category: "economic",
    params: { loanId: "id" },
    cost: {}
  },
  // Answering a standing political question. No registry cost: each resolution
  // carries its own political-capital price, charged inside resolveDebate where
  // the refusal can reach the player with a reason.
  GOV_RESOLVE_DEBATE: {
    id: "GOV_RESOLVE_DEBATE",
    category: "internal",
    params: { questionId: "id", resolutionId: "id" },
    cost: {}
  },
  // Buthari only — the civilization and cooldown checks live in checkCouncilGate
  // so a refusal reaches the player with a reason. Paid in their own sacred
  // harvest, which is why the Buthari are seeded with SACRED_FLORA.
  BUT_DEPLOY_CHAMPION: {
    id: "BUT_DEPLOY_CHAMPION",
    category: "military",
    params: { championId: "string", targetId: "id" },
    cost: { sacred_flora: 500 }
  },
  DIP_RESPOND_OFFER: {
    id: "DIP_RESPOND_OFFER",
    category: "diplomatic",
    params: { offerId: "id", response: "string" },
    cost: {}
  },
  DIP_WITHDRAW_OFFER: {
    id: "DIP_WITHDRAW_OFFER",
    category: "diplomatic",
    params: { offerId: "id" },
    cost: {}
  },
  DIP_BREAK_TREATY: {
    id: "DIP_BREAK_TREATY",
    category: "diplomatic",
    params: { treatyId: "id" },
    cost: {}
  },
  DIP_LAUNCH_GAMBIT: {
    id: "DIP_LAUNCH_GAMBIT",
    category: "diplomatic",
    params: { targetFactionId: "id", kind: "string" },
    cost: {}
  },
  DIP_RESPOND_GAMBIT: {
    id: "DIP_RESPOND_GAMBIT",
    category: "diplomatic",
    params: { gambitId: "id", response: "string" },
    cost: {}
  },
  DIP_IMPOSE_SANCTIONS: {
    id: "DIP_IMPOSE_SANCTIONS",
    category: "diplomatic",
    params: { targetFactionId: "id" },
    cost: {}
  },
  DIP_LIFT_SANCTIONS: {
    id: "DIP_LIFT_SANCTIONS",
    category: "diplomatic",
    params: { targetFactionId: "id" },
    cost: {}
  },
  DIP_MAKE_PROMISE: {
    id: "DIP_MAKE_PROMISE",
    category: "diplomatic",
    params: { targetFactionId: "id", kind: "string" },
    cost: {}
  },
  DIP_FULFILL_PROMISE: {
    id: "DIP_FULFILL_PROMISE",
    // Credits transferred by the handler from the pledged amount.
    category: "diplomatic",
    params: { promiseId: "id" },
    cost: {}
  },
  DIP_INTERVENE: {
    id: "DIP_INTERVENE",
    category: "diplomatic",
    params: { windowId: "id", stance: "string" },
    cost: {}
  },
  DIP_PLANT_RUMOR: {
    id: "DIP_PLANT_RUMOR",
    category: "diplomatic",
    params: { targetFactionId: "id" },
    cost: {}
  },

  // --- Espionage Actions ---
  ESP_ASSIGN_AGENT: {
    id: "ESP_ASSIGN_AGENT",
    category: "espionage",
    params: { agentId: "id", systemId: "id" },
    cost: { credits: 100 }
  },
  ESP_SET_COUNTERINTEL: {
    id: "ESP_SET_COUNTERINTEL",
    category: "espionage",
    // budget 0..1; regions { systemId: 0..1 } over systems the faction holds.
    // Paid hourly in Intel by tickCounterIntel, so nothing is charged here.
    params: { budget: "number", regions: "object" },
    cost: {}
  },
  ESP_FILE_ACCUSATION: {
    id: "ESP_FILE_ACCUSATION",
    category: "espionage",
    // Name the culprit of one of our own open cases (lib/espionage/case-board.ts).
    params: { caseId: "id", suspectId: "id" },
    cost: {}
  },
  REB_CRACKDOWN: {
    id: "REB_CRACKDOWN",
    category: "espionage",
    // A security crackdown on one of our worlds (lib/rebellion/cell-service.ts).
    // Costs political capital, charged in the handler after its checks pass.
    params: { planetId: "id" },
    cost: {}
  },
  REB_SPONSOR_CELL: {
    id: "REB_SPONSOR_CELL",
    category: "espionage",
    // Pay a rebel cell in a rival's territory (lib/rebellion/sponsor-service.ts).
    // Optional payload: armed, cutout, agentId. Charged per strategic tick by
    // tickSponsorships, so nothing is charged here.
    params: { cellId: "id" },
    cost: {}
  },
  REB_CUT_SPONSORSHIP: {
    id: "REB_CUT_SPONSORSHIP",
    category: "espionage",
    params: { sponsorshipId: "id" },
    cost: {}
  },
  // Item 13d: orders from a person leading a cell from hiding. The issuer is
  // their underground seat id; the worker checks they lead a cell
  // (lib/rebellion/underground-service.ts).
  REB_CELL_ACT: {
    id: "REB_CELL_ACT",
    category: "espionage",
    params: { act: "string" },
    cost: {}
  },
  REB_CELL_LIE_LOW: {
    id: "REB_CELL_LIE_LOW",
    category: "espionage",
    params: { on: "boolean" },
    cost: {}
  },
  REB_CELL_REFUSE_SPONSOR: {
    id: "REB_CELL_REFUSE_SPONSOR",
    category: "espionage",
    params: { sponsorshipId: "id" },
    cost: {}
  },
  REB_CELL_DECLARE: {
    id: "REB_CELL_DECLARE",
    category: "espionage",
    params: {},
    cost: {}
  },
  // Item 14b: a fallen empire's crew plays a job (lib/fallen/job-service.ts).
  // The page sends a job id and crew, then one choice id at a time; the worker
  // rolls every outcome.
  REB_JOB_START: {
    id: "REB_JOB_START",
    category: "espionage",
    params: { jobId: "string", crewIds: "object" },
    cost: {}
  },
  REB_JOB_CHOOSE: {
    id: "REB_JOB_CHOOSE",
    category: "espionage",
    params: { choiceId: "string" },
    cost: {}
  },
  // Item 14c: planning a job. targetId, approach, crewIds and roles are
  // re-checked by the worker (lib/fallen/job-service.ts setPlan).
  REB_JOB_PLAN: {
    id: "REB_JOB_PLAN",
    category: "espionage",
    params: { jobId: "string" },
    cost: {}
  },
  REB_JOB_RECON: {
    id: "REB_JOB_RECON",
    category: "espionage",
    params: { companionId: "string" },
    cost: {}
  },
  REB_JOB_GEAR: {
    id: "REB_JOB_GEAR",
    category: "espionage",
    // Paid from the movement's own treasury inside buyGear, not the empire's.
    params: { gearId: "string" },
    cost: {}
  },
  // Item 14f: fallen leaders join forces (lib/fallen/fellows-service.ts) and
  // ask a standing empire for sanctuary (lib/fallen/sanctuary-service.ts).
  // Issued from an underground seat; the worker checks they lead a cell.
  REB_CREW_JOIN: {
    id: "REB_CREW_JOIN",
    category: "espionage",
    params: { cellId: "string" },
    cost: {}
  },
  REB_CREW_LEAVE: {
    id: "REB_CREW_LEAVE",
    category: "espionage",
    params: { cellId: "string" },
    cost: {}
  },
  REB_JOB_COMMIT: {
    id: "REB_JOB_COMMIT",
    category: "espionage",
    params: { leadCellId: "string" },
    cost: {}
  },
  REB_SANCTUARY_ASK: {
    id: "REB_SANCTUARY_ASK",
    category: "espionage",
    params: { factionId: "string" },
    cost: {}
  },
  REB_SANCTUARY_LEAVE: {
    id: "REB_SANCTUARY_LEAVE",
    category: "espionage",
    params: {},
    cost: {}
  },
  // Issued by an empire: the host's answer (open, quiet, refuse, end,
  // refuse_demand, hand_over) and the conqueror's demand.
  REB_SANCTUARY_ANSWER: {
    id: "REB_SANCTUARY_ANSWER",
    category: "diplomatic",
    params: { sanctuaryId: "string", answer: "string" },
    cost: {}
  },
  REB_SANCTUARY_DEMAND: {
    id: "REB_SANCTUARY_DEMAND",
    category: "diplomatic",
    params: { sanctuaryId: "string" },
    cost: {}
  },
  ESP_PURSUE_LEAD: {
    id: "ESP_PURSUE_LEAD",
    category: "espionage",
    // Pursue a line of inquiry on one of our open files (lib/espionage/case-board.ts).
    // payload.targetFactionId is required by the 'sources' lead only. Intel is
    // charged by pursueLead itself, so a refused lead costs nothing.
    params: { caseId: "id", lead: "string" },
    cost: {}
  },
  ESP_LEAK_CASE: {
    id: "ESP_LEAK_CASE",
    category: "espionage",
    // Give an open case to the press, naming a suspect, with no diplomatic weight.
    params: { caseId: "id", suspectId: "id" },
    cost: {}
  },
  ESP_LAUNCH_CATALOG_OP: {
    id: "ESP_LAUNCH_CATALOG_OP",
    category: "espionage",
    params: { targetFactionId: "id", targetRegionId: "id", definitionId: "string" },
    // Intel and credits vary per catalog definition; launchCatalogOperation
    // checks and deducts both, so a refused launch costs nothing.
    cost: {}
  },
  ESP_RECRUIT_AGENT: {
    id: "ESP_RECRUIT_AGENT",
    category: "espionage",
    // Credits cost varies per candidate — deducted by the worker handler
    // from payload.candidate.recruitmentCost, not via the static cost gate.
    params: { candidate: "object" },
    cost: {}
  },
  ESP_RECALL_AGENT: {
    id: "ESP_RECALL_AGENT",
    category: "espionage",
    params: { agentId: "id" },
    cost: {}
  },
  ESP_SEIZE_OPPORTUNITY: {
    id: "ESP_SEIZE_OPPORTUNITY",
    category: "espionage",
    // Cost varies per opportunity — validated and deducted by seizeOpportunity.
    params: { opportunityId: "id" },
    cost: {}
  },
  ESP_INFILTRATE_NETWORK: {
    id: "ESP_INFILTRATE_NETWORK",
    category: "espionage",
    params: { targetId: "id" },
    cost: { intel: 50, credits: 500 }
  },
  ESP_SABOTAGE_FACILITY: {
    id: "ESP_SABOTAGE_FACILITY",
    category: "espionage",
    params: { targetBuildingId: "id" },
    cost: { intel: 100, credits: 1000 }
  },
  ESP_STEAL_TECHNOLOGY: {
    id: "ESP_STEAL_TECHNOLOGY",
    category: "espionage",
    params: { targetFactionId: "id" },
    cost: { intel: 200 }
  },
  ESP_INCITE_UNREST: {
    id: "ESP_INCITE_UNREST",
    category: "espionage",
    params: { targetPlanetId: "id" },
    cost: { intel: 150, credits: 800 }
  },

  // --- Economic Actions ---
  ECON_UPDATE_POLICY: {
    id: "ECON_UPDATE_POLICY",
    category: "economic",
    params: { factionId: "id" },
    cost: {}
  },
  ECON_SET_FOCUS: {
    id: "ECON_SET_FOCUS",
    category: "economic",
    params: { resource: "string" },
    cost: {}
  },
  PLANET_SET_LOGISTICS_PRIORITY: {
    id: "PLANET_SET_LOGISTICS_PRIORITY",
    category: "economic",
    params: { planetId: "id", priority: "string" },
    cost: {}
  },
  ORBITAL_CONSTRUCT: {
    id: "ORBITAL_CONSTRUCT",
    category: "economic",
    // Cost is per-structure and charged from the orbital catalog by the handler.
    params: { planetId: "id", structureId: "string" },
    cost: {}
  },
  ORBITAL_CANCEL: {
    id: "ORBITAL_CANCEL",
    category: "economic",
    params: { planetId: "id", slotId: "id" },
    cost: {}
  },
  ORBITAL_DEMOLISH: {
    id: "ORBITAL_DEMOLISH",
    category: "economic",
    params: { planetId: "id", slotId: "id" },
    cost: {}
  },
  INFRA_UPGRADE_TRACK: {
    id: "INFRA_UPGRADE_TRACK",
    category: "economic",
    // Cost scales with the level already held; the handler prices it per track.
    params: { planetId: "id", trackId: "string" },
    cost: {}
  },
  INFRA_CANCEL_TRACK: {
    id: "INFRA_CANCEL_TRACK",
    category: "economic",
    params: { planetId: "id", trackId: "string" },
    cost: {}
  },
  PLANET_SET_SPECIALIZATION: {
    id: "PLANET_SET_SPECIALIZATION",
    category: "economic",
    // Cost is per-specialization and doubled when retooling; priced by the handler.
    params: { planetId: "id", specializationId: "string" },
    cost: {}
  },
  PLANET_CLEAR_SPECIALIZATION: {
    id: "PLANET_CLEAR_SPECIALIZATION",
    category: "economic",
    params: { planetId: "id" },
    cost: {}
  },
  ECON_ESTABLISH_ROUTE: {
    id: "ECON_ESTABLISH_ROUTE",
    category: "economic",
    params: { targetFactionId: "id", resource: "string", amount: "number" },
    cost: { credits: 200 }
  },
  ECON_ESTABLISH_COMPANY: {
    id: "ECON_ESTABLISH_COMPANY",
    category: "economic",
    params: { baseName: "string", headquartersSystemId: "id" },
    cost: { credits: 5000 }
  },
  ECON_INVEST_COMPANY: {
    id: "ECON_INVEST_COMPANY",
    category: "economic",
    params: { companyId: "id", amount: "number" },
    cost: {} // dynamic: the invested amount is charged in the handler
  },
  ECON_LIQUIDATE_COMPANY: {
    id: "ECON_LIQUIDATE_COMPANY",
    category: "economic",
    params: { companyId: "id" },
    cost: {}
  },
  ECON_GRANT_MONOPOLY: {
    id: "ECON_GRANT_MONOPOLY",
    category: "economic",
    params: { companyId: "id", resource: "string", systemIds: "object" },
    cost: {}
  },
  ECON_ISSUE_SHARES: {
    id: "ECON_ISSUE_SHARES",
    category: "economic",
    params: { companyId: "id", shareCount: "number" },
    cost: {} // dynamic: share cost charged in the handler
  },
  ECON_COMMAND_PRIVATEERS: {
    id: "ECON_COMMAND_PRIVATEERS",
    category: "economic",
    params: { companyId: "id" },
    cost: { credits: 1000 }
  },
  ECON_TAX_COLONIES: {
    id: "ECON_TAX_COLONIES",
    category: "economic",
    params: { companyId: "id" },
    cost: {}
  },
  ECON_AWARD_STRATEGIC_BONUS: {
    id: "ECON_AWARD_STRATEGIC_BONUS",
    category: "economic",
    params: { credits: "number", influence: "number" },
    cost: {}
  },
  ECON_MARKET_BUY: {
    id: "ECON_MARKET_BUY",
    category: "economic",
    params: { resource: "string", amount: "number" },
    cost: {} // credits settled at market price inside the handler
  },
  ECON_MARKET_SELL: {
    id: "ECON_MARKET_SELL",
    category: "economic",
    params: { resource: "string", amount: "number" },
    cost: {} // goods drawn from planet stockpile inside the handler
  },
  ECON_ASSIGN_ESCORTS: {
    id: "ECON_ASSIGN_ESCORTS",
    category: "economic",
    params: { routeId: "id", level: "number" },
    cost: { credits: 500 }
  },

  // --- Charter Corporations ---
  // Founding capital, political capital and every credit cost below are priced
  // per-charter inside the handler; the charter as written decides what it costs.
  CORP_FOUND_CHARTER: {
    id: "CORP_FOUND_CHARTER",
    category: "economic",
    params: {
      baseName: "string", headquartersSystemId: "id", mission: "string",
      territory: "string", rights: "object", ownership: "object",
      profitShareToState: "number", foundingCapital: "number",
      // termDays is read by the handler but deliberately not listed: every
      // key here is REQUIRED by the order queue, and the term is optional
      // (it defaults to the standard grant).
    },
    cost: {}
  },
  CORP_RESPOND_DEMAND: {
    id: "CORP_RESPOND_DEMAND",
    category: "internal",
    params: { demandId: "id", response: "string" },
    cost: {}
  },
  CORP_RESPOND_PROPOSAL: {
    id: "CORP_RESPOND_PROPOSAL",
    category: "economic",
    params: { proposalId: "id", response: "string" },
    cost: {}
  },
  CORP_RESOLVE_CRISIS: {
    id: "CORP_RESOLVE_CRISIS",
    category: "crisis",
    params: { crisisId: "id", optionId: "string" },
    cost: {}
  },
  CORP_BUY_SHARES: {
    id: "CORP_BUY_SHARES",
    category: "economic",
    params: { companyId: "id", shareCount: "number" },
    cost: {}
  },
  CORP_SELL_SHARES: {
    id: "CORP_SELL_SHARES",
    category: "economic",
    params: { companyId: "id", shareCount: "number" },
    cost: {}
  },
  CORP_HOSTILE_TAKEOVER: {
    id: "CORP_HOSTILE_TAKEOVER",
    category: "economic",
    params: { companyId: "id" },
    cost: {}
  },
  CORP_MERGE: {
    id: "CORP_MERGE",
    category: "economic",
    params: { survivorId: "id", absorbedId: "id" },
    cost: {}
  },
  CORP_SET_HOST_POLICY: {
    id: "CORP_SET_HOST_POLICY",
    category: "diplomatic",
    params: { companyId: "id", stance: "string", tariffRate: "number" },
    cost: {}
  },
  CORP_NATIONALIZE: {
    id: "CORP_NATIONALIZE",
    category: "internal",
    params: { companyId: "id" },
    cost: {}
  },
  CORP_REVOKE_CHARTER: {
    id: "CORP_REVOKE_CHARTER",
    category: "internal",
    params: { companyId: "id" },
    cost: {}
  },
  CORP_GRANT_RIGHT: {
    id: "CORP_GRANT_RIGHT",
    category: "internal",
    params: { companyId: "id", right: "string" },
    cost: {}
  },
  CORP_REVOKE_RIGHT: {
    id: "CORP_REVOKE_RIGHT",
    category: "internal",
    params: { companyId: "id", right: "string" },
    cost: {}
  },
  CORP_SET_PROFIT_SHARE: {
    id: "CORP_SET_PROFIT_SHARE",
    category: "economic",
    params: { companyId: "id", profitShareToState: "number" },
    cost: {}
  },
  CORP_SUBSIDIZE: {
    id: "CORP_SUBSIDIZE",
    category: "economic",
    params: { companyId: "id", amount: "number" },
    cost: {} // dynamic: the subsidy is charged in the handler
  },
  CORP_RESPOND_RENEWAL: {
    id: "CORP_RESPOND_RENEWAL",
    category: "internal",
    params: { renewalId: "id", response: "string" },
    cost: {}
  },
  CORP_REFLAG: {
    id: "CORP_REFLAG",
    category: "economic",
    params: { companyId: "id" },
    cost: {} // political capital, priced per company in the handler
  },
  CORP_BORROW: {
    id: "CORP_BORROW",
    category: "economic",
    params: { companyId: "id", amount: "number" },
    cost: {}
  },

  // --- Economic / Development Actions ---
  PLANET_CONSTRUCT_BUILDING: {
    id: "PLANET_CONSTRUCT_BUILDING",
    category: "economic",
    params: { planetId: "id", buildingType: "string" },
    cost: {}
  },
  PLANET_UPGRADE_BUILDING: {
    id: "PLANET_UPGRADE_BUILDING",
    category: "economic",
    params: { buildingId: "id" },
    cost: {}
  },
  PLANET_REPAIR_BUILDING: {
    id: "PLANET_REPAIR_BUILDING",
    category: "economic",
    params: { buildingId: "id" },
    cost: {}
  },
  PLANET_DEMOLISH_BUILDING: {
    id: "PLANET_DEMOLISH_BUILDING",
    category: "economic",
    params: { buildingId: "id" },
    cost: {}
  },
  PLANET_RECRUIT_UNITS: {
    id: "PLANET_RECRUIT_UNITS",
    category: "economic",
    params: { planetId: "id", unitType: "string", count: "number" },
    cost: {}
  },

  // --- Other Actions ---
  TECH_START_RESEARCH: {
    id: "TECH_START_RESEARCH",
    category: "research",
    params: { techId: "id" },
    cost: {}
  },
  IDEO_ENACT_POLICY: {
    id: "IDEO_ENACT_POLICY",
    category: "internal",
    params: { policyId: "id" },
    cost: {}
  },
  // Government Phase 1: policies are paid for in political capital, charged by
  // the worker inside the policy service — no resource cost here.
  GOV_ENACT_POLICY: {
    id: "GOV_ENACT_POLICY",
    category: "internal",
    params: { policyId: "id" },
    cost: {}
  },
  GOV_REPEAL_POLICY: {
    id: "GOV_REPEAL_POLICY",
    category: "internal",
    params: { policyId: "id" },
    cost: {}
  },
  // Phase 3: cabinet and governors. Political capital is charged worker-side.
  GOV_APPOINT_MINISTER: {
    id: "GOV_APPOINT_MINISTER",
    category: "internal",
    params: { portfolio: "id", leaderId: "id" },
    cost: {}
  },
  GOV_DISMISS_MINISTER: {
    id: "GOV_DISMISS_MINISTER",
    category: "internal",
    params: { portfolio: "id" },
    cost: {}
  },
  GOV_APPOINT_GOVERNOR: {
    id: "GOV_APPOINT_GOVERNOR",
    category: "internal",
    params: { planetId: "id", leaderId: "id" },
    cost: {}
  },
  // Phase 4: parliament and the officer corps. Political capital charged worker-side.
  GOV_LOBBY_PARTY: {
    id: "GOV_LOBBY_PARTY",
    category: "internal",
    params: { billId: "id", partyId: "id" },
    cost: {}
  },
  GOV_DECREE_POLICY: {
    id: "GOV_DECREE_POLICY",
    category: "internal",
    params: { policyId: "id" },
    cost: {}
  },
  GOV_PURGE_OFFICERS: {
    id: "GOV_PURGE_OFFICERS",
    category: "internal",
    params: {},
    cost: {}
  },
  // Phase 6.2: answering a defiant world. Cost varies by response, so it is
  // charged worker-side in the defiance service rather than declared here.
  GOV_ANSWER_DEFIANCE: {
    id: "GOV_ANSWER_DEFIANCE",
    category: "internal",
    params: { eventId: "id", response: "id" },
    cost: {}
  },
  // Phase 6.3: negotiating (or crushing) a region that wants out.
  GOV_GRANT_CONCESSION: {
    id: "GOV_GRANT_CONCESSION",
    category: "internal",
    params: { crisisId: "id", demandId: "id" },
    cost: {}
  },
  GOV_SUPPRESS_SECESSION: {
    id: "GOV_SUPPRESS_SECESSION",
    category: "internal",
    params: { crisisId: "id" },
    cost: {}
  },
  // Handing a system to your advisors, or taking it back. Free, and reversible
  // in one click: the whole point is that a player can leave.
  GOV_SET_DELEGATION: {
    id: "GOV_SET_DELEGATION",
    category: "internal",
    params: { system: "string", enabled: "boolean" },
    cost: {}
  },
  // The veto feed (lib/delegation/advisor-proposals.ts): approve, decline or
  // always-approve something the advisors proposed. Free in itself — the
  // proposal's own order pays its own price when it runs.
  ADV_RESOLVE_PROPOSAL: {
    id: "ADV_RESOLVE_PROPOSAL",
    category: "internal",
    params: { proposalId: "id", decision: "string" },
    cost: {}
  },
  // Take an action off the advisors' Always list: they ask again from now on.
  ADV_REVOKE_ALWAYS: {
    id: "ADV_REVOKE_ALWAYS",
    category: "internal",
    params: { actionId: "string" },
    cost: {}
  },
  // A reaction to a gazette article (lib/narrative/reactions.ts): runs the
  // named order and records that it was an answer to the news, so the
  // narrator writes the follow-up. The inner order pays its own price.
  PRESS_REACT: {
    id: "PRESS_REACT",
    category: "internal",
    params: { articleId: "id", actionId: "string" },
    cost: {}
  },
  // A seated minister's plot (lib/government/plots.ts). Issued through a
  // seat only; the worker refuses them from the ruler. Free: the price is
  // what happens when it goes wrong.
  PLOT_START: {
    id: "PLOT_START",
    category: "internal",
    params: { kind: "string" },
    cost: {}
  },
  PLOT_SOUND_OUT: {
    id: "PLOT_SOUND_OUT",
    category: "internal",
    params: { actorId: "id" },
    cost: {}
  },
  PLOT_ANSWER: {
    id: "PLOT_ANSWER",
    category: "internal",
    params: { plotId: "id", answer: "string" },
    cost: {}
  },
  PLOT_ABANDON: {
    id: "PLOT_ABANDON",
    category: "internal",
    params: {},
    cost: {}
  },
  PLOT_STRIKE: {
    id: "PLOT_STRIKE",
    category: "internal",
    params: {},
    cost: {}
  },
  // The crisis window (lib/government/crisis.ts). The ruler's verbs are
  // charged in political capital inside the handler; the plotter's in favours.
  CRISIS_SECURE: {
    id: "CRISIS_SECURE",
    category: "internal",
    params: { actorId: "id" },
    cost: {}
  },
  CRISIS_ARREST: {
    id: "CRISIS_ARREST",
    category: "internal",
    params: { actorId: "id" },
    cost: {}
  },
  CRISIS_SEIZE: {
    id: "CRISIS_SEIZE",
    category: "internal",
    params: {},
    cost: {}
  },
  CRISIS_FLEE: {
    id: "CRISIS_FLEE",
    category: "internal",
    params: {},
    cost: {}
  },
  CRISIS_SIDE: {
    id: "CRISIS_SIDE",
    category: "internal",
    params: { side: "string" },
    cost: {}
  },
  // Phase 6.5: taking a public side in someone else's collapse.
  DIP_RECOGNIZE_BREAKAWAY: {
    id: "DIP_RECOGNIZE_BREAKAWAY",
    category: "diplomatic",
    params: { rebelFactionId: "id" },
    cost: {}
  },
  DIP_GUARANTEE_BREAKAWAY: {
    id: "DIP_GUARANTEE_BREAKAWAY",
    category: "diplomatic",
    params: { rebelFactionId: "id" },
    cost: {}
  },
  INTERNAL_PURGE_FACTION: {
    id: "INTERNAL_PURGE_FACTION",
    category: "internal",
    params: { targetFactionId: "id" },
    cost: {}
  },
  LEADER_RECRUIT: {
    id: "LEADER_RECRUIT",
    category: "internal",
    params: { leaderId: "id" },
    cost: { credits: 500 }
  },
  LEADER_ASSIGN: {
    id: "LEADER_ASSIGN",
    category: "internal",
    params: { leaderId: "id", assignmentId: "id" },
    cost: {}
  },
  FACTION_JOIN: {
    id: "FACTION_JOIN",
    category: "internal",
    params: { name: "string" },
    cost: {}
  },
  PLANET_CLAIM: {
    id: "PLANET_CLAIM",
    category: "economic",
    params: { planetId: "id" },
    // Must match COLONY_COST in lib/exploration/colonize-service.ts — this
    // entry charges the player path (chargeOrderCost), COLONY_COST charges the
    // AI path, and a refused claim refunds these exact numbers.
    cost: { credits: 20000, metals: 1000, food: 1000 }
  },
  EXPLORE_ISSUE_ORDER: {
    id: "EXPLORE_ISSUE_ORDER",
    category: "military",
    params: { fleetId: "id", targetSystemId: "id", mode: "string" },
    cost: { credits: 500 }
  },
  EXPLORE_RELAY_PING: {
    id: "EXPLORE_RELAY_PING",
    category: "military",
    params: { targetSystemId: "id" },
    // Priced by distance from the nearest shipyard, not a flat fee — the
    // handler quotes and charges it itself (lib/exploration/ping-cost.ts),
    // so the central affordability gate sees an empty cost here.
    cost: {}
  },
  DISCOURSE_POST_OPINION: {
    id: "DISCOURSE_POST_OPINION",
    category: "cultural",
    params: { content: "string", topic: "string" },
    cost: {}
  },
  DISCOURSE_VOTE_OPINION: {
    id: "DISCOURSE_VOTE_OPINION",
    category: "cultural",
    params: { opinionId: "id", support: "boolean" },
    cost: {}
  },
  DISCOURSE_CENSOR_OPINION: {
    id: "DISCOURSE_CENSOR_OPINION",
    category: "cultural",
    params: { opinionId: "id" },
    cost: {}
  }
};
