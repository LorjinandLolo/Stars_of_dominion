// lib/tech/boosts.ts
// Stars of Dominion — breakthroughs.
//
// Some technologies name a deed ("Found a colony", "Sign a treaty"). When the
// faction's history ledger (history-ledger.ts, deed-metrics.ts) reaches the
// count, the tech is boosted for good: BOOST_SHARE of its research is paid at
// once if it is underway, or banked for when it starts (TechEngine.assignResearch
// reads boostedTechIds). Playing the game moves the tree, not only the labs.
//
// Runs once per strategic tick from step4_research, before progress advances.

import { BOOST_SHARE, registry } from './engine';
import { getMetric } from './history-ledger';
// Registered before the first lookup, as in flags.ts.
import './techData';
import type { PlayerTechState, Tech } from './types';

type LedgerWorld = Parameters<typeof getMetric>[0];

let boostable: Tech[] | null = null;
function boostableTechs(): Tech[] {
    if (!boostable) boostable = registry.getAll().filter(t => t.boost);
    return boostable;
}

/**
 * Fire every breakthrough the faction has earned and not yet had. Mutates
 * `state`; returns the techs that fired this call.
 */
export function checkBoosts(world: LedgerWorld, factionId: string, state: PlayerTechState): Tech[] {
    const done = new Set(state.unlockedTechIds ?? []);
    const had = new Set(state.boostedTechIds ?? []);
    const fired: Tech[] = [];
    for (const tech of boostableTechs()) {
        if (done.has(tech.id) || had.has(tech.id)) continue;
        if (getMetric(world, factionId, tech.boost!.metric) < tech.boost!.count) continue;
        (state.boostedTechIds ??= []).push(tech.id);
        for (const slot of state.activeSlots ?? []) {
            if (slot.techId !== tech.id || slot.status !== 'researching' || !slot.ticksRequired) continue;
            slot.ticksCompleted = Math.min(slot.ticksRequired, (slot.ticksCompleted ?? 0) + slot.ticksRequired * BOOST_SHARE);
        }
        fired.push(tech);
    }
    return fired;
}
