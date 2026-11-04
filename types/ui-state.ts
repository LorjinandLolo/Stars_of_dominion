// types/ui-state.ts
// Stars of Dominion — UI Shell State Types

// ─── Navigation ───────────────────────────────────────────────────────────────

export type NavTab =
    | 'galaxy'
    | 'economy'
    | 'government'
    | 'intelligence'
    | 'press'
    | 'shadow'
    | 'council'
    /** The faction saga: your bespoke mechanics, live state and lifetime ledger. */
    | 'saga'
    | 'dossier'
    | 'tech'
    | 'discourse'
    | 'history'
    | 'corporate'
    | 'war'
    | 'diplomacy'
    | 'leadership'
    | 'designer'
    | 'military'
    /** Every outpost you run (components/panels/OutpostsPanel.tsx). */
    | 'outposts'
    | 'guide';

import { Resource, CharterPower } from '@/lib/economy/corporate/company-types';
export { Resource, CharterPower };
import type {
    CorporateActionRecord,
    CorporateCrisis,
    CorporateDemand,
    CorporateHostPolicy,
    CorporateMission,
    CorporatePersonality,
    CorporateRight,
    CorporateStanding,
    MegaprojectProposal,
    OperatingTerritory,
} from '@/lib/economy/corporate/charter-types';
export type {
    CorporateActionRecord,
    CorporateCrisis,
    CorporateDemand,
    CorporateHostPolicy,
    CorporateMission,
    CorporatePersonality,
    CorporateRight,
    CorporateStanding,
    MegaprojectProposal,
    OperatingTerritory,
};
import { ProxyConflict, Treaty, TradePact, Tribute } from '@/lib/politics/cold-war-types';
import { SimulationState as PressSimulationState, PressFactionType, PressFactionState } from '@/lib/press-system/types';
import { ResearchSlot } from '@/lib/tech/types';
export { PressFactionType };
export type { PressFactionState };
import { CombatState } from '@/lib/combat/combat-types';
import { ShipDesign } from '@/lib/combat/ship-types';
import { LeadershipWorldState } from '@/lib/leadership/types';
import { EmpireDoctrines } from '@/lib/doctrine/types';
import { FactionReputation } from '@/lib/reputation/types';

import { RecruitmentJob } from '@/lib/combat/siege/siege-types';
export type { CombatState, ShipDesign, LeadershipWorldState, EmpireDoctrines, FactionReputation, RecruitmentJob };

// ─── Overlay ──────────────────────────────────────────────────────────────────

// The four fog-aware lenses (Charted / Relations / Settle / Stability) live in
// lib/galaxy/overlays.ts; this alias keeps the store's field name.
import type { OverlayId as OverlayType } from '@/lib/galaxy/overlays';
export type { OverlayType };

// ─── System Nodes ─────────────────────────────────────────────────────────────
export interface Anomaly {
    id: string;
    name: string;
    type: 'ancient_ruins' | 'stellar_phenomena' | 'pre_ftl' | 'void_rift';
    description: string;
    bonus: {
        research?: number;
        trade?: number;
        stability?: number;
    };
}

export interface SystemNode {
    id: string;
    /** Axial hex coordinates */
    q: number;
    r: number;
    name: string;
    ownerId?: string;        // Legacy field
    ownerFactionId?: string; // Phase 15: Authoritative Ownership
    isContested?: boolean;   // Phase 15: Authoritative Dispute
    tags: string[];
    security: number;        // 0–100
    tradeValue: number;      // 0–100
    instability: number;     // 0–100
    escalationLevel: number; // 0–10
    regionId?: string;

    // Exploration
    isSurveyed?: boolean;
    anomaly?: Anomaly;

    // Phase 13: Ground Combat System Variables
    unrest?: number; // 0-100% chance to trigger violent secession
    siege?: any;     // Stores temporary active `SiegeState`
}

// ─── Links ────────────────────────────────────────────────────────────────────

