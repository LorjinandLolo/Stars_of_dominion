// lib/development/ladder.ts
//
// The development ladder: thirteen rungs a world climbs from a handful of
// prefabs to a planet that is one city. A world's rung is the single answer to
// "how built-up is this place", and everything urban follows from it:
//
//   what it gives   more people housed, more out of every building, more
//                   administration, a populace that arms itself;
//   what it costs   farmland (the high rungs cannot feed themselves), upkeep,
//                   a restless crowd;
//   how it looks    how much of the surface is drawn as city, and how dense;
//   how it fights   a garrison's staying power, the militia it can call up,
//                   and street fighting that favours whoever holds the blocks.
//
// A world does not drift up the ladder. It is RAISED, one rung at a time: build
// enough of its districts, fill it with people, lay the infrastructure, then
// pay for the works and wait for them (DEV_RAISE_WORLD). Small bodies stop
// early; only a large world can become a city-planet.
//
// State lives on the planet as `planet.development`. A world that predates the
// ladder is placed on the rung its districts already justify, with its housing
// left exactly as it was (ensureDevelopment), so nothing jumps on deploy.
//
// Pure: no world, no clock but the one passed in.

export interface Rung {
    tier: number;
    id: string;
    name: string;
    /** One line: what this place is. */
    blurb: string;

    // ── To be raised TO this rung ──────────────────────────────────────────
    /** Share of the world's districts that must carry a working building. */
    districts: number;
    /** Infrastructure level (1-5) it needs. */
    infrastructure: number;
    credits: number;
    metals: number;
    /** How long the works take, in seconds. */
    seconds: number;

    // ── What standing on this rung does ────────────────────────────────────
    /** Housing, as a multiple of the bare world's. */
    popMult: number;
    /** Everything its buildings make, except food. */
    outputMult: number;
    /** Food its buildings make: the city eats the farmland. */
    foodMult: number;
    /** Stability the crowd costs. */
    stability: number;
    /** Credits a strategic cycle to keep the place running. */
    upkeep: number;
    /** Systems of administrative capacity it lends the empire. */
    admin: number;
    /** Added to the garrison's will to fight (lib/combat/siege/will.ts). */
    will: number;
    /** Multiplies the militia levy; from `levyFree` up the city raises one with no barracks at all. */
    levyMult: number;
    levyFree: boolean;
    /** Strength of whoever HOLDS a built-up district when it is fought over. */
    cityFight: number;
    /** Share of the land drawn as city on the surface (0 = only what the terrain already is). */
    footprint: number;
    /** Districts out from the centre drawn as downtown towers. */
    downtown: number;
}

const HOUR = 3600;

