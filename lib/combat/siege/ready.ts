// lib/combat/siege/ready.ts
//
// "Ready": a player who has given their orders ends the turn instead of
// watching the clock, the way two friends at a board do. A cycle resolves
// early when every side with a player behind it is ready:
//
//   - a player who pressed Ready this cycle is ready;
//   - an AI side is always ready (its general has already moved);
//   - a player who is away (no ground order for AWAY_CYCLES) is ready once the
//     cycle has run MIN_SOLO_TICKS, so one present player cannot spin the war
//     through an absent friend's army faster than a turn a minute.
//
// With nobody pressing Ready nothing changes: the cycle runs its full length.
// Pure: the worker marks hands-on orders, asks shouldResolveEarly each tick,
// and fast-forwards the tick count to the cycle boundary. Ticks skipped this
// way are not shelled from orbit, so a rushed turn costs the besieger fire.

import type { GroundSiegeState } from './siege-types';
import { SIEGE_CYCLE_TICKS } from './siege-pacing';

export type ReadySide = 'attacker' | 'defender';

/** Ticks a turn lasts at least while one player is ready and the other is away (60 s). */
export const MIN_SOLO_TICKS = 12;
/** Full cycles without a ground order before a player counts as away. */
export const AWAY_CYCLES = 2;

/** Ground orders that show a player is at the board. */
export const GROUND_HANDS_ON = new Set([
    'MIL_MOVE_FORMATION', 'MIL_SET_GROUND_TACTIC', 'MIL_SET_GENERAL', 'MIL_GROUND_CALL_IN',
    'MIL_GROUND_MOMENT', 'MIL_BATTLE_PLAN', 'MIL_AIR_DROP', 'MIL_GROUND_READY', 'MIL_COMMAND_ORDER',
]);

interface ReadyState {
    /** Cycle each side last pressed Ready in. */
    ready?: Partial<Record<ReadySide, number>>;
    /** Siege tick of each side's last ground order. */
    handsOnTick?: Partial<Record<ReadySide, number>>;
}

const cycleLen = (siege: GroundSiegeState) => siege.cycleLengthTicks > 0 ? siege.cycleLengthTicks : SIEGE_CYCLE_TICKS;

export const sideOf = (siege: GroundSiegeState, factionId: string): ReadySide | null =>
    siege.attackerEmpireId === factionId ? 'attacker' : siege.defenderEmpireId === factionId ? 'defender' : null;

/** A ground order arrived from this side: they are at the board. */
export function markHandsOn(siege: GroundSiegeState, side: ReadySide): void {
    const s = siege as GroundSiegeState & ReadyState;
    s.handsOnTick = { ...(s.handsOnTick ?? {}), [side]: siege.tickCount };
}

/** The side ends its turn for the cycle now running. */
export function markReady(siege: GroundSiegeState, side: ReadySide): void {
    const s = siege as GroundSiegeState & ReadyState;
    s.ready = { ...(s.ready ?? {}), [side]: siege.cycleCount };
}

export const isReady = (siege: GroundSiegeState, side: ReadySide): boolean =>
    (siege as GroundSiegeState & ReadyState).ready?.[side] === siege.cycleCount;

/** A player who has not touched this war for AWAY_CYCLES (or ever). */
export function isAway(siege: GroundSiegeState, side: ReadySide): boolean {
    const last = (siege as GroundSiegeState & ReadyState).handsOnTick?.[side];
    return last == null || siege.tickCount - last > AWAY_CYCLES * cycleLen(siege);
}

/** Ticks into the cycle now running. */
export const ticksIntoCycle = (siege: GroundSiegeState): number => siege.tickCount % cycleLen(siege);

/**
 * Ticks left before this cycle resolves, given who is ready. `human` says
 * which sides have a player behind them. Mirrors shouldResolveEarly, for the HUD.
 */
export function ticksUntilResolve(siege: GroundSiegeState, human: Record<ReadySide, boolean>): number {
    const len = cycleLen(siege);
    const full = len - ticksIntoCycle(siege);
    const sides: ReadySide[] = ['attacker', 'defender'];
    const players = sides.filter(s => human[s]);
    if (!players.some(s => isReady(siege, s))) return full;
    if (players.some(s => !isReady(siege, s) && !isAway(siege, s))) return full;
    // Everyone present is ready. An away player's general gets its minute.
    const awayWait = players.some(s => !isReady(siege, s))
        ? Math.max(0, Math.min(len, MIN_SOLO_TICKS) - ticksIntoCycle(siege))
        : 0;
    return Math.min(full, Math.max(1, awayWait));
}

/** Whether the cycle should resolve on the very next tick. */
export const shouldResolveEarly = (siege: GroundSiegeState, human: Record<ReadySide, boolean>): boolean =>
    ticksUntilResolve(siege, human) <= 1 && cycleLen(siege) - ticksIntoCycle(siege) > 1;

/** Moves the tick count so the next resolveTick lands on the cycle boundary. */
export function fastForward(siege: GroundSiegeState): void {
    const len = cycleLen(siege);
    siege.tickCount = (Math.floor(siege.tickCount / len) + 1) * len - 1;
}
