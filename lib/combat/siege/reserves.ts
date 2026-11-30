// lib/combat/siege/reserves.ts
//
// The reserve: men held off the board. A piece standing on quiet ground its
// side holds can be pulled out of the line. It is then nowhere the enemy can
// see or hit; all they know is roughly how large a reserve is waiting. It
// costs the line those men for as long as it waits.
//
// Committing it is the one decision a commander cannot take back. The whole
// formed-up reserve goes in at ONE district, at the start of the next round:
// rested, in order, and fighting RESERVE_SHOCK_MULT harder the round it
// arrives. A piece that has been in reserve once never goes back
// (Formation.reserveSpent), so each army has one such blow in it, and the
// question for both commanders is when and where it falls.
//
//   hold     free, at once. Not from a district under attack, not the last
//            piece on the board, and never more than RESERVE_MAX_SHARE of the
//            army. Can be undone in the round it was given.
//   commit   one command point. Pieces need a full round to form up, so what
//            was pulled out this round stays behind. The target is a district
//            the side holds, or an enemy district next to one (the reserve
//            lands beside it and goes straight in).
//
// A side whose last piece on the board is gone commits its reserve at once,
// with no shock: there is nothing left to hold it for.
//
// Reserve pieces are NOT in war.formations. Everything that counts an army
// (pools, will, survivors when the siege ends) goes through allPieces. Pure.

import type { PlanetSurface } from '../../planet-surface/types';
import type { DistrictWarState } from './siege-types';
import type { Formation, FormationSide } from './formations';
import { musterDistrict } from './formations';
import { buildAdjacency, controllerOf, isPassable } from './district-front';
import type { DistrictBuff } from './moments';
import { massingFor, ordersOf, pointsLeft, spendPoint, budgetFor } from './command-orders';
import { BASE_RESERVE_SHARE, edgeOf } from './edges';

export interface ReservePiece extends Formation {
    /** The round it was pulled out in; it can be committed from the next. */
    heldRound: number;
    /** The district it left, for taking the order back. */
    heldFrom: number;
}

export interface ReserveCommit {
    sector: number;
    /** The round it lands at the start of. */
    round: number;
    auto?: boolean;
}

/** A reserve that came in last round, as both sides saw it. */
export interface ReserveLanding {
    side: FormationSide;
    /** Where it was sent. */
    sector: number;
    /** Where it formed up (differs from `sector` when it was sent at an enemy district). */
    at: number;
    men: number;
    cycle: number;
    forced?: boolean;
}

/** The largest reserve before research (edges.ts); a side's own cap is `edgeOf(war, side).reserveShare`. */
export const RESERVE_MAX_SHARE = BASE_RESERVE_SHARE;
export const RESERVE_SHOCK_MULT = 1.2;
/** Will a side gains the round its reserve goes in. */
export const WILL_RESERVE_IN = 3;

type ReserveWar = DistrictWarState & {
    reserve?: ReservePiece[];
    reserveCommit?: Partial<Record<FormationSide, ReserveCommit>>;
    reserveLanded?: ReserveLanding[];
    reserveAuto?: Partial<Record<FormationSide, boolean>>;
};

export const reserveOf = (war: DistrictWarState | undefined, side?: FormationSide): ReservePiece[] =>
    ((war as ReserveWar | undefined)?.reserve ?? []).filter(f => f.strength > 0 && (!side || f.side === side));

export const reserveMen = (war: DistrictWarState | undefined, side: FormationSide): number =>
    reserveOf(war, side).reduce((s, f) => s + f.strength, 0);

/** Every piece an army has: on the board and held back. */
export const allPieces = (war: DistrictWarState | undefined): Formation[] =>
    [...((war?.formations ?? []) as Formation[]), ...reserveOf(war)];

const boardMen = (war: DistrictWarState, side: FormationSide): number =>
    (war.formations ?? []).reduce((s, f) => s + (f.side === side && f.strength > 0 ? f.strength : 0), 0);

/** The reserve as the enemy knows it: a word, never a number. */
export type ReserveWord = 'none' | 'small' | 'sizeable' | 'strong';
export function reserveWord(war: DistrictWarState, side: FormationSide): ReserveWord {
    const held = reserveMen(war, side);
    if (held <= 0) return 'none';
    const share = held / Math.max(1, held + boardMen(war, side));
    return share < 0.1 ? 'small' : share < 0.25 ? 'sizeable' : 'strong';
}