export const LADDER: Rung[] = [
    { tier: 1, id: 'outpost', name: 'Outpost', blurb: 'A landing pad, prefabs and a flag.',
        districts: 0, infrastructure: 1, credits: 0, metals: 0, seconds: 0,
        popMult: 1, outputMult: 1, foodMult: 1, stability: 0, upkeep: 0, admin: 0, will: 0, levyMult: 1, levyFree: false, cityFight: 1, footprint: 0, downtown: 0 },
    { tier: 2, id: 'settlement', name: 'Settlement', blurb: 'Families, a market, the first street.',
        districts: 0.03, infrastructure: 1, credits: 800, metals: 200, seconds: 5 * 60,
        popMult: 1.15, outputMult: 1.03, foodMult: 1, stability: 0, upkeep: 0, admin: 0, will: 0, levyMult: 1, levyFree: false, cityFight: 1, footprint: 0, downtown: 0 },
    { tier: 3, id: 'colony', name: 'Colony', blurb: 'A town with a charter and a governor.',
        districts: 0.06, infrastructure: 1, credits: 2000, metals: 500, seconds: 10 * 60,
        popMult: 1.3, outputMult: 1.06, foodMult: 1, stability: 0, upkeep: 10, admin: 0, will: 0, levyMult: 1, levyFree: false, cityFight: 1, footprint: 0, downtown: 0 },
    { tier: 4, id: 'township', name: 'Township', blurb: 'Several towns and the roads between them.',
        districts: 0.1, infrastructure: 1, credits: 4500, metals: 1000, seconds: 20 * 60,
        popMult: 1.5, outputMult: 1.1, foodMult: 1, stability: 0, upkeep: 20, admin: 0, will: 0, levyMult: 1.1, levyFree: false, cityFight: 1, footprint: 0.04, downtown: 0 },
    { tier: 5, id: 'province', name: 'Province', blurb: 'A settled region around a real city.',
        districts: 0.15, infrastructure: 2, credits: 9000, metals: 2000, seconds: 40 * 60,
        popMult: 1.8, outputMult: 1.14, foodMult: 1, stability: -1, upkeep: 40, admin: 0, will: 2, levyMult: 1.2, levyFree: false, cityFight: 1.03, footprint: 0.08, downtown: 0 },
    { tier: 6, id: 'settled_world', name: 'Settled World', blurb: 'Every continent lived on; one city that matters.',
        districts: 0.22, infrastructure: 2, credits: 16000, metals: 3500, seconds: 75 * 60,
        popMult: 2.2, outputMult: 1.18, foodMult: 1, stability: -2, upkeep: 70, admin: 0, will: 5, levyMult: 1.35, levyFree: false, cityFight: 1.05, footprint: 0.14, downtown: 0 },
    { tier: 7, id: 'developed_world', name: 'Developed World', blurb: 'Industry, universities, a skyline.',
        districts: 0.3, infrastructure: 3, credits: 28000, metals: 6000, seconds: 2 * HOUR,
        popMult: 2.7, outputMult: 1.23, foodMult: 0.9, stability: -3, upkeep: 110, admin: 0, will: 8, levyMult: 1.5, levyFree: false, cityFight: 1.08, footprint: 0.22, downtown: 0 },
    { tier: 8, id: 'urban_world', name: 'Urban World', blurb: 'More people in cities than outside them.',
        districts: 0.4, infrastructure: 3, credits: 45000, metals: 10000, seconds: 3.5 * HOUR,
        popMult: 3.3, outputMult: 1.28, foodMult: 0.8, stability: -4, upkeep: 160, admin: 1, will: 12, levyMult: 1.7, levyFree: true, cityFight: 1.1, footprint: 0.32, downtown: 1 },
    { tier: 9, id: 'metropolis_world', name: 'Metropolis World', blurb: 'Cities that have grown into each other.',
        districts: 0.5, infrastructure: 4, credits: 70000, metals: 16000, seconds: 6 * HOUR,
        popMult: 4, outputMult: 1.34, foodMult: 0.65, stability: -5, upkeep: 230, admin: 1, will: 16, levyMult: 1.9, levyFree: true, cityFight: 1.13, footprint: 0.44, downtown: 1 },
    { tier: 10, id: 'megacity_world', name: 'Megacity World', blurb: 'A handful of cities the size of countries.',
        districts: 0.62, infrastructure: 4, credits: 110000, metals: 25000, seconds: 9 * HOUR,
        popMult: 5, outputMult: 1.4, foodMult: 0.5, stability: -6, upkeep: 320, admin: 1, will: 20, levyMult: 2.1, levyFree: true, cityFight: 1.16, footprint: 0.58, downtown: 2 },
    { tier: 11, id: 'hive_world', name: 'Hive World', blurb: 'Stacked cities; the ground is a rumour.',
        districts: 0.75, infrastructure: 5, credits: 170000, metals: 40000, seconds: 13 * HOUR,
        popMult: 6.5, outputMult: 1.47, foodMult: 0.35, stability: -7, upkeep: 450, admin: 2, will: 25, levyMult: 2.4, levyFree: true, cityFight: 1.2, footprint: 0.72, downtown: 3 },
    { tier: 12, id: 'arcology_world', name: 'Arcology World', blurb: 'Sealed towers a continent wide.',
        districts: 0.88, infrastructure: 5, credits: 260000, metals: 60000, seconds: 18 * HOUR,
        popMult: 8.5, outputMult: 1.54, foodMult: 0.2, stability: -8, upkeep: 650, admin: 2, will: 31, levyMult: 2.7, levyFree: true, cityFight: 1.24, footprint: 0.88, downtown: 4 },
    { tier: 13, id: 'city_planet', name: 'City-Planet', blurb: 'One city, pole to pole. It feeds on an empire.',
        districts: 1, infrastructure: 5, credits: 400000, metals: 90000, seconds: 24 * HOUR,
        popMult: 12, outputMult: 1.62, foodMult: 0.05, stability: -9, upkeep: 1000, admin: 3, will: 40, levyMult: 3, levyFree: true, cityFight: 1.3, footprint: 1, downtown: 99 },
];

