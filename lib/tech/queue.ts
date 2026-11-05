// lib/tech/queue.ts
// Stars of Dominion — the research queue.
//
// Pick a technology three steps away and the empire walks the road to it: the
// missing prerequisites are queued in order, and the worker starts the next
// one whenever a slot comes free (step4_research, and right after the order).
// The queue is the player's choice, so it outranks the research council: a
// slot the council filled is taken over, exactly as TECH_START_RESEARCH does.
// It never starts a fork option, though: a permanent choice is made in Pick a
// path, so the queue waits at the fork and goes on once the option is chosen.
//
// Pure over a PlayerTechState plus the registry; the worker and the panel use
// the same path function so the preview and the result agree.

import { TechEngine, registry } from './engine';
import { closedTechIds, tierOneOf } from './forks';
import type { PlayerTechState, Tech } from './types';

/** Longest queue an empire may hold. The deepest road is 24 techs long. */
export const MAX_QUEUE = 32;

export interface ResearchPath {
    /** Techs to research, in an order where every prerequisite comes first. Ends with the target. */
    ids: string[];
    /** Set when no road exists: the target or something it needs is closed. */
    error?: string;
}

/**
 * The road to `targetId`: every missing prerequisite, depth first, then the
 * target. A fork option also needs its tree's tier I (forks.ts), so those are
 * part of the road. Techs already researched or underway are left out.
 */
export function researchPath(state: Partial<Pick<PlayerTechState, 'unlockedTechIds' | 'lockedTechIds' | 'activeSlots' | 'emergentWaivedPrereqs'>>, targetId: string): ResearchPath {
    const all = registry.getAll();
    const target = registry.get(targetId);
    if (!target) return { ids: [], error: 'Unknown technology.' };

    const unlocked = new Set(state.unlockedTechIds ?? []);
    if (unlocked.has(targetId)) return { ids: [], error: 'Already researched.' };
    const closed = closedTechIds(all, state.lockedTechIds ?? []);
    const underway = new Set((state.activeSlots ?? []).map(s => s.techId).filter((id): id is string => !!id));

    const ids: string[] = [];
    const seen = new Set<string>();
    let error: string | undefined;

    const needs = (tech: Tech): string[] => {
        const waived = new Set(state.emergentWaivedPrereqs?.[tech.id] ?? []);
        const out = (tech.prerequisites ?? []).filter(p => !waived.has(p));
        if (tech.mutuallyExclusiveGroup) out.push(...tierOneOf(all, tech.tree).map(t => t.id));
        return out;
    };

    const visit = (id: string) => {
        if (error || seen.has(id) || unlocked.has(id)) return;
        seen.add(id);
        const tech = registry.get(id);
        if (!tech) { error = `Missing technology ${id}.`; return; }
        if (closed.has(id)) { error = `${tech.name} is closed: it needs a path not taken.`; return; }
        if (id.startsWith('emg_')) { error = `${tech.name} has not emerged from your history yet.`; return; }
        for (const pre of needs(tech)) visit(pre);
        if (!underway.has(id)) ids.push(id);
    };
    visit(targetId);

    if (error) return { ids: [], error };
    // One option per fork: a road that needs two can never be walked.
    const pick = new Map<string, Tech>();
    for (const id of [...ids, ...underway]) {
        const tech = registry.get(id);
        const group = tech?.mutuallyExclusiveGroup;
        if (!tech || !group) continue;
        const other = pick.get(group);
        if (other && other.id !== id) return { ids: [], error: `It needs both ${other.name} and ${tech.name}, and that fork allows only one.` };
        pick.set(group, tech);
    }
    if (ids.length > MAX_QUEUE) return { ids: [], error: `That is ${ids.length} technologies away; the queue holds ${MAX_QUEUE}.` };
    return { ids };
}

/**
 * Drop queued techs that are done, closed for good, or no longer known, and
 * put back any prerequisite the road lost on the way: a council project that
 * was replaced, or a path a doctrinal reform took away. Without this the queue
 * waits forever on something nobody is researching. Mutates.
 */
export function pruneQueue(state: PlayerTechState): void {
    if (!state.researchQueue?.length) return;
    const unlocked = new Set(state.unlockedTechIds ?? []);
    const closed = closedTechIds(registry.getAll(), state.lockedTechIds ?? []);
    const kept = state.researchQueue.filter(id => registry.get(id) && !unlocked.has(id) && !closed.has(id));
    const rebuilt: string[] = [];
    for (const id of kept) {
        const road = researchPath(state, id);
        // A road that no longer exists keeps the tech as it was; pruning drops it once closed.
        for (const step of road.error ? [id] : road.ids) if (!rebuilt.includes(step)) rebuilt.push(step);
    }
    state.researchQueue = rebuilt.filter(id => !(state.activeSlots ?? []).some(s => s.techId === id));
}

/** The queue's techs and everything they need, directly or further up. */
function neededBy(queue: readonly string[]): Set<string> {
    const out = new Set<string>();
    const stack = [...queue];
    while (stack.length) {
        const id = stack.pop()!;
        if (out.has(id)) continue;
        out.add(id);
        stack.push(...(registry.get(id)?.prerequisites ?? []));
    }
    return out;
}

/**
 * Start queued research in every free slot, or one the council filled.
 * A council project that lies on the queue's road is adopted, not replaced
 * (the road needs it), and a slot on a crash program is never taken: someone
 * paid for that speed. Mutates `state` in place and returns the ids started.
 */
export function fillSlotsFromQueue(state: PlayerTechState, now: number): string[] {
    pruneQueue(state);
    const started: string[] = [];
    if (!state.researchQueue?.length || !state.activeSlots) return started;

    const needed = neededBy(state.researchQueue);
    for (const s of state.activeSlots) {
        if (s.startedBy === 'council' && s.techId && needed.has(s.techId)) delete s.startedBy;
    }

    for (;;) {
        const slot = state.activeSlots.find(s => s.status === 'empty' || s.techId === null)
            ?? state.activeSlots.find(s => s.startedBy === 'council' && !s.crash);
        if (!slot) break;
        const underway = new Set(state.activeSlots.map(s => s.techId).filter(Boolean));
        const queue: string[] = state.researchQueue;
        const nextId: string | undefined = queue.find(id => {
            if (underway.has(id)) return false;
            const tech = registry.get(id);
            // A fork option waits for the player: the queue never commits one.
            return !!tech && !tech.mutuallyExclusiveGroup && TechEngine.researchBlocker(state, tech) === null;
        });
        if (!nextId) break;
        const next = TechEngine.assignResearch(state, slot.slotId, nextId, now);
        for (const s of next.activeSlots) if (s.slotId === slot.slotId) s.crash = false;
        Object.assign(state, next);
        state.researchQueue = queue.filter(id => id !== nextId);
        started.push(nextId);
    }
    return started;
}