/** Why the piece cannot be pulled into reserve, or null when it can. */
export function holdBlocked(war: DistrictWarState, side: FormationSide, formationId: string): string | null {
    const piece = (war.formations ?? []).find(f => f.id === formationId && f.strength > 0);
    if (!piece || piece.side !== side) return 'That is not one of your formations on the board.';
    if (piece.reserveSpent) return 'It has been in reserve once already: a committed reserve does not come back out.';
    if (piece.encircled) return 'It is cut off: there is no way out of the line.';
    if (piece.redeploying) return 'It is on the move.';
    if (controllerOf(war, piece.sectorIndex) !== side) return 'Only from a district you hold.';
    if ((war.formations ?? []).some(f => f.side !== side && f.strength > 0 && f.sectorIndex === piece.sectorIndex)) {
        return 'It is in contact with the enemy: it cannot be pulled out under fire.';
    }
    const onBoard = boardMen(war, side);
    if (onBoard - piece.strength <= 0) return 'Someone has to hold the line: you cannot put your last piece in reserve.';
    const held = reserveMen(war, side);
    const cap = edgeOf(war, side).reserveShare;
    if (held + piece.strength > cap * (onBoard + held)) {
        return `A reserve can be at most ${Math.round(cap * 100)}% of the army.`;
    }
    return null;
}

/** The smallest body of men worth holding back as a piece of its own. */
export const MIN_DETACHMENT = 100;

/** Splits `men` off a piece as a new piece standing beside it. Null when too few to matter. */
export function detach(war: DistrictWarState, piece: Formation, men: number): Formation | null {
    if (men < MIN_DETACHMENT || piece.strength - men < MIN_DETACHMENT) return null;
    const share = men / piece.strength;
    const part: Formation = {
        ...piece, id: `${piece.id}-r`, strength: men,
        maxStrength: piece.maxStrength != null ? piece.maxStrength * share : undefined,
        moveTo: null, path: undefined, planId: null, playerHeld: false,
    };
    if (piece.maxStrength != null) piece.maxStrength -= part.maxStrength ?? 0;
    piece.strength -= men;
    (war.formations ??= []).push(part);
    return part;
}

/** Pulls the piece off the board (the caller has checked holdBlocked). */
export function hold(war: DistrictWarState, side: FormationSide, formationId: string, round: number): ReservePiece | null {
    const w = war as ReserveWar;
    const piece = (war.formations ?? []).find(f => f.id === formationId && f.side === side);
    if (!piece) return null;
    war.formations = (war.formations ?? []).filter(f => f !== piece);
    const held: ReservePiece = {
        ...piece, heldRound: round, heldFrom: piece.sectorIndex,
        moveTo: null, path: undefined, planId: null, playerHeld: false,
    };
    w.reserve = [...(w.reserve ?? []), held];
    return held;
}

/** Puts a piece pulled out this round back where it stood. Null when done, or why not. */
export function unhold(war: DistrictWarState, side: FormationSide, formationId: string, round: number): string | null {
    const w = war as ReserveWar;
    const piece = (w.reserve ?? []).find(f => f.id === formationId && f.side === side);
    if (!piece) return 'That formation is not in your reserve.';
    if (piece.heldRound !== round) return 'It has formed up with the reserve: the only way back to the line is to commit it.';
    if (controllerOf(war, piece.heldFrom) !== side) return 'The district it left is no longer yours.';
    w.reserve = (w.reserve ?? []).filter(f => f !== piece);
    const { heldRound: _r, heldFrom, ...back } = piece;
    (war.formations ??= []).push({ ...back, sectorIndex: heldFrom });
    return null;
}

/** The pieces that would go in if the reserve were committed for `round`. */
export const formedUp = (war: DistrictWarState, side: FormationSide, round: number): ReservePiece[] =>
    reserveOf(war, side).filter(f => f.heldRound < round || edgeOf(war, side).quickReserve);

export const commitOf = (war: DistrictWarState, side: FormationSide): ReserveCommit | undefined =>
    (war as ReserveWar).reserveCommit?.[side];

/** Districts the reserve can be sent at: ground the side holds, and enemy ground next to it. */
export function commitTargets(surface: PlanetSurface, war: DistrictWarState, side: FormationSide): number[] {
    const adj = buildAdjacency(surface);
    return surface.sectors
        .filter(s => isPassable(s) && (controllerOf(war, s.index) === side || adj[s.index].some(n => isPassable(surface.sectors[n]) && controllerOf(war, n) === side)))
        .map(s => s.index);
}

