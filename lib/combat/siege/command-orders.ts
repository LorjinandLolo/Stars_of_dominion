// lib/combat/siege/command-orders.ts
//
// Command orders: the duel inside a ground war. Each round a commander has
// COMMAND_POINTS to spend and cannot do everything:
//
//   main effort  the army's weight goes at one district NEXT round (+25% there).
//   feint        looks exactly like a main effort to the enemy, and is nothing.
//   brace        the line at one district you hold stands ready THIS round
//                (+30% there), if that is where the blow lands.
//   support      every call-in the player orders (call-ins.ts) costs a point;
//                the general's own support runs on its cooldowns and is free.
//   take command moving pieces yourself costs one point for the round,
//                however many you move; the general has the rest.
//
// A main effort and a feint take a round to prepare, and preparation cannot be
// hidden: when the round they are meant for opens, the enemy sees "massing" on
// both, with nothing to tell them apart. The defender has that round to decide
// where to brace. After the round resolves everything is shown: which was the
// real blow, who read it, who took the bait. Reading the enemy lifts an army's
// will (will.ts); being fooled costs it.
//
// A side that gives no command order in a round gets its general's
// (autoOrders): the same budget, the same rules, bluffing by temperament.
//
// Rounds are numbered by the cycle they resolve as: while siege.cycleCount is
// C, the round being planned is C + 1. Pure.

import type { PlanetSurface } from '../../planet-surface/types';
import type { DistrictWarState } from './siege-types';
import type { FormationSide } from './formations';
import { BASE_POINTS, edgeOf } from './edges';
import { buildAdjacency, controllerOf, isPassable } from './district-front';
import type { DistrictBuff } from './moments';

export type CommandKind = 'main' | 'feint' | 'brace';

export interface CommandOrder {
    id: string;
    side: FormationSide;
    kind: CommandKind;
    sector: number;
    /** The round it was given in, and the round it takes effect in. */
    placed: number;
    active: number;
    /** Given by the side's general, not the player. */
    auto?: boolean;
}

/** What a side has spent in the round being planned. */
export interface CommandBudget {
    round: number;
    spent: number;
    /** The point for moving pieces by hand this round is paid. */
    tookCommand?: boolean;
}

/** One order as shown to both sides once its round has resolved. */
export interface CommandReveal {
    side: FormationSide;
    kind: CommandKind;
    sector: number;
    /**
     * main:  'read' (the enemy braced it) | 'landed' (they did not)
     * feint: 'bit' (the enemy braced it) | 'ignored'
     * brace: 'read' (met a main effort) | 'baited' (met a feint) | 'idle'
     */
    outcome: 'read' | 'landed' | 'bit' | 'ignored' | 'baited' | 'idle';
}

export interface CommandReport {
    cycle: number;
    reveals: CommandReveal[];
}

/** Command points a round before research (edges.ts); a side's own count is `pointsOf`. */
export const COMMAND_POINTS = BASE_POINTS;
/** Command points this side gets a round. */
export const pointsOf = (war: DistrictWarState, side: FormationSide): number => edgeOf(war, side).points;
export const MAIN_EFFORT_MULT = 1.15;
export const BRACE_MULT = 1.35;
/** Will gained for bracing the real blow, and for a feint that drew a brace. */
export const WILL_READ = 2;
export const WILL_BAIT = 2;
/** Will lost by the side that braced a feint. */
export const WILL_BAITED = 1;

export const COMMAND_LABEL: Record<CommandKind, string> = { main: 'Main effort', feint: 'Feint', brace: 'Brace' };
export const COMMAND_BLURB: Record<CommandKind, string> = {
    main: `Mass for a blow at one district: next round your troops fight ${Math.round((MAIN_EFFORT_MULT - 1) * 100)}% harder there. The enemy sees you massing, but cannot tell it from a feint.`,
    feint: 'Make a show of massing at one district. To the enemy it looks exactly like a main effort. If they brace for it, they wasted the order and you know it.',
    brace: `Ready the line at one district you hold: this round your troops fight ${Math.round((BRACE_MULT - 1) * 100)}% harder there. Wasted if the blow lands somewhere else.`,
};

type CommandWar = DistrictWarState & {
    command?: Partial<Record<FormationSide, CommandBudget>>;
    commandOrders?: CommandOrder[];
    massing?: Array<{ side: FormationSide; sector: number }>;
    commandReport?: CommandReport;
};

/** The side's budget for `round`, started fresh if the last one was for an earlier round. */
export function budgetFor(war: DistrictWarState, side: FormationSide, round: number): CommandBudget {
    const w = war as CommandWar;
    const have = w.command?.[side];
    if (have && have.round === round) return have;
    const fresh: CommandBudget = { round, spent: 0 };
    w.command = { ...(w.command ?? {}), [side]: fresh };
    return fresh;
}

/** Points the side still has in `round` (does not start a budget). */
export function pointsLeft(war: DistrictWarState, side: FormationSide, round: number): number {
    const have = (war as CommandWar).command?.[side];
    return pointsOf(war, side) - (have && have.round === round ? have.spent : 0);
}

