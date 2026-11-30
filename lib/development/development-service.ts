// lib/development/development-service.ts
//
// The development ladder (ladder.ts) against the world: once a strategic cycle
// every owned world is put on the ladder if it is not yet, works that are due
// are finished, each empire pays for what its worlds have become, and AI
// empires raise a world when it is ready and they can afford it.
//
// The order itself (DEV_RAISE_WORLD) is handled here too, so the worker's
// handler and the AI go through one function. Imports no lib/db.

import type { GameWorldState } from '../game-world-state';
import { fireNotification } from '../time/notification-hooks';
import { queueAIOrder } from '../ai/ai-orders';
import { isAIRunFaction } from '../ai/belt-ambush-ai';
import { capitalRank } from '../government/capitals';
import { devPerksFor } from '../tech/perk-readers';
import {
    CAPITAL_FLOOR, SECTOR_CAPITAL_FLOOR, UNPAID_DEV_STABILITY, completeRaise, devEffects, durationText, ensureDevelopment, raiseBlocked, raiseCost, rung, startRaise, tierOf,
    type DevPerks,
} from './ladder';

/** An AI empire keeps this many times the cost in the bank before it raises a world. */
const AI_RAISE_RESERVE = 2.5;

/** Writes the owner's research onto the world (only when it changed, so a quiet world stays clean). */
function stampPerks(planet: any, perks: DevPerks): void {
    const dev = planet.development;
    if (dev && JSON.stringify(dev.perks ?? null) !== JSON.stringify(perks)) dev.perks = perks;
}

const skip = (factionId: string) => !factionId || factionId === 'faction-pirates' || factionId === 'faction-neutral' || factionId.includes(':');

/**
 * Raises a world one rung for its owner: checks the world, takes the credits
 * and metals, starts the works. Returns why not, or null when the works began.
 */
export function raiseWorld(world: GameWorldState, factionId: string, planetId: string): string | null {
    const planet: any = world.construction.planets.get(planetId);
    if (!planet || planet.ownerId !== factionId) return 'That world is not yours to build up.';
    ensureDevelopment(planet);
    stampPerks(planet, devPerksFor(world as any, factionId));
    const why = raiseBlocked(planet);
    if (why) return why;
    const next = { ...rung(tierOf(planet) + 1), ...raiseCost(planet) };
    const reserves = (world.economy.factions.get(factionId) as any)?.reserves as Record<string, number> | undefined;
    if (reserves) {
        if ((reserves.CREDITS ?? 0) < next.credits) return `Raising ${planet.name} to a ${next.name} costs ${next.credits.toLocaleString('en-US')} credits; the treasury holds ${Math.floor(reserves.CREDITS ?? 0).toLocaleString('en-US')}.`;
        if ((reserves.METALS ?? 0) < next.metals) return `Raising ${planet.name} to a ${next.name} takes ${next.metals.toLocaleString('en-US')} metals; you have ${Math.floor(reserves.METALS ?? 0).toLocaleString('en-US')}.`;
        reserves.CREDITS = (reserves.CREDITS ?? 0) - next.credits;
        reserves.METALS = (reserves.METALS ?? 0) - next.metals;
    }
    startRaise(planet, world.nowSeconds);
    return null;
}

/**
 * Every worker loop: worlds not yet on the ladder are placed on it, and works
 * that are due are finished, so a five-minute raise takes five minutes and not
 * until the next strategic cycle.
 */
export function finishDevelopmentWorks(world: GameWorldState): void {
    const perks = new Map<string, DevPerks>();
    for (const planet of world.construction.planets.values() as Iterable<any>) {
        const owner: string = planet.ownerId ?? '';
        if (skip(owner)) continue;
        if (!planet.development) {
            // A capital was never a village, however little is built on it yet.
            const rank = capitalRank(world, planet);
            ensureDevelopment(planet, rank === 'seat' ? CAPITAL_FLOOR : rank === 'sector' ? SECTOR_CAPITAL_FLOOR : 0);
        }
        // What the owner has researched (lib/tech/perks.ts), kept current on the world.
        if (!perks.has(owner)) perks.set(owner, devPerksFor(world as any, owner));
        stampPerks(planet, perks.get(owner)!);
        if (!planet.development?.raising) continue;
        const reached = completeRaise(planet, world.nowSeconds);
        if (reached) {
            fireNotification({
                id: `dev-${planet.id}-${reached.tier}-${world.nowSeconds}`,
                factionId: owner,
                category: 'construction',
                priority: reached.tier >= 8 ? 'urgent' : 'normal',
                title: `${planet.name} is now a ${reached.name}`,
                body: `${reached.blurb} Rung ${reached.tier} of 13.`,
                createdAt: new Date().toISOString(),
                read: false,
            } as any);
            console.log(`[Development] ${planet.name} (${owner}) reaches rung ${reached.tier}: ${reached.name}.`);
        }
    }
}

export function tickDevelopment(world: GameWorldState): void {
    finishDevelopmentWorks(world);
    const owed = new Map<string, { bill: number; worlds: any[] }>();
    for (const planet of world.construction.planets.values() as Iterable<any>) {
        const owner: string = planet.ownerId ?? '';
        if (skip(owner)) continue;

        const fx = devEffects(planet);
        if (fx.upkeep > 0) {
            const entry = owed.get(owner) ?? { bill: 0, worlds: [] };
            entry.bill += fx.upkeep;
            entry.worlds.push(planet);
            owed.set(owner, entry);
        }

        // An AI empire builds its worlds up when they are ready and it is flush.
        if (isAIRunFaction(world as any, owner) && !planet.development?.raising && !raiseBlocked(planet)) {
            const next = raiseCost(planet);
            const reserves = (world.economy.factions.get(owner) as any)?.reserves ?? {};
            if ((reserves.CREDITS ?? 0) >= next.credits * AI_RAISE_RESERVE && (reserves.METALS ?? 0) >= next.metals * AI_RAISE_RESERVE) {
                queueAIOrder(world, { factionId: owner, actionId: 'DEV_RAISE_WORLD' as any, payload: { planetId: planet.id } });
            }
        }
    }

    // What the cities cost. Unpaid is not debt: the built-up worlds grow restless.
    for (const [factionId, faction] of world.economy.factions as Map<string, any>) {
        const entry = owed.get(factionId);
        if (!entry) { faction.lastDevUpkeep = undefined; continue; }
        const reserves = faction.reserves as Record<string, number>;
        const paid = Math.max(0, Math.min(entry.bill, reserves.CREDITS ?? 0));
        reserves.CREDITS = (reserves.CREDITS ?? 0) - paid;
        if (faction.lastIncome?.total) faction.lastIncome.total.CREDITS = (faction.lastIncome.total.CREDITS ?? 0) - paid;
        if (paid < entry.bill) {
            for (const p of entry.worlds) p.stability = Math.max(0, (p.stability ?? 60) - UNPAID_DEV_STABILITY);
        }
        faction.lastDevUpkeep = { credits: entry.bill, paid, worlds: entry.worlds.length };
    }
}

/** For the order log: what the works are and how long they take. */
export function raiseSummary(planet: any): string {
    const to = rung(planet.development?.raising?.to ?? tierOf(planet));
    const works = planet.development?.raising;
    return `${planet.name}: works begun toward ${to.name} (rung ${to.tier}), ${durationText(works ? works.completesAt - works.startedAt : to.seconds)}.`;
}
