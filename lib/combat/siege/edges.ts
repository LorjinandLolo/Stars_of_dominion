// lib/combat/siege/edges.ts
//
// What each side's technology changes about a ground battle, as plain numbers
// on the war state (`war.edges`). The worker writes them every tick from what
// each empire has researched (lib/tech/perk-readers.ts); the siege rules read
// them from the board and never from the world, so they stay pure and the
// client's copy of the board answers the same questions the worker's does.
//
// A side with nothing written (a siege from before this existed, natives,
// inmates) fights with the defaults.

import type { DistrictWarState } from './siege-types';
import type { FormationSide } from './formations';

export interface GroundEdge {
    /** Command points a round. */
    points: number;
    /** 0..1: how often this side's scouts read a massing right (already net of the enemy's deception). */
    recon: number;
    /** The first scouting report of a round is free. */
    freeScout: boolean;
    /** A reserve needs no round to form up. */
    quickReserve: boolean;
    /** 0..1: the largest share of the army that may be held in reserve. */
    reserveShare: number;
}

export const BASE_POINTS = 3;
export const BASE_RECON = 0.8;
export const BASE_RESERVE_SHARE = 0.35;

export const DEFAULT_EDGE: GroundEdge = {
    points: BASE_POINTS, recon: BASE_RECON, freeScout: false, quickReserve: false, reserveShare: BASE_RESERVE_SHARE,
};

type EdgeWar = { edges?: Partial<Record<FormationSide, Partial<GroundEdge>>> };

export const edgeOf = (war: DistrictWarState | undefined | null, side: FormationSide): GroundEdge =>
    ({ ...DEFAULT_EDGE, ...((war as EdgeWar | undefined | null)?.edges?.[side] ?? {}) });

/** Writes both sides' edges (only when they changed, so an idle board stays clean). */
export function setEdges(war: DistrictWarState, edges: Record<FormationSide, GroundEdge>): void {
    const w = war as EdgeWar;
    if (JSON.stringify(w.edges ?? null) !== JSON.stringify(edges)) w.edges = edges;
}
