/**
 * lib/construction/construction-types.ts
 * Planetary Construction System - Core Models
 */

import { ResourceId } from '../../types/index';
import { PlanetaryDefenseState, GroundSiegeState } from '../combat/siege/siege-types';
import type { OrbitalState } from '../orbital/orbital-types';
import type { InfrastructureNetwork } from '../infrastructure/infrastructure-types';
import type { SpecializationState } from '../specialization/specialization-types';

export type PlanetType = 
  | "standard" 
  | "industrial" 
  | "agricultural" 
  | "fortress" 
  | "research" 
  | "moon" 
  | "megaplanet"
  | "capital"
  | "hive"

  | "prison"
  | "resort"
  | "tomb"
  | "ocean"
  | "arctic"
  | "desert"
  | "gas_giant";

export type DistrictType = "industrial" | "research" | "military" | "civilian" | "agricultural" | "any";
export type ConstructionState = "empty" | "under_construction" | "active" | "ruined";
export type BuildingCategory = "resource" | "industrial" | "military" | "research" | "society" | "defense" | "space" | "logistics";
export type BuildingType = string;

export type ShipType = "trade_fleet" | "corvette" | "frigate" | "destroyer" | "sensor_relay" | "exploration_node";

export interface SpaceBuildOrder {
  orderId: string;
  shipType: ShipType;
  planetId: string;
  systemId: string;
  startedAtSeconds: number;
  completesAtSeconds: number;
  cost: BuildingCost;
}

export interface BuildingEffect {
  type: string;
  value: number;
  target?: string;
}

export interface BuildingCost {
  metals: number;
  chemicals: number;
  food: number;
  manpower: number;
  credits: number; // Added for UI
  energy?: number;
  rares?: number; // Added for UI
}

export interface BuildingUpkeep {
  metals?: number;
  chemicals?: number;
  food?: number;
  manpower?: number;
  energy?: number;
  credits?: number;
  /** Standing munitions draw — orbital weapon platforms burn through magazines. */
  ammo?: number;
}

export interface BuildingDefinition {
  id: string;
  name: string;
  description: string; // Added for UI
  category: BuildingCategory;
  tier: number;
  allowedDistricts: DistrictType[];
  infrastructureRequired: number;
  cost: BuildingCost;
  upkeep: BuildingUpkeep;
  buildTimeSeconds: number;
  effects: BuildingEffect[];
  tags: string[];
  uniquePerPlanet?: boolean;
  uniquePerEmpire?: boolean;
  tagRequirements?: string[];
  techRequired?: string;
  civilizationId?: string;
  upgradesFrom?: string; // ID of the building this upgrades from
  /**
   * buildTimeSeconds is used as written, not scaled by tier (lib/construction/build-time.ts).
   * For set-piece megaprojects whose time is a design decision of its own.
   */
  buildTimeIsAbsolute?: boolean;
  /** Base repair time for a ruined copy; defaults to half the (tier-scaled) build time. */
  repairTimeSeconds?: number;
}

export interface PlanetTile {
  tileId: string;
  districtType: DistrictType;
  buildingId: string | null;
  constructionState: ConstructionState;
  constructionCompleteAt: number | null; // Unix timestamp in seconds
  /**
   * 0-63 position on the planet's circular surface board (8 rings × 8 wedges).
   * Optional: tiles from before the surface board existed have none and are
   * auto-placed deterministically for display (lib/planet-surface/generator).
   */
  sectorIndex?: number;
}

export interface BuildOrder {
  orderId: string;
  buildingId: string;
  tileId: string;
  planetId: string; // Added for UI filtering
  startedAtSeconds: number;
  completesAtSeconds: number; // Changed to match UI
  /** Surface board position this order will occupy on completion (0-63). */
  sectorIndex?: number;
  /**
   * Waiting for a build slot (see buildSlotsFor). Materials are paid and the
   * tile is reserved, but the clock has not started: completesAtSeconds is 0
   * until processConstructionQueue promotes it.
   */
  queued?: boolean;
}

export interface Modifier {
  id: string;
  source: string;
  type: string;
  value: number;
  target?: string;
  expiresAt?: number;
}

export interface Demographic {
  speciesId: string;
  name: string;
  percentage: number; // 0-100
  socialClass: 'Citizen' | 'Resident' | 'Servant' | 'Slave';
}

/**
 * Who held this world before its current owner, when it changed hands by force.
 * Set by capturePlanet; read by the population model so a conquered people stay
 * on the ground under the new flag instead of vanishing with it.
 */
export type ConqueredFrom = string | undefined;

export type BodySize = "small" | "medium" | "large";

