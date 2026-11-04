// lib/tech/reform.ts
// Stars of Dominion — Doctrinal Reform: abandoning a fork you chose.
//
// A fork (forks.ts) is who an empire is in one lane, and since the era II
// choice also decides the era IV ending it is a big commitment. An empire that
// finds its doctrine does not work may abandon it, once per lane per season,
// as long as it has not started that lane's ending:
//   - the path's technologies are lost (and everything researched on top of
//     them), their effects withdrawn; buildings already standing stay;
//   - the other options reopen, and the abandoned one closes for the season;
//   - REFORM_CREDIT_SHARE of the lost research is banked and paid into the
//     first option of the fork started afterwards (TechEngine.assignResearch);
//   - the political price (POLITICAL_CAPITAL_COSTS) and the cohesion shock
//     are the worker's to charge (scripts/game-loop.ts TECH_DOCTRINAL_REFORM).
// Pure over a PlayerTechState plus the registry, so the panel can show the
// price and the blocker exactly as the worker will judge them.

import { registry } from './engine';
import { descendantsOf, forksOf } from './forks';
import { TechEffectType, TechTier, type PlayerTechState, type Tech } from './types';
import { TICK_INTERVAL_HOURS } from '../time/time-config';
import './techData';

/** Share of the abandoned path's research banked toward the new one. */
export const REFORM_CREDIT_SHARE = 0.25;
/** Cohesion every world of the empire loses: the old doctrine's people resist. */
export const REFORM_COHESION_SHOCK = 8;
/** Reforms allowed per lane per season. */
export const REFORMS_PER_FORK = 1;

export interface ReformPlan {
    group: string;
    /** The option being abandoned. */
    from: Tech;
    /** Researched or underway techs that are lost: the option and everything built on it. */
    lost: Tech[];
    /** Research hours banked for the next option started. */
    creditHours: number;
}

/** The option of `group` this empire committed to (researched or underway), if any. */
export function chosenOption(state: Pick<PlayerTechState, 'unlockedTechIds' | 'activeSlots'>, group: string): Tech | null {
    const fork = forksOf(registry.getAll()).get(group);
    if (!fork) return null;
    const committed = new Set([...(state.unlockedTechIds ?? []), ...(state.activeSlots ?? []).map(s => s.techId).filter((id): id is string => !!id)]);
    return fork.options.find(o => committed.has(o.id)) ?? null;
}

/** What a reform of `group` would do, or why it cannot happen. */
export function planReform(state: PlayerTechState, group: string): { plan?: ReformPlan; error?: string } {
    const all = registry.getAll();
    const from = chosenOption(state, group);
    if (!from) return { error: 'There is no doctrine to abandon: this fork is still undecided.' };
    if ((state.doctrineReforms?.[group] ?? 0) >= REFORMS_PER_FORK) {
        return { error: 'This lane has already been reformed once this season.' };
    }

    const held = new Set([...(state.unlockedTechIds ?? []), ...(state.activeSlots ?? []).map(s => s.techId).filter((id): id is string => !!id)]);
    const lost = [from, ...descendantsOf(all, from.id)].filter(t => held.has(t.id));
    const ending = lost.find(t => t.tier === TechTier.TRANSFORMATION);
    if (ending) return { error: `${ending.name} is underway or done: the ending is final.` };

    const unlocked = new Set(state.unlockedTechIds ?? []);
    let hours = 0;
    for (const t of lost) {
        if (unlocked.has(t.id)) { hours += t.researchCost; continue; }
        const slot = (state.activeSlots ?? []).find(s => s.techId === t.id);
        if (slot?.ticksCompleted) hours += slot.ticksCompleted * TICK_INTERVAL_HOURS;
    }
    return { plan: { group, from, lost, creditHours: Math.round(hours * REFORM_CREDIT_SHARE) } };
}

/** Take back what a tech's unlock applied (engine.ts applyEffect, applyUnlock). */
function withdrawEffects(state: PlayerTechState, tech: Tech): void {
    const debt = state.adaptationDebt?.[tech.id] ?? 0;
    for (const effect of tech.effects ?? []) {
        const numeric = effect.type === TechEffectType.MODIFIER_PERCENT || effect.type === TechEffectType.MODIFIER_FLAT;
        if (numeric && effect.modifierKey && state.globalModifiers) {
            const base = effect.type === TechEffectType.MODIFIER_PERCENT ? 1 : 0;
            const current = state.globalModifiers[effect.modifierKey] ?? base;
            // A copied tech still in debt was only ever paid out in part.
            state.globalModifiers[effect.modifierKey] = current - (effect.value ?? 0) * (1 - debt);
        }
        const i = (state.activeEffects ?? []).findIndex(a => a.type === effect.type && a.modifierKey === effect.modifierKey && a.value === effect.value);
        if (i >= 0) state.activeEffects.splice(i, 1);
        if (effect.type === TechEffectType.UNLOCK_RESEARCH_SLOT && (state.activeSlots?.length ?? 0) > 1) {
            // The slot it gave goes with it; an idle one if there is one.
            const idle = state.activeSlots.findIndex(s => !s.techId);
            state.activeSlots.splice(idle >= 0 ? idle : state.activeSlots.length - 1, 1);
            state.maxSlots = Math.max(1, (state.maxSlots ?? 1) - 1);
        }
    }
    if (state.adaptationDebt) delete state.adaptationDebt[tech.id];
}

/** Carry out a reform. Mutates `state`; returns what was done, or the reason it could not be. */
export function applyReform(state: PlayerTechState, group: string): { plan?: ReformPlan; error?: string } {
    const { plan, error } = planReform(state, group);
    if (!plan) return { error };
    const lostIds = new Set(plan.lost.map(t => t.id));
    const unlocked = new Set(state.unlockedTechIds ?? []);

    for (const t of plan.lost) if (unlocked.has(t.id)) withdrawEffects(state, t);
    // A fresh array: flags.ts caches on the array's identity.
    state.unlockedTechIds = (state.unlockedTechIds ?? []).filter(id => !lostIds.has(id));
    for (const slot of state.activeSlots ?? []) {
        if (!slot.techId || !lostIds.has(slot.techId)) continue;
        Object.assign(slot, { techId: null, status: 'empty', crash: false, progressHours: 0, ticksCompleted: 0, ticksRequired: 0 });
        delete slot.startedBy;
    }
    state.researchQueue = (state.researchQueue ?? []).filter(id => !lostIds.has(id));
    state.assimilating = state.assimilating?.filter(id => !lostIds.has(id));

    // Reopen the fork; the doctrine just abandoned stays shut this season.
    const options = forksOf(registry.getAll()).get(group)!.options.map(o => o.id);
    state.lockedTechIds = [...(state.lockedTechIds ?? []).filter(id => !options.includes(id)), plan.from.id];

    state.doctrineReforms = { ...(state.doctrineReforms ?? {}), [group]: (state.doctrineReforms?.[group] ?? 0) + 1 };
    state.reformCredit = { ...(state.reformCredit ?? {}), [group]: (state.reformCredit?.[group] ?? 0) + plan.creditHours };
    return { plan };
}
