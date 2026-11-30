/**
 * lib/actions/types.ts
 * 
 * Formalizes all player-facing action types following the user specification.
 * This provides a unified schema for backend commands and UI actions.
 */

export type ResourceType =
  | "food"
  | "happiness"
  | "metals"
  | "chemicals"
  | "construction"
  | "research"
  | "ammo"
  | "manpower"
  | "credits"
  | "influence"
  | "intel"
  // Civilization luxuries. chargeOrderCost uppercases these against the Resource
  // enum and skips any key a faction has no reserve for, so an ability priced in
  // someone else's luxury is simply free to them — which is the intent.
  | "sacred_flora"
  | "capacola";

export type TechCategory =
  | "military"
  | "economic"
  | "diplomatic"
  | "cultural"
  | "enlightenment"
  | "government"
  | "espionage"
  | "trade";

export type UnitDomain = "orbital" | "ground" | "civilian" | "covert";

export type UnitType =
  | "infantry" | "tanks" | "anti_tank" | "airborne" | "special_ops"
  | "fighter" | "bomber" | "corvette" | "frigate" | "destroyer"
  | "cruiser" | "battleship" | "carrier" | "dreadnought"
  | "colony_ship" | "science_vessel" | "trade_ship";

export type ActionCategory =
  | "military" | "diplomatic" | "espionage" | "economic" | "cultural"
  | "internal" | "crisis" | "research";