export type LinkClass = 'base' | 'trade' | 'landBridge' | 'gate' | 'shadowRoute';

export interface Link {
    id: string;
    fromSystemId: string;
    toSystemId: string;
    class: LinkClass;
}

// ─── Regions ──────────────────────────────────────────────────────────────────

export type RegionStatus = 'emerging' | 'stable' | 'dissolving';

export type IdeologyType =
    | 'imperial'
    | 'federalist'
    | 'mercantile'
    | 'anarchist'
    | 'technocrat'
    | 'theocratic';

export interface RegionMetrics {
    stabilityIndex: number;       // 0–100
    tradeVolume: number;          // 0–∞
    pirateShare: number;          // 0–1
    escalationAvg: number;        // 0–10
    dominantIdeology: IdeologyType;
    institutionalInfluence: number; // 0–100
    strengthScore: number;         // 0–100 — drives lock determination
}

export interface Region {
    id: string;
    name: string;
    systemIds: string[];
    metrics: RegionMetrics;
    status: RegionStatus;
    color: string; // hex color for soft border highlight
}

// ─── Regional Crisis Windows ──────────────────────────────────────────────────

export type CrisisKind = 'order' | 'ash' | 'coldWar' | 'imperial';
export type CrisisPhase = 'warning' | 'active' | 'nearLock';

export interface RegionCrisisWindow {
    id: string;
    regionId: string;
    kind: CrisisKind;
    phase: CrisisPhase;
    startedAt: string; // ISO timestamp
    endsAt?: string;   // ISO timestamp when applicable
    intensity: number; // 0–100
}

// ─── Council ──────────────────────────────────────────────────────────────────

export type CouncilStatus = 'absent' | 'founded' | 'split' | 'collapsed';

export interface Bloc {
    id: string;
    name: string;
    memberFactionIds: string[];
    influenceScore: number; // 0–100
}

export interface CouncilState {
    status: CouncilStatus;
    legitimacy: number;          // 0–100
    cohesion: number;            // 0–100
    polarization: number;        // 0–100
    enforcementCapacity: number; // 0–100
    corruptionExposure: number;  // 0–100
    blocs?: Bloc[];              // present when status === 'split'
    activeResolutionIds?: string[];
    emergencySession: boolean;
}

// ─── Phase 3: Empire Identity ──────────────────────────────────────────────

export interface EmpireIdentityState {
    leadership: LeadershipWorldState;
    doctrines: EmpireDoctrines;
    reputation: Record<string, FactionReputation>; // Keyed by factionId
}

// ─── Espionage ──────────────────────────────────────────────────────────────
// Single source of truth: lib/espionage types, re-exported for UI consumers.
import type { SpyAgent, IntelNetwork, AgentStatus, AgentCandidate } from '@/lib/espionage/agent-types';
import type { EspionageOperation, FactionIntelState, IntelReport, BoardOpportunity, CovertCase, CaseClue } from '@/lib/espionage/espionage-types';
import type { RebelCell, Crackdown, ForeignCellView, CellSponsorship } from '@/lib/rebellion/rebellion-types';
export type { SpyAgent, IntelNetwork, AgentStatus, AgentCandidate, EspionageOperation, FactionIntelState, IntelReport, BoardOpportunity, CovertCase, CaseClue, RebelCell, Crackdown };