/** Spends one point; false (and nothing spent) when the side has none left. */
export function spendPoint(war: DistrictWarState, side: FormationSide, round: number): boolean {
    const b = budgetFor(war, side, round);
    if (b.spent >= pointsOf(war, side)) return false;
    b.spent++;
    return true;
}

/**
 * Moving pieces by hand: one point for the whole round. Returns null when the
 * move may go ahead (charging the point the first time), or why it may not.
 */
export function takeCommand(war: DistrictWarState, side: FormationSide, round: number): string | null {
    const b = budgetFor(war, side, round);
    if (b.tookCommand) return null;
    if (b.spent >= pointsOf(war, side)) return 'No command points left this round: your general has the army until the next one.';
    b.spent++;
    b.tookCommand = true;
    return null;
}

export const ordersOf = (war: DistrictWarState, side: FormationSide): CommandOrder[] =>
    ((war as CommandWar).commandOrders ?? []).filter(o => o.side === side);

/** Districts a command order of this kind may name. */
export function commandTargets(surface: PlanetSurface, war: DistrictWarState, side: FormationSide, kind: CommandKind): number[] {
    return surface.sectors
        .filter(s => isPassable(s) && (kind === 'brace' ? controllerOf(war, s.index) === side : controllerOf(war, s.index) !== side))
        .map(s => s.index);
}

/** Why the order cannot be given, or null when it can. */
export function commandBlocked(surface: PlanetSurface, war: DistrictWarState, side: FormationSide, kind: CommandKind, sector: number, round: number): string | null {
    if (!COMMAND_LABEL[kind]) return 'Unknown order.';
    if (pointsLeft(war, side, round) <= 0) return 'No command points left this round.';
    if (!commandTargets(surface, war, side, kind).includes(sector)) {
        return kind === 'brace' ? 'You can only brace a district you hold.' : 'Pick a district the enemy holds.';
    }
    const mine = ordersOf(war, side).filter(o => o.placed === round);
    if (kind === 'main' && mine.some(o => o.kind === 'main')) return 'One main effort a round: the army has one weight to throw.';
    if (mine.some(o => o.sector === sector && (o.kind === 'brace') === (kind === 'brace'))) return 'You already have an order on that district this round.';
    return null;
}

/** Gives the order (the caller has checked commandBlocked) and charges its point. */
export function placeOrder(war: DistrictWarState, side: FormationSide, kind: CommandKind, sector: number, round: number, auto = false): CommandOrder {
    const w = war as CommandWar;
    spendPoint(war, side, round);
    const order: CommandOrder = {
        id: `co-${side[0]}-${round}-${kind}-${sector}`,
        side, kind, sector, placed: round,
        // The blow and the bluff take a round to prepare; a brace is for now.
        active: kind === 'brace' ? round : round + 1,
        ...(auto ? { auto: true } : {}),
    };
    w.commandOrders = [...(w.commandOrders ?? []), order];
    return order;
}

/** Takes back an order given this round and returns its point. False if it is not there to take back. */
export function cancelOrder(war: DistrictWarState, side: FormationSide, orderId: string, round: number): boolean {
    const w = war as CommandWar;
    const order = (w.commandOrders ?? []).find(o => o.id === orderId && o.side === side && o.placed === round);
    if (!order) return false;
    w.commandOrders = (w.commandOrders ?? []).filter(o => o !== order);
    const b = budgetFor(war, side, round);
    b.spent = Math.max(0, b.spent - 1);
    return true;
}

/** Whether the side gave any command order of its own in `round`. */
export const gaveOrders = (war: DistrictWarState, side: FormationSide, round: number): boolean =>
    ordersOf(war, side).some(o => o.placed === round && !o.auto);

/** What the enemy can see of preparations for `round`: where, never which. */
export function massingFor(war: DistrictWarState, round: number): Array<{ side: FormationSide; sector: number }> {
    const seen = new Set<string>();
    const out: Array<{ side: FormationSide; sector: number }> = [];
    for (const o of (war as CommandWar).commandOrders ?? []) {
        if (o.kind === 'brace' || o.active !== round) continue;
        const key = `${o.side}-${o.sector}`;
        if (seen.has(key)) continue;
        seen.add(key);
        out.push({ side: o.side, sector: o.sector });
    }
    return out;
}

/** The strength the orders in effect this cycle lend, as district buffs. */
export function commandBuffs(war: DistrictWarState, cycle: number): DistrictBuff[] {
    const out: DistrictBuff[] = [];
    for (const o of (war as CommandWar).commandOrders ?? []) {
        if (o.active !== cycle || o.kind === 'feint') continue;
        out.push({
            sector: o.sector, side: o.side, cycle,
            mult: o.kind === 'main' ? MAIN_EFFORT_MULT : BRACE_MULT,
            reason: o.kind === 'main' ? 'Main effort' : 'Braced',
        });
    }
    return out;
}

/**
 * After the round: everything is shown, and each side's will moves with how
 * well it read the other. Drops the orders that have now been played.
 */