export type PlayerActionId =
  // Military
  | "MIL_MOVE_FLEET"
  | "MIL_BUILD_FLEET"
  | "MIL_CREATE_ARMY"
  | "MIL_RECRUIT_FORMATION_UNIT"
  | "MIL_REFIT_FLEET"
  | "MIL_ATTACK_FLEET"
  | "MIL_BOMBARD_PLANET"
  | "MIL_INVASION_PLANET"
  | "MIL_COMMANDO_RAID"
  | "MIL_AIR_DROP"
  | "MIL_GLASS_PLANET"
  | "MIL_BUILD_WORLDBREAKER"
  | "MIL_CRACK_PLANET"
  | "MIL_GROUND_MOMENT"
  | "MIL_GROUND_CALL_IN"
  | "NATIVE_ACTION"
  | "PLANET_SET_GUN_TARGET"
  | "MIL_ORBIT_PLANET"
  | "MIL_FLEET_STANCE"
  | "MIL_RENAME_FORMATION"
  | "MIL_SET_RESERVE"
  | "TECH_CRASH_PROGRAM"
  | "TECH_QUEUE_RESEARCH"
  | "TECH_CLEAR_QUEUE"
  | "MIL_SET_GENERAL"
  | "MIL_GROUND_READY"
  | "MIL_COMMAND_ORDER"
  | "GOV_FOUND_SECTOR_CAPITAL"
  | "DEV_RAISE_WORLD"
  | "GOV_MOVE_CAPITAL"
  | "TECH_DOCTRINAL_REFORM"
  | "CAMPAIGN_SKIP"
  | "MIL_MUSTER_ARMY"
  | "MIL_STAND_DOWN_ARMY"
  | "MIL_BUILD_CIVILIAN"
  | "CIV_SET_TRADE_ROUTE"
  | "CIV_FOUND_OUTPOST"
  | "OUTPOST_ORDER"
  | "MIL_ESTABLISH_GARRISON"
  | "MIL_COMBAT_STANCE"
  | "MIL_COMBAT_DIRECTIVE"
  | "MIL_MOVE_ARMY"
  | "MIL_EMBARK_ARMY"
  | "MIL_DISEMBARK_ARMY"
  | "MIL_ESTABLISH_FORTIFICATION"
  | "MIL_ESTABLISH_FORWARD_BASE"
  | "MIL_LEAVE_SIEGE"
  | "MIL_SET_GROUND_TACTIC"
  | "POW_DISPOSE"
  | "MIL_MOVE_FORMATION"
  | "MIL_BATTLE_PLAN"
  | "MIL_SET_GROUND_PREDICTION"
  | "MIL_TACTICAL_ENGAGE"
  | "MIL_TACTICAL_RESULT"
  | "MIL_TACTICAL_ABORT"
  // Diplomacy
  | "DIP_DECLARE_WAR"
  | "DIP_OFFER_PEACE"
  | "DIP_PROPOSE_TREATY"
  | "DIP_DEMAND_TRIBUTE"
  | "DIP_SEND_ENVOY"
  | "DIP_TRADE_PACT"
  | "DIP_OFFER_CONTRACT"
  | "SAR_ADMINISTER_SERUM"
  | "GAB_CAPACOLA_SURGE"
  | "BNK_ISSUE_LOAN"
  | "BNK_FORECLOSE"
  | "GOV_RESOLVE_DEBATE"
  | "BUT_DEPLOY_CHAMPION"
  | "DIP_RESPOND_OFFER"
  | "DIP_WITHDRAW_OFFER"
  | "DIP_BREAK_TREATY"
  | "DIP_LAUNCH_GAMBIT"
  | "DIP_RESPOND_GAMBIT"
  | "DIP_IMPOSE_SANCTIONS"
  | "DIP_LIFT_SANCTIONS"
  | "DIP_MAKE_PROMISE"
  | "DIP_FULFILL_PROMISE"
  | "DIP_INTERVENE"
  | "DIP_PLANT_RUMOR"
  // Espionage
  | "ESP_ASSIGN_AGENT"
  | "ESP_RECRUIT_AGENT"
  | "ESP_RECALL_AGENT"
  | "ESP_SEIZE_OPPORTUNITY"
  | "ESP_LAUNCH_CATALOG_OP"
  | "ESP_SET_COUNTERINTEL"
  | "ESP_FILE_ACCUSATION"
  | "ESP_LEAK_CASE"
  | "ESP_PURSUE_LEAD"
  | "REB_CRACKDOWN"
  | "REB_SPONSOR_CELL"
  | "REB_CUT_SPONSORSHIP"
  | "REB_CELL_ACT"
  | "REB_CELL_LIE_LOW"
  | "REB_CELL_REFUSE_SPONSOR"
  | "REB_CELL_DECLARE"
  | "REB_JOB_START"
  | "REB_JOB_CHOOSE"
  | "REB_JOB_PLAN"
  | "REB_JOB_RECON"
  | "REB_JOB_GEAR"
  | "REB_CREW_JOIN"
  | "REB_CREW_LEAVE"
  | "REB_JOB_COMMIT"
  | "REB_SANCTUARY_ASK"
  | "REB_SANCTUARY_LEAVE"
  | "REB_SANCTUARY_ANSWER"
  | "REB_SANCTUARY_DEMAND"
  | "ESP_INFILTRATE_NETWORK"
  | "ESP_SABOTAGE_FACILITY"
  | "ESP_STEAL_TECHNOLOGY"
  | "ESP_INCITE_UNREST"
  // Economic
  | "ECON_UPDATE_POLICY"
  | "ECON_SET_FOCUS"
  | "ECON_ESTABLISH_ROUTE"
  | "ECON_ESTABLISH_COMPANY"
  | "ECON_INVEST_COMPANY"
  | "ECON_LIQUIDATE_COMPANY"
  | "ECON_GRANT_MONOPOLY"
  | "ECON_ISSUE_SHARES"
  | "ECON_COMMAND_PRIVATEERS"
  | "ECON_TAX_COLONIES"
  | "ECON_AWARD_STRATEGIC_BONUS"
  | "ECON_MARKET_BUY"
  | "ECON_MARKET_SELL"
  | "ECON_ASSIGN_ESCORTS"
  // Charter Corporations
  | "CORP_FOUND_CHARTER"
  | "CORP_RESPOND_DEMAND"
  | "CORP_RESPOND_PROPOSAL"
  | "CORP_RESOLVE_CRISIS"
  | "CORP_BUY_SHARES"
  | "CORP_SELL_SHARES"
  | "CORP_HOSTILE_TAKEOVER"
  | "CORP_MERGE"
  | "CORP_SET_HOST_POLICY"
  | "CORP_NATIONALIZE"
  | "CORP_REVOKE_CHARTER"
  | "CORP_GRANT_RIGHT"
  | "CORP_REVOKE_RIGHT"
  | "CORP_SET_PROFIT_SHARE"
  | "CORP_SUBSIDIZE"
  | "CORP_RESPOND_RENEWAL"
  | "CORP_REFLAG"
  | "CORP_BORROW"
  // Economic / Development
  | "PLANET_CONSTRUCT_BUILDING"
  | "PLANET_SET_LOGISTICS_PRIORITY"
  | "ORBITAL_CONSTRUCT"
  | "ORBITAL_CANCEL"
  | "ORBITAL_DEMOLISH"
  | "INFRA_UPGRADE_TRACK"
  | "INFRA_CANCEL_TRACK"
  | "PLANET_SET_SPECIALIZATION"
  | "PLANET_CLEAR_SPECIALIZATION"
  | "PLANET_UPGRADE_BUILDING"
  | "PLANET_REPAIR_BUILDING"
  | "PLANET_DEMOLISH_BUILDING"
  | "PLANET_RECRUIT_UNITS"
  // Other
  | "TECH_START_RESEARCH"
  | "IDEO_ENACT_POLICY"
  | "GOV_ENACT_POLICY"
  | "GOV_REPEAL_POLICY"
  | "GOV_APPOINT_MINISTER"
  | "GOV_DISMISS_MINISTER"
  | "GOV_APPOINT_GOVERNOR"
  | "GOV_LOBBY_PARTY"
  | "GOV_DECREE_POLICY"
  | "GOV_PURGE_OFFICERS"
  | "GOV_ANSWER_DEFIANCE"
  | "GOV_GRANT_CONCESSION"
  | "GOV_SUPPRESS_SECESSION"
  | "GOV_SET_DELEGATION"
  | "ADV_RESOLVE_PROPOSAL"
  | "ADV_REVOKE_ALWAYS"
  | "PRESS_REACT"
  | "PLOT_START"
  | "PLOT_SOUND_OUT"
  | "PLOT_ANSWER"
  | "PLOT_ABANDON"
  | "PLOT_STRIKE"
  | "CRISIS_SECURE"
  | "CRISIS_ARREST"
  | "CRISIS_SEIZE"
  | "CRISIS_FLEE"
  | "CRISIS_SIDE"
  | "DIP_RECOGNIZE_BREAKAWAY"
  | "DIP_GUARANTEE_BREAKAWAY"
  | "INTERNAL_PURGE_FACTION"
  | "LEADER_RECRUIT"
  | "LEADER_ASSIGN"
  | "FACTION_JOIN"
  | "PLANET_CLAIM"
  | "EXPLORE_ISSUE_ORDER"
  | "EXPLORE_RELAY_PING"
  | "DISCOURSE_POST_OPINION"
  | "DISCOURSE_VOTE_OPINION"
  | "DISCOURSE_CENSOR_OPINION";

export interface ActionResult<T = void> {
  success: boolean;
  error?: string;
  data?: T;
}

export interface ActionSchema {
  id: PlayerActionId;
  category: ActionCategory;
  params: Record<string, "string" | "number" | "boolean" | "id" | "object">;
  cost: Partial<Record<ResourceType, number>>;
  requirements?: {
    techIds?: string[];
    buildingTypes?: string[];
    intelLevel?: number;
  };
}

export interface PlayerAction {
  id: string; // instance ID
  actionId: PlayerActionId;
  issuerId: string; // faction ID
  targetId?: string; // system, planet, fleet, or faction ID
  payload: Record<string, any>;
  timestamp: number;
}