export interface EspionageState {
    agents: SpyAgent[];
    networks: IntelNetwork[];
    operations: EspionageOperation[];
    candidates: AgentCandidate[];
    exposureRisk: number; // 0-100
    /** The player's own faction intel (Intel points, infiltration levels). Null until synced. */
    intel: FactionIntelState | null;
    /** Intelligence reports delivered to the player. Confidence is displayed; accuracy is never shown. */
    reports: IntelReport[];
    /** The player's Intelligence Operations Board: live, expiring opportunities and threats. */
    board: BoardOpportunity[];
    /**
     * The player's researched tradecraft (`esp_op_success_add`), added to every
     * operation's success chance. Feeds the Operations tab estimate, which uses
     * the worker's own formula (catalogOwnSideChance).
     */
    opSuccessBonus: number;
    /**
     * Open and recent cases on the player's case board (item 12). Arrives
     * scrubbed: no sponsor, no pending clues, no clue weights.
     */
    cases: CovertCase[];
    /** Rebel cells on our worlds that our security service has found (Item 13). */
    rebelCells: RebelCell[];
    /** Crackdowns on our worlds, for their cooldowns. */
    rebelCrackdowns: Crackdown[];
    /** Cells in rival territory our service can see, and could sponsor (13b). */
    foreignCells: ForeignCellView[];
    /** Item 14f: shelters we give or are asked for, and known shelters of our enemies. */
    sanctuaries?: import('@/lib/rebellion/rebellion-types').SanctuaryDeskEntry[];
    /** What we pay, and to whom (13b). */
    cellSponsorships: CellSponsorship[];
}

// ─── Diplomacy & Rivalries ──────────────────────────────────────────────────

export interface RivalryState {
    id: string;
    empireAId: string;
    empireBId: string;
    rivalryScore: number;    // 0-100
    escalationLevel: number; // 0-7
    activeSanctionIds: string[];
    detenteActive: boolean;
    /** Per-pair diplomatic memory (newest last). Optional on old snapshots. */
    recentEvents?: Array<{ atSeconds: number; kind: string; scoreDelta: number; note?: string }>;
}

/** Client view of a bilateral diplomatic offer (world.diplomacy.offers). */
export interface DiplomaticOfferView {
    id: string;
    kind: 'treaty' | 'trade_pact' | 'tribute_demand' | 'peace_offer' | 'mercenary_contract';
    fromFactionId: string;
    toFactionId: string;
    treatyType?: string;
    resource?: string;
    volumePerHour?: number;
    tributeResourceType?: string;
    tributeAmountPerTick?: number;
    /** Mercenary retainer terms (kind === 'mercenary_contract'). */
    contractTerms?: {
        resourceKey: string;
        retainerPerTick: number;
        termSeconds: number;
        againstFactionId?: string;
    };
    createdAtSeconds: number;
    expiresAtSeconds: number;
    status: 'pending' | 'accepted' | 'rejected' | 'expired' | 'withdrawn';
    respondedAtSeconds?: number;
}

/** Client view of a diplomatic gambit (world.diplomacy.gambits). */
export interface DiplomaticGambitView {
    id: string;
    kind: 'ultimatum' | 'espionage_accusation' | 'show_of_force';
    initiatorId: string;
    targetId: string;
    /** Only present on the initiator's own gambits (secret from the target). */
    prediction?: string;
    demandCredits?: number;
    leverageSpent?: number;
    createdAtSeconds: number;
    respondBySeconds: number;
    status: 'pending' | 'resolved' | 'expired';
    response?: string;
    predictionMatched?: boolean;
    autoResolved?: boolean;
    outcome?: string;
    resolvedAtSeconds?: number;
}

export interface DiplomacyState {
    rivalries: RivalryState[];
    proxyConflicts: ProxyConflict[];
    treaties: Treaty[];
    tradePacts: TradePact[];
    tributes: Tribute[];
    /** Offers involving the local player (both directions), pending first. */
    offers: DiplomaticOfferView[];
    /** Gambits involving the local player, pending first. */
    gambits: DiplomaticGambitView[];
    /** Leverage pairs involving the local player: `${holderId}|${overId}` → points. */
    leverage: Record<string, number>;
    /** The local player's active mandate, if any. */
    mandate?: {
        kind: 'war' | 'peace' | 'trade' | 'coercion';
        label: string;
        supportAtGrant: number;
        grantedAtSeconds: number;
        expiresAtSeconds: number;
    } | null;
    /** Sanction regimes involving the local player (either side). */
    sanctions?: Array<{ id: string; imposerId: string; targetId: string; sinceSeconds: number }>;
    /** Promises involving the local player (either side), active first. */
    promises?: Array<{
        id: string;
        promiserId: string;
        beneficiaryId: string;
        kind: 'deliver_credits' | 'non_aggression';
        amount?: number;
        madeAtSeconds: number;
        deadlineSeconds: number;
        status: 'active' | 'fulfilled' | 'broken';
    }>;
    /** Open (and recently closed) intervention windows — public to all. */
    interventions?: Array<{
        id: string;
        aggressorId: string;
        defenderId: string;
        openedAtSeconds: number;
        closesAtSeconds: number;
        responses: Record<string, string>;
        status: 'open' | 'closed';
    }>;
}