export const TOP_TIER = LADDER.length;
/** A world must be this full of people before it can be raised. */
export const RAISE_POP_FILL = 0.6;
/** Stability every world of an empire loses a cycle its development upkeep goes unpaid. */
export const UNPAID_DEV_STABILITY = 2;

/** How far a body of each size can climb. A world with no size on record is a homeworld: no limit. */
export const SIZE_CEILING: Record<string, number> = { small: 9, medium: 11, large: TOP_TIER };

/** Where a capital that predates the ladder is placed at the least. */
export const CAPITAL_FLOOR = 5;
export const SECTOR_CAPITAL_FLOOR = 4;

/**
 * What the owner's research does for a world on the ladder (lib/tech/perks.ts).
 * Written onto the world by the worker (development-service.ts) so everything
 * here stays pure and the client reads the same numbers.
 */
export interface DevPerks {
    /** The highest rung the owner knows how to build. */
    cap: number;
    /** The tech that lifts the cap, by name; absent at the top. */
    capTech?: string;
    /** Share of housing that must be filled before a raise. */
    popFill: number;
    costMult: number;
    timeMult: number;
    upkeepMult: number;
    /** Share of a rung's stability cost that is felt. */
    unrestMult: number;
    /** Multiplies the part of a rung's output above 1. */
    outputBonusMult: number;
    /** Share of a rung's food loss that is felt. */
    foodLossMult: number;
}

/** An empire that has researched none of it: villages and towns, no further. */
export const BASE_DEV_PERKS: DevPerks = {
    cap: 4, capTech: 'Urban Development I', popFill: RAISE_POP_FILL,
    costMult: 1, timeMult: 1, upkeepMult: 1, unrestMult: 1, outputBonusMult: 1, foodLossMult: 1,
};

export interface WorldDevelopment {
    /** The owner's research, as it bears on this world. Absent until the worker has looked. */
    perks?: DevPerks;
    tier: number;
    /** The bare world's housing, before any rung's multiple. */
    basePopCapacity: number;
    raising?: { to: number; startedAt: number; completesAt: number };
}

type PlanetLike = {
    ownerId?: string | null;
    tiles?: Array<{ buildingId?: string | null; constructionState?: string }>;
    maxTiles?: number;
    population?: number;
    popCapacity?: number;
    infrastructureLevel?: number;
    size?: string;
    siege?: unknown;
    outpost?: { graduated?: boolean; base?: boolean } | null;
    development?: WorldDevelopment;
    isCapital?: boolean;
    isHomeworld?: boolean;
    capitalRank?: string | null;
};

const NEUTRAL: Rung = { ...LADDER[0], tier: 0, id: 'wilderness', name: 'Wilderness', blurb: 'Nobody lives here.' };

export const rung = (tier: number): Rung => (tier <= 0 ? NEUTRAL : LADDER[Math.min(TOP_TIER, Math.floor(tier)) - 1]);

/** Districts carrying a working building. */
export const builtDistricts = (p: PlanetLike): number =>
    (p.tiles ?? []).filter(t => t?.buildingId && t.constructionState === 'active').length;

/** Districts the world has to build on. */
// Every world's surface is 64 districts (lib/planet-surface); maxTiles is only how many it was seeded with.
export const districtCount = (_p?: PlanetLike): number => 64;

/** Districts a world of this size must have built to stand on `tier`. */
export const districtsNeeded = (p: PlanetLike, tier: number): number => Math.ceil(rung(tier).districts * districtCount(p));

export const tierCeiling = (p: PlanetLike): number => SIZE_CEILING[p.size ?? ''] ?? TOP_TIER;

