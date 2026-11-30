// lib/tech/perk-readers.ts
//
// The readers for lib/tech/perks.ts: what an empire's research is worth in a
// ground battle and on the development ladder, worked out from its unlock
// flags. Worker-side (it reaches the tech registry); the results are written
// onto the board (`war.edges`) and the world (`planet.development.perks`) so
// pure rules and the client read plain numbers.

import { hasTechFlag } from './flags';
import { registry } from './engine';
import { PERKS, perkFlag, perkTech, type PerkId } from './perks';
import { BASE_POINTS, BASE_RECON, BASE_RESERVE_SHARE, type GroundEdge } from '../combat/siege/edges';
import type { DevPerks } from '../development/ladder';
import { BASE_DEV_PERKS } from '../development/ladder';

type World = Parameters<typeof hasTechFlag>[0];

/** Has this empire researched a tech that grants the perk? Pseudo-empires never have. */
export const hasPerk = (world: World, factionId: string | null | undefined, id: PerkId): boolean =>
    !!factionId && hasTechFlag(world, factionId, perkFlag(id));

/** The name of the tech to research for a perk. */
export const perkTechName = (id: PerkId): string => registry.get(perkTech(id))?.name ?? perkTech(id);

export const RECON_SCOUTS_BONUS = 0.1;
export const RECON_VEIL = 0.15;
export const BIG_RESERVE_SHARE = 0.5;

/** One side's edge in a ground battle, given who it is fighting. */
export function groundEdge(world: World, factionId: string, enemyId: string): GroundEdge {
    const has = (id: PerkId) => hasPerk(world, factionId, id);
    const recon = BASE_RECON + (has('WAR_SCOUTS') ? RECON_SCOUTS_BONUS : 0) - (hasPerk(world, enemyId, 'WAR_VEIL') ? RECON_VEIL : 0);
    return {
        points: BASE_POINTS + (has('WAR_FOURTH_POINT') ? 1 : 0),
        recon: Math.round(Math.max(0.5, Math.min(0.95, recon)) * 100) / 100,
        freeScout: has('WAR_FREE_SCOUT'),
        quickReserve: has('WAR_QUICK_RESERVE'),
        reserveShare: has('WAR_BIG_RESERVE') ? BIG_RESERVE_SHARE : BASE_RESERVE_SHARE,
    };
}

/** What an empire's research does for the worlds it builds up. */
export function devPerksFor(world: World, factionId: string): DevPerks {
    const has = (id: PerkId) => hasPerk(world, factionId, id);
    const cap = has('DEV_RUNGS_13') ? 13 : has('DEV_RUNGS_10') ? 10 : has('DEV_RUNGS_7') ? 7 : BASE_DEV_PERKS.cap;
    const next: PerkId | null = cap >= 13 ? null : cap >= 10 ? 'DEV_RUNGS_13' : cap >= 7 ? 'DEV_RUNGS_10' : 'DEV_RUNGS_7';
    return {
        cap,
        ...(next ? { capTech: next === 'DEV_RUNGS_13' ? `${perkTechName(next)} (or another era IV infrastructure ending)` : perkTechName(next) } : {}),
        popFill: has('DEV_EASY_FILL') ? 0.5 : BASE_DEV_PERKS.popFill,
        costMult: has('DEV_CHEAP_RAISE') ? 0.8 : 1,
        timeMult: has('DEV_FAST_RAISE') ? 0.75 : 1,
        upkeepMult: has('DEV_CHEAP_UPKEEP') ? 0.8 : 1,
        unrestMult: has('DEV_CALM') ? 0.5 : 1,
        outputBonusMult: has('DEV_OUTPUT') ? 1.25 : 1,
        foodLossMult: has('DEV_FOOD') ? 0.5 : 1,
    };
}

/** Every perk and whether anything in the codebase is expected to read it: for the probe. */
export const ALL_PERKS = Object.keys(PERKS) as PerkId[];