// ─── Politics & Blocs ───────────────────────────────────────────────────────

export interface InternalBloc {
    id: string;
    name: string;
    influence: number;      // 0-100
    satisfaction: number;   // 0-100
    trend: number;          // -1 to 1
    isCrisisContributor: boolean;
}

/** The sitting head of state, mirrored from world.leadership. */
export interface HeadOfStateSnapshot {
    id: string;
    name: string;
    title: string;
    age: number;
    health: number;         // 0-100
    popularity: number;     // 0-100
    politicalSkill: number; // 0-100
    traits: string[];
    yearsInOffice: number;
}

/** A sitting cabinet minister. */
export interface MinisterSnapshot {
    portfolio: string;
    portfolioLabel: string;
    id: string;
    name: string;
    competence: number;
    loyalty: number;
    corruption: number;
    ambitionDrive: number;
    traits: string[];
}

/** One minister's position in the current cabinet debate. */
export interface CabinetAdviceSnapshot {
    portfolio: string;
    portfolioLabel: string;
    ministerName: string;
    advice: string;
    suggestedPolicyId?: string;
    reliability: number;
    /** How the minister is talking: loyal, cooling, brutus, venal. */
    register?: string;
}

/** One named cause pulling the empire together or apart. */
export interface CohesionDriverSnapshot {
    id: string;
    label: string;
    delta: number;
}

/** A world's standing in the political order. */
export interface WorldCohesionSnapshot {
    planetId: string;
    planetName: string;
    systemId: string;
    cohesion: number;
    target: number;
    trend: number;
    stage: string;
    stageLabel: string;
    distanceFromCapital: number;
    drivers: CohesionDriverSnapshot[];
}

/** A world openly refusing the centre, awaiting the government's answer. */
export interface DefianceSnapshot {
    id: string;
    planetId: string;
    planetName: string;
    kind: string;
    kindLabel: string;
    title: string;
    demand: string;
    causes: string[];
    expiresAtSeconds: number;
    status: 'open' | 'resolved' | 'ignored';
    resolution?: string;
    outcome?: string;
}

/** A region negotiating its way out of the empire. */
export interface SecessionSnapshot {
    id: string;
    name: string;
    planetNames: string[];
    leaderName?: string;
    independenceSupport: number;
    governorLoyalty: number;
    militaryLoyalty: number;
    demands: string[];
    granted: string[];
    causes: string[];
    /** Foreign empires caught financing this movement. */
    exposedSponsors: string[];
    deadlineSeconds: number;
    status: string;
    outcome?: string;
}

/** A state born from an empire's collapse — ours or someone else's. */
export interface BreakawaySnapshot {
    factionId: string;
    name: string;
    parentFactionId: string;
    /** True when this broke away from US. */
    isOurRebel: boolean;
    worlds: number;
    legitimacy: number;
    recognisedByUs: boolean;
    guaranteedByUs: boolean;
    recognisedByCount: number;
}

/** The empire's evolving political identity (7 axes, -100..100). */
export interface IdeologySnapshot {
    /** Human-readable summary, e.g. "Militarist Expansionist Autocracy". */
    label: string;
    axes: Record<string, number>;
}