/** Why the reserve cannot be committed there, or null when it can. */
export function commitBlocked(surface: PlanetSurface, war: DistrictWarState, side: FormationSide, sector: number, round: number): string | null {
    if (!reserveOf(war, side).length) return 'You are holding nothing in reserve.';
    if (!formedUp(war, side, round).length) return 'The reserve needs a round to form up: commit it next round.';
    if (commitOf(war, side)?.round === round) return 'The reserve already has its orders this round. Take them back first.';
    if (pointsLeft(war, side, round) <= 0) return 'No command points left this round.';
    if (!commitTargets(surface, war, side).includes(sector)) return 'Send it to a district you hold, or an enemy district next to one.';
    return null;
}

/** Orders the reserve in (the caller has checked commitBlocked) and charges the point. */
export function orderCommit(war: DistrictWarState, side: FormationSide, sector: number, round: number, auto = false): ReserveCommit {
    const w = war as ReserveWar;
    if (!auto) spendPoint(war, side, round);
    const commit: ReserveCommit = { sector, round, ...(auto ? { auto: true } : {}) };
    w.reserveCommit = { ...(w.reserveCommit ?? {}), [side]: commit };
    return commit;
}

/** Takes back a commit given this round and returns its point. */
export function cancelCommit(war: DistrictWarState, side: FormationSide, round: number): boolean {
    const w = war as ReserveWar;
    const commit = w.reserveCommit?.[side];
    if (!commit || commit.round !== round || commit.auto) return false;
    const { [side]: _gone, ...rest } = w.reserveCommit ?? {};
    w.reserveCommit = rest;
    const b = budgetFor(war, side, round);
    b.spent = Math.max(0, b.spent - 1);
    return true;
}

/**
 * Start of a round: reserves ordered in for it come onto the board, and a side
 * with nobody left on the board throws in whatever it was holding. Returns
 * what landed and the shock it fights with this round.
 */
export function landReserves(surface: PlanetSurface, war: DistrictWarState, cycle: number): { landed: ReserveLanding[]; buffs: DistrictBuff[] } {
    const w = war as ReserveWar;
    const adj = buildAdjacency(surface);
    const landed: ReserveLanding[] = [];
    const buffs: DistrictBuff[] = [];
    for (const side of ['attacker', 'defender'] as const) {
        const commit = w.reserveCommit?.[side];
        const forced = boardMen(war, side) <= 0 && reserveOf(war, side).length > 0;
        if (!forced && !(commit && commit.round <= cycle)) continue;
        const going = forced ? reserveOf(war, side) : formedUp(war, side, cycle);
        if (commit && commit.round <= cycle) {
            const { [side]: _done, ...rest } = w.reserveCommit ?? {};
            w.reserveCommit = rest;
        }
        if (!going.length) continue;

        // Where it forms up, and where it goes from there.
        let at: number | null = null;
        let target: number | null = null;
        const want = !forced && commit ? commit.sector : null;
        if (want != null && isPassable(surface.sectors[want])) {
            if (controllerOf(war, want) === side) { at = want; target = want; }
            else {
                // Beside the enemy district it was sent at: the held neighbour with the most friends already there.
                const beside = adj[want]
                    .filter(n => isPassable(surface.sectors[n]) && controllerOf(war, n) === side)
                    .map(n => ({ n, men: (war.formations ?? []).reduce((s, f) => s + (f.side === side && f.sectorIndex === n ? f.strength : 0), 0) }))
                    .sort((a, b) => b.men - a.men)[0];
                if (beside) { at = beside.n; target = want; }
            }
        }
        // The ground it was meant for is gone: it comes in where reinforcements do.
        if (at == null) { at = musterDistrict(surface, war, side); target = at; }
        if (at == null || target == null) continue; // nowhere left to stand; it waits

        const ids = new Set(going.map(f => f.id));
        w.reserve = (w.reserve ?? []).filter(f => !ids.has(f.id));
        let men = 0;
        for (const piece of going) {
            const { heldRound: _r, heldFrom: _f, ...back } = piece;
            (war.formations ??= []).push({
                ...back, sectorIndex: at, moveTo: target !== at ? target : null,
                organization: 100, supply: 100, encircled: false, starvedCycles: 0, reserveSpent: true,
            });
            men += piece.strength;
        }
        landed.push({ side, sector: target, at, men: Math.round(men), cycle, ...(forced ? { forced: true } : {}) });
        if (!forced) {
            for (const sector of new Set([at, target])) {
                buffs.push({ sector, side, cycle, mult: RESERVE_SHOCK_MULT, reason: 'Fresh reserve' });
            }
        }
    }
    w.reserveLanded = landed;
    return { landed, buffs };
}