export function resolveCommand(war: DistrictWarState, cycle: number): { report: CommandReport; will: Record<FormationSide, Array<{ label: string; delta: number }>> } {
    const w = war as CommandWar;
    const played = (w.commandOrders ?? []).filter(o => o.active === cycle);
    const will: Record<FormationSide, Array<{ label: string; delta: number }>> = { attacker: [], defender: [] };
    const foe = (s: FormationSide): FormationSide => (s === 'attacker' ? 'defender' : 'attacker');
    const has = (side: FormationSide, kind: CommandKind, sector: number) => played.some(o => o.side === side && o.kind === kind && o.sector === sector);
    const reveals: CommandReveal[] = played.map(o => {
        if (o.kind === 'main') {
            return { side: o.side, kind: o.kind, sector: o.sector, outcome: has(foe(o.side), 'brace', o.sector) ? 'read' : 'landed' };
        }
        if (o.kind === 'feint') {
            const bit = has(foe(o.side), 'brace', o.sector);
            if (bit) will[o.side].push({ label: 'Feint drew their brace', delta: WILL_BAIT });
            return { side: o.side, kind: o.kind, sector: o.sector, outcome: bit ? 'bit' : 'ignored' };
        }
        // A brace is judged by what it met. The real blow outranks a feint on the same district.
        if (has(foe(o.side), 'main', o.sector)) { will[o.side].push({ label: 'Read the enemy', delta: WILL_READ }); return { side: o.side, kind: o.kind, sector: o.sector, outcome: 'read' }; }
        if (has(foe(o.side), 'feint', o.sector)) { will[o.side].push({ label: 'Took the bait', delta: -WILL_BAITED }); return { side: o.side, kind: o.kind, sector: o.sector, outcome: 'baited' }; }
        return { side: o.side, kind: o.kind, sector: o.sector, outcome: 'idle' };
    });
    w.commandOrders = (w.commandOrders ?? []).filter(o => o.active > cycle);
    const report: CommandReport = { cycle, reveals };
    w.commandReport = report;
    w.massing = massingFor(war, cycle + 1);
    return { report, will };
}

/** How a general of each temperament plays the duel: chances out of 1. */
export interface CommandHabits {
    /** Braces a district the enemy is massing against. */
    brace: number;
    /** Braces a second one, if the enemy shows two. */
    braceTwice: number;
    /** Adds a feint to its main effort. */
    feint: number;
}
export const COMMAND_HABITS: Record<'balanced' | 'aggressive' | 'defensive' | 'logistical', CommandHabits> = {
    balanced: { brace: 0.6, braceTwice: 0.2, feint: 0.4 },
    aggressive: { brace: 0.3, braceTwice: 0, feint: 0.7 },
    defensive: { brace: 1, braceTwice: 0.6, feint: 0.15 },
    logistical: { brace: 0.75, braceTwice: 0.3, feint: 0.3 },
};

/**
 * The general's command orders for a side that gave none this round. Braces
 * (for the round resolving now) against the enemy's visible massing, guessing
 * where it cannot know; then prepares next round's blow where its own pieces
 * are already headed, with a feint beside it by temperament.
 */
export function autoOrders(
    surface: PlanetSurface, war: DistrictWarState, side: FormationSide, round: number,
    habits: CommandHabits, rng: () => number,
): CommandOrder[] {
    const placed: CommandOrder[] = [];
    const give = (kind: CommandKind, sector: number) => {
        if (commandBlocked(surface, war, side, kind, sector, round)) return false;
        placed.push(placeOrder(war, side, kind, sector, round, true));
        return true;
    };
    const pick = <T,>(xs: T[]): T | undefined => (xs.length ? xs[Math.floor(rng() * xs.length)] : undefined);
    const enemy: FormationSide = side === 'attacker' ? 'defender' : 'attacker';

    // Brace: the enemy's preparations for this round are in plain sight; which is real is not.
    const threats = massingFor(war, round).filter(m => m.side === enemy && controllerOf(war, m.sector) === side).map(m => m.sector);
    if (threats.length && rng() < habits.brace) {
        const first = pick(threats)!;
        give('brace', first);
        const rest = threats.filter(s => s !== first);
        if (rest.length && rng() < habits.braceTwice) give('brace', pick(rest)!);
    }

    // Main effort: where the side's own pieces are already going.
    const votes = new Map<number, number>();
    for (const f of war.formations ?? []) {
        if (f.side !== side || f.strength <= 0) continue;
        const dest = f.moveTo ?? (f.path?.length ? f.path[f.path.length - 1] : null);
        if (dest == null || controllerOf(war, dest) === side) continue;
        votes.set(dest, (votes.get(dest) ?? 0) + f.strength);
    }
    const main = [...votes.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
    if (main != null && give('main', main) && rng() < habits.feint) {
        // A feint worth making is somewhere the enemy must take seriously: on the line, not the far side of the world.
        const adj = buildAdjacency(surface);
        const onLine = commandTargets(surface, war, side, 'feint')
            .filter(s => s !== main && adj[s].some(n => controllerOf(war, n) === side));
        const bluff = pick(onLine);
        if (bluff != null) give('feint', bluff);
    }
    return placed;
}