/** A party in the legislature, derived from an interest-group bloc. */
export interface PartySnapshot {
    id: string;
    name: string;
    seats: number;   // 0-100
    stance: number;  // -1..1 toward the government
}

/** Legislation before the chamber. */
export interface BillSnapshot {
    id: string;
    policyId: string;
    policyName: string;
    projectedSupport: number; // 0-100 seats
    resolvesAtSeconds: number;
    lobbied: string[];
    status: 'pending' | 'passed' | 'failed';
}

/** One ambition of the sitting head of state (Legacy System). */
export interface AmbitionSnapshot {
    id: string;
    name: string;
    description: string;
    progress: number; // 0-1
    completed: boolean;
    prestige: number;
}

/** What past administrations left behind. */
export interface LegacySnapshot {
    prestige: number;
    completed: string[];
    bonuses: Record<string, number>;
    chronicle: Array<{ timestamp: number; leaderName: string; ambition: string }>;
}

/** The player government's political state, mirrored from world.government. */
export interface GovernmentSnapshot {
    headOfState?: HeadOfStateSnapshot;
    cabinet: MinisterSnapshot[];
    cabinetAdvice: CabinetAdviceSnapshot[];
    parties: PartySnapshot[];
    bills: BillSnapshot[];
    ideology?: IdeologySnapshot;
    /** 0-100. How close the officer corps is to moving against the government. */
    coupPressure: number;
    /** 0-100. Whether the civilization still accepts being one political order. */
    cohesion: number;
    cohesionTrend: number;
    cohesionDrivers: CohesionDriverSnapshot[];
    /** The worlds closest to leaving, worst first. */
    weakestWorlds: WorldCohesionSnapshot[];
    /** Open defiance crises awaiting an answer, soonest deadline first. */
    defiance: DefianceSnapshot[];
    /** Recently decided crises, for the record. */
    recentDefiance: DefianceSnapshot[];
    /** Regions demanding independence, soonest deadline first. */
    secession: SecessionSnapshot[];
    /** Regional crises already decided. */
    recentSecession: SecessionSnapshot[];
    /** Breakaway states in the galaxy, ours and other empires'. */
    breakaways: BreakawaySnapshot[];
    /** systemId → cohesion, for the Institutional map overlay. */
    systemCohesion: Record<string, number>;
    ambitions: AmbitionSnapshot[];
    legacy: LegacySnapshot;
    governmentId?: string;
    institutionName: string;
    tags: string[];
    approval: number;            // 0-100
    legitimacy: number;          // 0-100
    politicalCapital: number;
    politicalCapitalCap: number;
    corruption: number;          // 0-100
    senatePower: number;
    executivePower: number;
    activePolicies: string[];
    history: Array<{ timestamp: number; event: string }>;
}

/** A policy the player can enact, from the server-side data/policies catalog. */
export interface PolicyOption {
    id: string;
    name: string;
    description: string;
    category: string;
    cost: number;
    repealCost: number;
    effects: Record<string, number>;
    supportTags: string[];
    opposeTags: string[];
}

export interface PoliticsState {
    blocs: InternalBloc[];
    activePolicies: string[];
    crisisConditionMet: boolean;
    activeIndicators: string[];
    allFactions: any[]; // Phase 3: Live faction data for diplomacy
    /** Live government state (approval, legitimacy, political capital). */
    government?: GovernmentSnapshot;
    /**
     * Standing political debates on the player's table, with per-resolution
     * support forecasts precomputed in useGameSync through the same pure engine
     * the worker charges with — the panel renders and never recalculates.
     */
    openQuestions?: Array<{
        id: string;
        kind: string;
        title: string;
        ticksLeft: number;
        /** Absolute sim-clock deadline; panels format it with lib/time/galactic-time. */
        deadlineAtSeconds: number;
        facts: Record<string, string>;
        spec: {
            prompt: string;
            resolutions: Array<{
                id: string; label: string; description: string;
                politicalCapitalCost: number; legitimacyDelta: number; coupPressureDelta?: number;
            }>;
        } | null;
        forecasts: Array<{ resolutionId: string; total: number; band: string }>;
    }>;
    /** Policy catalog, fetched once from the server (fs-backed registry). */
    policyCatalog?: PolicyOption[];
    /** Snapshot of the shared integration bus scalars the UI needs. */
    shared?: {
        warFatigue: number;   // 0-100
        stability: number;    // 0-1
        tradeEfficiency: number; // 0-1
        /** Player government's public trust 0-100 (press system). */
        publicTrust?: number;
    };
}