/** How a general of each temperament keeps and spends a reserve. */
export interface ReserveHabits {
    /** Share of the army it pulls out at the start. */
    share: number;
    /** Commits when its side's will falls below this share of its maximum. */
    commitBelow: number;
    /** Commits anyway after holding this many rounds. */
    patience: number;
}
export const RESERVE_HABITS: Record<'balanced' | 'aggressive' | 'defensive' | 'logistical', ReserveHabits> = {
    balanced: { share: 0.15, commitBelow: 0.6, patience: 6 },
    aggressive: { share: 0, commitBelow: 1, patience: 0 },
    defensive: { share: 0.25, commitBelow: 0.5, patience: 10 },
    logistical: { share: 0.2, commitBelow: 0.6, patience: 8 },
};

/**
 * The general's reserve, for a side nobody is commanding by hand. Once, early,
 * it pulls its quietest pieces out of the line; later it sends them in where
 * the enemy is massing or the front is widest, when the army's will is going,
 * or when it has waited long enough. Reads only what its side can see:
 * the control map and the enemy's visible massing.
 */
export function autoReserve(
    surface: PlanetSurface, war: DistrictWarState, side: FormationSide, round: number,
    habits: ReserveHabits, willRatio: number,
): { held: number; commit: ReserveCommit | null } {
    const w = war as ReserveWar;
    const adj = buildAdjacency(surface);
    const enemyNear = (s: number) => adj[s].filter(n => isPassable(surface.sectors[n]) && controllerOf(war, n) !== side).length;
    const strong = new Set((war.strongpoints ?? []).filter(p => p.active && p.holder === side).map(p => p.sectorIndex));
    let held = 0;

    // Only a defender's general sets one aside unasked: an invader's puts everything
    // ashore, and holding men back from a landing is the player's call to make.
    if (!w.reserveAuto?.[side] && side === 'defender') {
        w.reserveAuto = { ...(w.reserveAuto ?? {}), [side]: true };
        const total = boardMen(war, side) + reserveMen(war, side);
        const quiet = (war.formations ?? [])
            .filter(f => f.side === side && f.strength > 0 && enemyNear(f.sectorIndex) === 0)
            // Never strip a strongpoint of its only garrison.
            .filter(f => !strong.has(f.sectorIndex) || (war.formations ?? []).some(o => o !== f && o.side === side && o.strength > 0 && o.sectorIndex === f.sectorIndex))
            .sort((a, b) => b.strength - a.strength);
        for (const f of quiet) {
            if (reserveMen(war, side) + f.strength > habits.share * total) continue;
            if (holdBlocked(war, side, f.id)) continue;
            hold(war, side, f.id, round);
            held += f.strength;
        }
        // Every quiet piece is too big to spare whole: a detachment from the largest.
        const want = Math.floor(habits.share * total);
        if (held <= 0 && want >= MIN_DETACHMENT && quiet[0]) {
            const part = detach(war, quiet[0], Math.min(want, Math.floor(quiet[0].strength / 2)));
            if (part && !holdBlocked(war, side, part.id)) {
                hold(war, side, part.id, round);
                held += part.strength;
            }
        }
    }

    const ready = formedUp(war, side, round);
    if (!ready.length || commitOf(war, side)) return { held, commit: null };
    const enemy: FormationSide = side === 'attacker' ? 'defender' : 'attacker';
    const threatened = massingFor(war, round).filter(m => m.side === enemy && controllerOf(war, m.sector) === side).map(m => m.sector);
    const waited = round - Math.min(...ready.map(f => f.heldRound));
    // A reserve thrown in the moment it has formed up was never a reserve.
    const pressed = waited >= 2 && threatened.some(s => strong.has(s));
    if (!(willRatio < habits.commitBelow || waited >= habits.patience || pressed)) return { held, commit: null };

    const targets = new Set(commitTargets(surface, war, side));
    // Its own blow landing this round, if it is next to ground it holds.
    const blow = ordersOf(war, side).find(o => o.kind === 'main' && o.active === round && targets.has(o.sector))?.sector;
    const front = surface.sectors
        .filter(s => isPassable(s) && controllerOf(war, s.index) === side && enemyNear(s.index) > 0)
        .sort((a, b) => (Number(strong.has(b.index)) - Number(strong.has(a.index))) || (enemyNear(b.index) - enemyNear(a.index)))[0]?.index;
    const sector = threatened.find(s => strong.has(s)) ?? (side === 'attacker' ? blow : undefined) ?? threatened[0] ?? front;
    if (sector == null || !targets.has(sector)) return { held, commit: null };
    return { held, commit: orderCommit(war, side, sector, round, true) };
}