/** The rung a world's districts already justify: where a world that predates the ladder is placed. */
export function inferTier(p: PlanetLike): number {
    if (!p.ownerId) return 0;
    if (p.outpost && !p.outpost.graduated && !p.outpost.base) return 1;
    const built = builtDistricts(p);
    // A seat of government was never a village, however little is built on it yet.
    let tier = p.isCapital || p.isHomeworld || p.capitalRank === 'seat' ? CAPITAL_FLOOR : p.capitalRank === 'sector' ? SECTOR_CAPITAL_FLOOR : 1;
    for (const r of LADDER) if (r.tier > tier && r.tier <= tierCeiling(p) && built >= districtsNeeded(p, r.tier) && built >= r.tier - 1) tier = r.tier;
    return tier;
}

/** The world's rung. Reads the stored one; falls back to what its districts justify. */
export const tierOf = (p: PlanetLike | null | undefined): number => (!p || !p.ownerId ? 0 : p.development?.tier ?? inferTier(p));

export const perksOf = (p: PlanetLike | null | undefined): DevPerks => ({ ...BASE_DEV_PERKS, ...(p?.development?.perks ?? {}) });

/** What standing on its rung does for (and to) this world, with its owner's research counted. */
export function devEffects(p: PlanetLike | null | undefined): Rung {
    const r = rung(tierOf(p));
    const k = p?.development?.perks;
    if (r.tier <= 0 || !k) return r;
    return {
        ...r,
        outputMult: 1 + (r.outputMult - 1) * k.outputBonusMult,
        foodMult: 1 - (1 - r.foodMult) * k.foodLossMult,
        stability: r.stability * k.unrestMult,
        upkeep: Math.round(r.upkeep * k.upkeepMult),
    };
}

/** What raising this world one rung costs its owner, research counted. */
export function raiseCost(p: PlanetLike): { credits: number; metals: number; seconds: number } {
    const next = rung(tierOf(p) + 1), k = perksOf(p);
    return {
        credits: Math.round(next.credits * k.costMult),
        metals: Math.round(next.metals * k.costMult),
        seconds: Math.round(next.seconds * k.timeMult),
    };
}

/**
 * Puts a world on the ladder if it is not on it yet, leaving its housing as it
 * was (the bare-world figure is worked back from it). Returns the state.
 */
export function ensureDevelopment(p: PlanetLike, floor = 0): WorldDevelopment | null {
    if (!p.ownerId) return null;
    if (p.development && p.development.tier >= 1) return p.development;
    const tier = Math.min(tierCeiling(p), Math.max(1, floor, inferTier(p)));
    p.development = { tier, basePopCapacity: (p.popCapacity ?? 0) / rung(tier).popMult };
    return p.development;
}

export interface RaiseCheck {
    label: string;
    have: string;
    need: string;
    ok: boolean;
}

/** What raising this world one rung needs, each line met or not. Empty at the top. */
export function raiseChecks(p: PlanetLike): RaiseCheck[] {
    const tier = tierOf(p);
    if (tier <= 0 || tier >= tierCeiling(p)) return [];
    const next = rung(tier + 1);
    const built = builtDistricts(p), need = Math.max(districtsNeeded(p, next.tier), next.tier - 1);
    const cap = Math.max(0, p.popCapacity ?? 0), pop = Math.max(0, p.population ?? 0);
    const fill = cap > 0 ? pop / cap : 1;
    const infra = p.infrastructureLevel ?? 1;
    const k = perksOf(p);
    return [
        ...(next.tier > k.cap ? [{ label: 'Research', have: 'not yet', need: k.capTech ?? 'more research', ok: false }] : []),
        { label: 'Districts built', have: String(built), need: String(need), ok: built >= need },
        { label: 'Housing filled', have: `${Math.round(fill * 100)}%`, need: `${Math.round(k.popFill * 100)}%`, ok: fill >= k.popFill },
        { label: 'Infrastructure', have: `level ${infra}`, need: `level ${next.infrastructure}`, ok: infra >= next.infrastructure },
    ];
}