// ─── Tech & Research ────────────────────────────────────────────────────────

export interface TechState {
    unlockedTechIds: string[];
    lockedTechIds?: string[];
    activeSlots?: ResearchSlot[];
    maxSlots?: number;
    globalModifiers?: Record<string, number>;
    /** lib/tech/queue.ts: what the labs take up next, in order. */
    researchQueue?: string[];
    /** lib/tech/boosts.ts: techs whose breakthrough has fired. */
    boostedTechIds?: string[];
    /** lib/tech/reform.ts: reforms made this season, and research banked by them, per fork group. */
    doctrineReforms?: Record<string, number>;
    reformCredit?: Record<string, number>;
    /** Reveals that waived prerequisites (lib/tech/emergent-service.ts). */
    emergentWaivedPrereqs?: Record<string, string[]>;
    hardLocks: { domain: string; tier: number }[];
    activeEffects: any[];
    burnedCosts: any[];
    counters: {
        enemyResentment: number;
        internalInstability: number;
    };
}

// ─── Discourse ──────────────────────────────────────────────────────────────

export interface DiscourseMessage {
    id: string;
    speaker: 'player' | 'faction';
    content: string;
    timestamp: number;
}

export interface DiscourseState {
    activeFactionId: string | null;
    messages: Record<string, DiscourseMessage[]>;
    isGenerating: boolean;
}

// ─── Corporate ──────────────────────────────────────────────────────────────

/** One row of a company's cap table, as synced to the client. */
export interface OwnershipRowSnapshot {
    holderId: string;
    kind: 'government' | 'foreign' | 'class';
    shares: number;
    percent: number;
}

export interface CompanySnapshot {
    id: string;
    fullName: string;
    foundingFactionId: string;
    sharePrice: number;
    sharePricePrev: number;
    sharesOutstanding: number;
    treasury: number;
    dividendsPaidTotal: number;
    privateFleetSize: number;
    autonomyLevel: number;
    corruptionIndex: number;
    activeTradeRouteIds: string[];
    monopolySystemsCount: number;
    corporateColoniesCount: number;
    powers: CharterPower[];

