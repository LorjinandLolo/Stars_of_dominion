// lib/combat/siege/recon.ts
//
// Reconnaissance: one command point buys a look at one district, anywhere on
// the world, this round. Scouts come back with:
//
//   men      how many of the enemy are there, counted properly (no fog estimate).
//   massing  if the enemy is visibly massing there: whether it looks like the
//            real blow or a show. Right RECON_RELIABILITY of the time. A feint
//            is built to fool exactly this, so it is a reading, never proof.
//   braced   whether the enemy line there stands ready, as of the moment the
//            scouts looked. A brace ordered afterwards is not in the report.
//   reserve  whether the enemy's reserve has orders for that district.
//
// The point spent on a look is a point not spent on a brace or a blow: that is
// the price of knowing. One look a district a round. Findings are the scouting
// side's own business (ground-fog.ts). Pure.

import type { PlanetSurface } from '../../planet-surface/types';
import type { DistrictWarState } from './siege-types';
import type { FormationSide } from './formations';
import { isPassable } from './district-front';
import { pointsLeft, spendPoint } from './command-orders';
import { commitOf } from './reserves';
import { BASE_RECON, edgeOf } from './edges';

/** How often scouts read a massing right before research; a side's own figure is `edgeOf(war, side).recon`. */
export const RECON_RELIABILITY = BASE_RECON;

/** Whether the side's next look this round costs nothing (lib/tech/perks.ts: the first one, with the right doctrine). */
export const scoutIsFree = (war: DistrictWarState, side: FormationSide, round: number): boolean =>
    edgeOf(war, side).freeScout && !findingsOf(war, side, round).length;
const MEN_STEP = 10;

export interface ReconFinding {
    side: FormationSide;
    sector: number;
    round: number;
    men: number;
    massing?: 'real' | 'show';
    braced: boolean;
    reserveInbound: boolean;
}

type ReconWar = DistrictWarState & { recon?: ReconFinding[] };

export const findingsOf = (war: DistrictWarState, side: FormationSide, round?: number): ReconFinding[] =>
    ((war as ReconWar).recon ?? []).filter(f => f.side === side && (round == null || f.round === round));

/** Why the look cannot be taken, or null when it can. */
export function reconBlocked(surface: PlanetSurface, war: DistrictWarState, side: FormationSide, sector: number, round: number): string | null {
    const sec = surface.sectors[sector];
    if (!sec || !isPassable(sec)) return 'There is nothing there to scout.';
    if (!scoutIsFree(war, side, round) && pointsLeft(war, side, round) <= 0) return 'No command points left this round.';
    if (findingsOf(war, side, round).some(f => f.sector === sector)) return 'Your scouts have already reported on that district this round.';
    return null;
}

function hash(s: string): number {
    let h = 2166136261;
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
    return (h >>> 0) / 4294967295;
}

/**
 * Takes the look (the caller has checked reconBlocked) and charges its point.
 * `seed` is anything stable for the siege that the client never sees whole
 * (the worker passes the siege's start tick and tick count).
 */
export function scout(war: DistrictWarState, side: FormationSide, sector: number, round: number, seed: string): ReconFinding {
    const w = war as ReconWar;
    if (!scoutIsFree(war, side, round)) spendPoint(war, side, round);
    const enemy: FormationSide = side === 'attacker' ? 'defender' : 'attacker';
    const men = (war.formations ?? []).reduce((s, f) => s + (f.side === enemy && f.strength > 0 && f.sectorIndex === sector ? f.strength : 0), 0);
    const prep = (war.commandOrders ?? []).filter(o => o.side === enemy && o.sector === sector && o.active === round);
    const shows = prep.filter(o => o.kind !== 'brace');
    let massing: ReconFinding['massing'];
    if (shows.length) {
        const truth: 'real' | 'show' = shows.some(o => o.kind === 'main') ? 'real' : 'show';
        const right = hash(`${seed}:${round}:${side}:${sector}`) < edgeOf(war, side).recon;
        massing = right ? truth : (truth === 'real' ? 'show' : 'real');
    }
    const finding: ReconFinding = {
        side, sector, round,
        men: Math.round(men / MEN_STEP) * MEN_STEP,
        ...(massing ? { massing } : {}),
        braced: prep.some(o => o.kind === 'brace'),
        reserveInbound: commitOf(war, enemy)?.sector === sector,
    };
    w.recon = [...(w.recon ?? []), finding];
    return finding;
}

/** After a round resolves: reports older than the round just played are dropped. */
export function pruneRecon(war: DistrictWarState, cycle: number): void {
    const w = war as ReconWar;
    if (w.recon?.length) w.recon = w.recon.filter(f => f.round >= cycle);
}

/** A finding as one line for the commander. */
export function findingText(f: ReconFinding): string {
    const parts = [f.men > 0 ? `about ${f.men} men` : 'nobody there'];
    if (f.massing) parts.push(f.massing === 'real' ? 'the massing looks REAL' : 'the massing looks like a SHOW');
    if (f.braced) parts.push('the line is braced');
    if (f.reserveInbound) parts.push('their reserve is coming in here');
    return `D${f.sector}: ${parts.join(', ')}.`;
}