/** Why the world cannot be raised a rung right now, or null when it can (funds are the caller's to check). */
export function raiseBlocked(p: PlanetLike): string | null {
    const tier = tierOf(p);
    if (tier <= 0) return 'Nobody lives here.';
    if (tier >= TOP_TIER) return 'This world is one city already: there is nothing above it.';
    if (tier >= tierCeiling(p)) return `A ${p.size ?? 'small'} world cannot grow past ${rung(tier).name}.`;
    if (p.development?.raising) return 'The works are already under way.';
    if (p.siege) return 'Not while the world is being fought over.';
    if (p.outpost && !p.outpost.graduated && !p.outpost.base) return 'An outpost becomes a colony by growing, not by decree.';
    const k = perksOf(p);
    if (tier + 1 > k.cap) return `Your engineers cannot build past a ${rung(tier).name} yet: research ${k.capTech ?? 'further'}.`;
    const unmet = raiseChecks(p).filter(c => !c.ok);
    if (unmet.length) return `Not yet: ${unmet.map(c => `${c.label.toLowerCase()} ${c.have} of ${c.need}`).join('; ')}.`;
    return null;
}

/** Starts the works (the caller has checked raiseBlocked and taken the money). */
export function startRaise(p: PlanetLike, nowSeconds: number): WorldDevelopment {
    const dev = ensureDevelopment(p)!;
    const to = dev.tier + 1;
    dev.raising = { to, startedAt: nowSeconds, completesAt: nowSeconds + raiseCost(p).seconds };
    return dev;
}

/** Finishes works that are due. Returns the new rung when the world went up one. */
export function completeRaise(p: PlanetLike, nowSeconds: number): Rung | null {
    const dev = p.development;
    if (!dev?.raising || nowSeconds < dev.raising.completesAt) return null;
    dev.tier = dev.raising.to;
    delete dev.raising;
    const r = rung(dev.tier);
    p.popCapacity = Math.round(dev.basePopCapacity * r.popMult);
    return r;
}

/** 0..1 through the works, or null when none are under way. */
export function raiseProgress(p: PlanetLike, nowSeconds: number): number | null {
    const r = p.development?.raising;
    if (!r) return null;
    return Math.max(0, Math.min(1, (nowSeconds - r.startedAt) / Math.max(1, r.completesAt - r.startedAt)));
}

/** "2h 30m", "12m", "45s". */
export function durationText(seconds: number): string {
    const s = Math.max(0, Math.round(seconds));
    if (s >= 3600) return `${Math.floor(s / 3600)}h${s % 3600 >= 60 ? ` ${Math.floor((s % 3600) / 60)}m` : ''}`;
    if (s >= 60) return `${Math.floor(s / 60)}m`;
    return `${s}s`;
}

/** What going up to `next` changes, as short lines for the player. */
export function rungChanges(from: Rung, next: Rung): string[] {
    const pct = (a: number, b: number) => Math.round((b / a - 1) * 100);
    const out: string[] = [];
    if (next.popMult !== from.popMult) out.push(`Housing +${pct(from.popMult, next.popMult)}%`);
    if (next.outputMult !== from.outputMult) out.push(`Output +${pct(from.outputMult, next.outputMult)}%`);
    if (next.foodMult !== from.foodMult) out.push(`Food grown ${pct(from.foodMult, next.foodMult)}%`);
    if (next.stability !== from.stability) out.push(`Stability ${next.stability - from.stability}`);
    if (next.upkeep !== from.upkeep) out.push(`Upkeep +${next.upkeep - from.upkeep} credits`);
    if (next.admin !== from.admin) out.push(`Administration +${next.admin - from.admin} system${next.admin - from.admin > 1 ? 's' : ''}`);
    if (next.will !== from.will) out.push(`Garrison holds longer (+${next.will - from.will} will)`);
    if (next.levyFree && !from.levyFree) out.push('The city raises its own militia');
    else if (next.levyMult !== from.levyMult) out.push(`Militia levy +${pct(from.levyMult, next.levyMult)}%`);
    if (next.cityFight !== from.cityFight) out.push(`Street fighting favours the holder (+${Math.round((next.cityFight - 1) * 100)}%)`);
    return out;
}