    // ── Charter Corporation layer ──
    mission: CorporateMission;
    territory: OperatingTerritory;
    rights: CorporateRight[];
    personality: CorporatePersonality;
    standing: CorporateStanding;
    influence: number;
    loyalty: number;
    profitShareToState: number;
    stateRemittanceTotal: number;
    /** Private-military rung, 0–5, already clamped by granted rights. */
    militaryTier: number;
    militaryLabel: string;
    assetCount: number;
    /** Combined credits-per-tick from company holdings and megaprojects. */
    assetIncomePerTick: number;
    presenceSystemIds: string[];
    operatingFactionIds: string[];
    debt: number;
    netAssetValue: number;
    marketCap: number;
    ownership: OwnershipRowSnapshot[];
    /** Largest holder and whether they hold an outright majority. */
    boardHolderId: string;
    boardPercent: number;
    boardMajority: boolean;
    /** Shares currently purchasable on the open market. */
    availableFloat: number;
    /** The viewing player's stake, in shares and percent. */
    playerShares: number;
    playerPercent: number;
    nationalized: boolean;
    charterRevocationPending: boolean;
    hasGoneRogue: boolean;
    /**
     * Real seconds (as of the last sync) until a rogue company breaks away from
     * its founder. Null when no clock is running.
     */
    rogueBreakInRealSeconds: number | null;
    /** What revoking the charter would do to this rogue company now: end the break, or hasten it. Null when not rogue. */
    revokeAgainstRogue: 'stops' | 'hastens' | null;
    /** Length of each grant, in Galactic Days. */
    termDays: number;
    /** Real seconds until the charter expires; null for state property. */
    charterExpiresInRealSeconds: number | null;
    /** Share of the founder's chamber held on the company's behalf. */
    senateSeats: number;
    /** The board answers to its shareholders: several charter powers are gone. */
    boardIndependent: boolean;
    /** A standing state supply contract is running. */
    contractActive: boolean;
    /** Whether the company is currently rendering the state its mission's service. */
    servesTheState: boolean;
    /** What it last did for the state, in a sentence. */
    lastServiceSummary: string | null;
    /** Works currently raided or occupied. */
    disruptedAssetCount: number;
    /** Credits the founding state owes the company, and what it would still lend. */
    stateLoan: number;
    creditLine: number;
    /**
     * For a viewer who commands this board from abroad: real seconds until the
     * charter can be moved to their flag (0 = now). Null when they cannot.
     */
    reflagInRealSeconds: number | null;
    /** Political capital that move would cost. */
    reflagCost: number;
    /** Newest-first log of what the company decided on its own. */
    recentActions: CorporateActionRecord[];
}

/** A live commercial rivalry, as synced to the client. */
export interface CorporateRivalrySnapshot {
    id: string;
    companyAId: string;
    companyBId: string;
    intensity: number;
    priceWar: boolean;
}

export interface MarketTicker {
    resource: Resource;
    currentPrice: number;
    basePrice: number;
    supply: number;
    demand: number;
}

export interface CorporateState {
    companies: CompanySnapshot[];
    markets: MarketTicker[];
    playerPortfolioValue: number;
    totalDividendsReceived: number;

    // ── Charter Corporation layer — the player's boardroom inbox ──
    /** Lobbying awaiting an answer from this government. */
    demands: CorporateDemand[];
    /** Corporate crises on this government's desk. */
    crises: CorporateCrisis[];
    /** Megaproject proposals put to this government (and those under way). */
    megaprojects: MegaprojectProposal[];
    /** Foreign companies operating inside this empire's borders. */
    foreignCompanyIds: string[];
    /** This empire's standing policy toward each foreign company. */
    hostPolicies: CorporateHostPolicy[];
    /** Live commercial rivalries anywhere in the galaxy. */
    rivalries: CorporateRivalrySnapshot[];
    /** Charters of this government's that are up for renewal. */
    renewals: CharterRenewalSnapshot[];
    /** Systems with corporate works in them, for the Commerce map overlay. */
    sites: CorporateSite[];
    /** Credits remitted to this government by its charters, all time. */
    stateRemittanceTotal: number;
}

/** A charter on the government's desk for renewal, priced for the buttons. */
export interface CharterRenewalSnapshot {
    id: string;
    companyId: string;
    /** The board's request, in its own words. */
    askText: string;
    askKind: 'none' | 'profit_share' | 'right' | 'territory';
    deadlineRealSeconds: number;
    asWrittenCost: number;
    stateTermsCost: number;
    /** The board cannot be dictated to (greater_autonomy concession). */
    boardIndependent: boolean;
}

/** Corporate works in one system, as the viewing player may know them. */
export interface CorporateSite {
    systemId: string;
    /** Works of companies this player chartered. */
    mine: number;
    /** Works of everyone else's companies. */
    foreign: number;
    /** Of all of those, how many are raided or occupied. */
    disrupted: number;
    /** Hover line: which companies, how many works. */
    label: string;
}

// ─── Press & Viral News ──────────────────────────────────────────────────────
export type PressState = PressSimulationState;

