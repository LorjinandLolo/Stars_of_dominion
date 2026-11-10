// lib/government/capitals.ts
//
// Capital worlds. Every empire has a SEAT of government (the homeworld, until
// it is moved) and may raise other worlds to SECTOR CAPITALS:
//
//   - a sector capital governs the worlds near it: cohesion distance and colony
//     upkeep are measured from the NEAREST capital (capital-distance.ts);
//   - a capital is hard to take: its rank adds to the garrison's will to fight
//     (lib/combat/siege/will.ts), and founding one raises its fortification;
//   - if the seat falls while a sector capital stands, the government moves
//     there instead of being left with no capital at all;
//   - the seat can be moved to any sector capital (GOV_MOVE_CAPITAL).
//
// Rank lives on `planet.capitalRank`, never on planetType or tags: both of
// those are inputs to the surface generator, and changing them would redraw
// the world. A homeworld without the field is the seat by its planetType, as
// it always was. A leaf (types only) so client panels can import it.

import type { GameWorldState } from '@/lib/game-world-state';

export type CapitalRank = 'seat' | 'sector';

/** Owned worlds an empire needs for each sector capital it founds. */
export const WORLDS_PER_SECTOR_CAPITAL = 4;
export const SECTOR_CAPITAL_COST = { CREDITS: 25000, METALS: 4000 } as const;
/** Fortification a world has at least, once raised to a sector capital. */
export const SECTOR_CAPITAL_FORTIFICATION = 2;
/** Sim-seconds between moves of the seat (30 sim days: two real days at the 15x clock). */
export const MOVE_CAPITAL_COOLDOWN_SECONDS = 30 * 86400;
/** Cohesion every world loses when the government packs up and moves. */
export const MOVE_CAPITAL_COHESION_SHOCK = 8;

const ownedWorlds = (world: GameWorldState, factionId: string): any[] =>
    [...world.construction.planets.values()].filter((p: any) => p.ownerId === factionId);

/** The rank of a world for the empire that owns it, or null. */
export function capitalRank(world: GameWorldState, planet: any): CapitalRank | null {
    if (!planet?.ownerId) return null;
    if (planet.capitalRank === 'sector') return 'sector';
    const seatSystem = (world.economy.factions.get(planet.ownerId) as any)?.capitalSystemId;
    if (planet.systemId !== seatSystem) return null;
    if (planet.capitalRank === 'seat') return 'seat';
    // The homeworld, unless the seat was explicitly given to another world of its system.
    if (planet.planetType !== 'capital') return null;
    const explicit = ownedWorlds(world, planet.ownerId).some(p => p.systemId === seatSystem && p.capitalRank === 'seat');
    return explicit ? null : 'seat';
}

export const isSeat = (world: GameWorldState, planet: any): boolean => capitalRank(world, planet) === 'seat';

export function sectorCapitals(world: GameWorldState, factionId: string): any[] {
    return ownedWorlds(world, factionId).filter(p => p.capitalRank === 'sector');
}

/** Systems an empire governs from: the seat and every sector capital. */
export function capitalSystems(world: GameWorldState, factionId: string): string[] {
    const seat = (world.economy.factions.get(factionId) as any)?.capitalSystemId as string | undefined;
    const out = new Set<string>();
    if (seat) out.add(seat);
    for (const p of sectorCapitals(world, factionId)) out.add(p.systemId);
    return [...out];
}

export function sectorCapitalLimit(world: GameWorldState, factionId: string): number {
    return Math.floor(ownedWorlds(world, factionId).length / WORLDS_PER_SECTOR_CAPITAL);
}

/** Why this empire cannot raise this world to a sector capital, or null when it can. */
export function foundSectorCapitalBlocked(world: GameWorldState, factionId: string, planet: any): string | null {
    if (!planet || planet.ownerId !== factionId) return 'That is not your world.';
    if (planet.siege) return 'Not while the world is under invasion.';
    if (capitalRank(world, planet)) return `${planet.name} is already a capital.`;
    if (planet.camp) return 'A camp world cannot be a capital.';
    if (planet.outpost && !planet.outpost.graduated) return `${planet.name} is still an outpost: grow it into a colony first.`;
    const limit = sectorCapitalLimit(world, factionId);
    const have = sectorCapitals(world, factionId).length;
    if (have >= limit) {
        const need = (have + 1) * WORLDS_PER_SECTOR_CAPITAL;
        return `An empire supports one sector capital per ${WORLDS_PER_SECTOR_CAPITAL} worlds: you need ${need} worlds for ${have ? 'another' : 'your first'}.`;
    }
    return null;
}

/** Why the seat cannot be moved to this world right now, or null when it can. */
export function moveCapitalBlocked(world: GameWorldState, factionId: string, planet: any): string | null {
    if (!planet || planet.ownerId !== factionId) return 'That is not your world.';
    if (planet.siege) return 'Not while the world is under invasion.';
    const rank = capitalRank(world, planet);
    if (rank === 'seat') return `${planet.name} is already the seat of government.`;
    if (rank !== 'sector') return 'The seat can only move to a sector capital: found one there first.';
    const movedAt = (world.economy.factions.get(factionId) as any)?.capitalMovedAt as number | undefined;
    if (movedAt != null && world.nowSeconds - movedAt < MOVE_CAPITAL_COOLDOWN_SECONDS) {
        const days = Math.ceil((MOVE_CAPITAL_COOLDOWN_SECONDS - (world.nowSeconds - movedAt)) / 86400);
        return `The government has only just moved: it can move again in ${days} day${days === 1 ? '' : 's'}.`;
    }
    return null;
}

/**
 * Makes `planet` the seat. The old seat stays a capital, as a sector capital.
 * Returns the old seat world, if the empire still owns it.
 */
export function moveSeat(world: GameWorldState, factionId: string, planet: any): any | null {
    const faction = world.economy.factions.get(factionId) as any;
    if (!faction) return null;
    const oldSeat = ownedWorlds(world, factionId).find(p => capitalRank(world, p) === 'seat') ?? null;
    if (oldSeat && oldSeat !== planet) oldSeat.capitalRank = 'sector';
    planet.capitalRank = 'seat';
    faction.capitalSystemId = planet.systemId;
    return oldSeat;
}

/**
 * The seat was just lost (call after ownership changed). If a sector capital
 * still stands the government moves there; returns the new seat, or null when
 * the empire has no capital left to fall back on.
 */
export function relocateFallenSeat(world: GameWorldState, factionId: string, lostSystemId: string): any | null {
    const faction = world.economy.factions.get(factionId) as any;
    if (!faction || faction.capitalSystemId !== lostSystemId) return null;
    // Another world of the same system may still hold the seat's system; the
    // government only flees when its own world is gone, which the caller knows.
    const refuge = sectorCapitals(world, factionId).filter(p => !p.siege)[0] ?? sectorCapitals(world, factionId)[0];
    if (!refuge) return null;
    refuge.capitalRank = 'seat';
    faction.capitalSystemId = refuge.systemId;
    return refuge;
}