export interface Planet {
  id: string;
  name: string;
  ownerId: string;
  systemId: string;
  planetType: PlanetType;
  infrastructureLevel: number; // 1 to 5
  stability: number; // 0 to 100
  happiness: number; // 0 to 100
  specialization: string | null;
  maxTiles: number;
  tiles: PlanetTile[];
  buildQueue: BuildOrder[];
  activeModifiers: Modifier[];
  tags: string[];
  
  // Phase 3: Population System
  population: number;
  popCapacity: number;
  popGrowth: number;
  unrest: number;
  isOccupied: boolean;
  governorId?: string;
  demographics: Demographic[];
  /**
   * Where a surveyed body sits and what it is (lib/exploration/body-generator.ts).
   * Absent on homeworlds and seeded worlds. orbitIndex counts out from the star;
   * a moon carries its parent's orbitIndex and parentPlanetId.
   */
  orbitIndex?: number;
  parentPlanetId?: string;
  size?: BodySize;
  /** 0..100: how kind the world is to life. Sets popCapacity for a colony. */
  habitability?: number;
  /** Former owner, when taken by force. Feeds the population composition. */
  conqueredFrom?: ConqueredFrom;
  /** Where the world stands on the development ladder (lib/development/ladder.ts). */
  development?: import('../development/ladder').WorldDevelopment;

  // Phase 16: Ground Combat Expansion
  garrison?: PlanetaryDefenseState;
  siege?: GroundSiegeState | null;

  /** A native people living on this world (lib/natives/natives.ts). */
  natives?: import('../natives/natives').NativeCivilization;

  /**
   * Phase 3: the orbital layer above this world — stations, yards, defenses and
   * orbital logistics. Absent until something is built there.
   */
  orbital?: OrbitalState;

  /**
   * Phase 4: the five engineering tracks beneath the buildings. `infrastructureLevel`
   * above is DERIVED from these; the network is authoritative. Absent on
   * pre-Phase-4 snapshots until the first tick backfills it from the scalar.
   */
  infrastructure?: InfrastructureNetwork;

  /**
   * Phase 5: the world's DECLARED specialization, its retooling window and its
   * switch lockout. `specialization` above is the display name kept in step with
   * this; the state here is authoritative. Absent on unspecialized worlds.
   */
  specializationState?: SpecializationState;

  /**
   * Phase 6: mirrored from the economy planet each tick so the storage pass can
   * tell whether the surface can still reach its orbital warehouses.
   */
  blockade?: {
    active: boolean;
    severity: number;
    orbitalStoresCut: boolean;
  };

  /**
   * Logistics Phase 2: mirrored from the economy planet each tick so the build
   * queue can price in distribution without reaching for the whole world state.
   * Absent until the first economy tick after this system shipped.
   */
  logistics?: {
    /** Blended distribution efficiency for the planet. */
    efficiency: number;
    /** Build-speed multiplier after the priority split. */
    constructionMultiplier: number;
  };

  /**
   * Freighters and builder ships docked here (civilian-ships.ts), capped;
   * refreshed by the worker every cycle. Absent when none are.
   */
  dockedCivilians?: { freighters: number; builders: number };

  /** An outpost's own small grid and its shifts (lib/outposts); kept, frozen, once it is a colony. */
  outpost?: import('../outposts/outpost-types').OutpostState;
}

export interface PlanetStats {
  metalsOutput: number;
  chemicalsOutput: number;
  foodOutput: number;
  energyOutput: number;
  manpowerOutput: number;
  researchOutput: number;
  stability: number;
  happiness: number;
  defenseStrength: number;
  espionageResistance: number;
  constructionSpeedModifier: number;
  shipProductionModifier: number;
  troopRecruitmentModifier: number;
  /** Ground-siege fortification from buildings (fortress). See lib/combat/siege/strongpoints.ts. */
  fortification: number;
}

export interface PlacedBuilding {
  id: string;
  buildingId: string;
  type: string; // Alias for buildingId to satisfy UI
  tileId: string;
  planetId: string; // Added for UI filtering
  status: 'operational' | 'ruined' | 'under_construction'; // Map ConstructionState to UI expectations
}

export type ConstructionOrder = BuildOrder;

// ─── Constants ───────────────────────────────────────────────────────────────

export const MAX_INFRASTRUCTURE_LEVEL = 5;

export interface ConstructionWorldState {
    /** All planets in the simulation. */
    planets: Map<string, Planet>;
    /** Active space construction orders. */
    spaceBuildQueue: SpaceBuildOrder[];
    /** Current game timestamp (Unix seconds). */
    nowSeconds: number;
}