// ─── Player State ─────────────────────────────────────────────────────────────

export type PlayerRole = 'sovereign' | 'shadow' | 'hybrid';

export interface PlayerState {
    factionId: string;
    civilizationId?: string;
    ideologyId?: string;
    role: PlayerRole;
    credits: number;                // Phase 15: Authoritative Credits
    resource_production?: Record<string, number>;
    pirateInvolvementScore: number; // 0–100; ≥30 unlocks SHADOW tab
    infamy: number;                 // 0–100
    heat: number;                   // 0–100
    networkControl: number;         // 0–100
    blackMarketLiquidity: number;   // 0–100
    crewLoyalty: number;            // 0–100
}

// ─── Piracy ───────────────────────────────────────────────────────────────────

/**
 * The pirate slice of the UI, built server-side per faction and delivered in the
 * faction shard. It is deliberately NOT derived client-side from world state:
 * the whole system runs on asymmetric information, and the client is never sent
 * the parts it is not entitled to. See lib/piracy/pirate-view.ts.
 */
export interface PiracyState {
    /** What this faction knows about the underworld. Null before first sync. */
    view: import('@/lib/piracy/pirate-view').PirateView | null;
    /** Set only when this faction IS a band rather than dealing with one. */
    dashboard: import('@/lib/piracy/pirate-view').PirateDashboard | null;
}

// ─── Crisis Events ────────────────────────────────────────────────────────────

export type CrisisEventType =
    | 'diplomatic_incident'
    | 'blockade'
    | 'trade_war'
    | 'rebellion'
    | 'sabotage'
    | 'plague'
    | 'pirate_surge';

export interface CrisisEvent {
    id: string;
    regionId?: string;
    targetFactionId: string;
    type: CrisisEventType;
    startedAt: string;         // ISO timestamp
    responseDeadline: string;  // ISO timestamp
    severity: 'minor' | 'major' | 'existential';
    resolved: boolean;
}

// ─── Season ───────────────────────────────────────────────────────────────────

export type SeasonPhase = 'active' | 'finalCrisis' | 'locked';

export type RegionLockStatus = 'unlocked' | 'approaching' | 'locked';

export interface SeasonState {
    phase: SeasonPhase;
    season: number;          // Aligned with GameWorldState.activeSeason.season
    regionalLocks: Record<string, RegionLockStatus>;
    /** Approximate - only shown when very close to lock; never shown as exact % early */
    nearLockRegionIds: string[];
}

// ─── Chronicle ────────────────────────────────────────────────────────────────

export type ChronicleEventType =
    | 'region_formed'
    | 'region_dissolved'
    | 'crisis_started'
    | 'crisis_resolved'
    | 'council_founded'
    | 'council_split'
    | 'council_collapsed'
    | 'faction_ascended'
    | 'faction_fallen'
    | 'pirate_surge'
    | 'season_locked';

export interface ChronicleEntry {
    id: string;
    eventId: string;
    type: ChronicleEventType;
    timestamp: string;       // ISO
    regionId?: string;
    factionsInvolved: string[];
    headline: string;
    detail?: string;
}

// ─── Civilizational Outcomes ──────────────────────────────────────────────────

export interface CivilizationalOutcome {
    factionId: string;
    title: string;   // e.g. "Dominant Hegemony", "Pyrrhic Survivor"
    summary: string;
    metricsSnapshot: Record<string, number>;
    conflictsWithOutcomeIds: string[]; // other factionIds it directly conflicts with
}

// ─── UI Panel State (transient) ───────────────────────────────────────────────

export interface UIState {
    activeTab: NavTab;
    activeOverlay: OverlayType | null;
    selectedSystemId: string | null;
    crisisWindowMinimized: Record<string, boolean>;
    showSeasonEnd: boolean;
    espionageState: EspionageState;
    pressState: PressState;
    diplomacyState: DiplomacyState;
    shipDesigns: ShipDesign[];
}
