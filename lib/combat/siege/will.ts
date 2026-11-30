// lib/combat/siege/will.ts
//
// Will to fight: what ends a planetary battle. Killing the last man or holding
// the capital district still wins a world, but most battles end sooner, when
// one army has had enough: the garrison capitulates, or the invasion breaks
// and falls back to its ships.
//
// Will is why battles differ in length without a mode switch. A defender's
// staying power is what they BUILT and who commands it: fortification, the
// strongpoints still standing, capital rank, a player (or their general) at
// the head. A pirate den or a neglected colony starts with little and breaks
// in a handful of rounds; a fortified capital starts with a great deal, gets
// some of it back every round the orbit lets supply through, and has to be
// blockaded, bombarded and taken apart before an assault can break it.
//
// It also makes attacking a gamble. Every repulsed assault costs the attacker
// will, and every round of fighting tires both sides, so throwing men at a
// fresh fortress line breaks the invader before the defender.
//
// Separate from army morale (army-morale.ts), which is a 0..100 strength
// multiplier. Pure: the worker feeds one WillCycle per side per resolved round.

import type { StrongpointKind } from './strongpoints';

export type WillSide = 'attacker' | 'defender';

export interface SideWill {
    /** What is left. At zero the side breaks. */
    value: number;
    /** Staying power: what the side started with, and the cap on recovery. */
    max: number;
}

export interface SiegeWill {
    attacker: SideWill;
    defender: SideWill;
}

/** Who leads the side. */
export type Commander = 'player' | 'empire_ai' | 'irregulars';

export interface DefenceProfile {
    /** 0..3: the garrison's fortification level. */
    fortificationLevel: number;
    /** Kinds of the active strongpoints the defender holds as the battle opens. */
    strongpoints: StrongpointKind[];
    /** Seat of government, a sector capital, or neither (lib/government/capitals.ts). */
    capitalRank: 'seat' | 'sector' | null;
    commander: Commander;
    /** The world's rung on the development ladder (lib/development/ladder.ts); absent counts as none. */
    development?: number;
    /** Will the defender's own research adds (lib/tech/perks.ts). */
    resolve?: number;
}

import { rung } from '../../development/ladder';

export const ATTACKER_WILL = 100;
export const DEFENDER_BASE_WILL = 50;
export const WILL_PER_FORTIFICATION = 12;
/** What each standing strongpoint adds to the defender's staying power (and costs when it falls). */
export const STRONGPOINT_WILL: Record<StrongpointKind, number> = {
    fortress: 14,
    shield: 12,
    hall: 10,
    capital: 8,
    barracks: 6,
    bunker: 5,
    orbital_defense: 5,
    airbase: 4,
    chokepoint: 2,
};
/** Chokepoints are terrain, and a world can have a dozen: they stop adding up here. */
export const CHOKEPOINT_WILL_CAP = 8;
export const CAPITAL_RANK_WILL = { seat: 30, sector: 18 } as const;
export const COMMANDER_WILL: Record<Commander, number> = { player: 10, empire_ai: 0, irregulars: -25 };
export const MIN_DEFENDER_WILL = 20;

/** The defender's staying power as the battle opens. */
export function defenderStayingPower(p: DefenceProfile): number {
    let will = DEFENDER_BASE_WILL + Math.max(0, p.fortificationLevel) * WILL_PER_FORTIFICATION;
    let chokepoints = 0;
    for (const kind of p.strongpoints) {
        if (kind === 'chokepoint') chokepoints += STRONGPOINT_WILL.chokepoint;
        else will += STRONGPOINT_WILL[kind] ?? 0;
    }
    will += Math.min(CHOKEPOINT_WILL_CAP, chokepoints);
    if (p.capitalRank) will += CAPITAL_RANK_WILL[p.capitalRank];
    will += COMMANDER_WILL[p.commander];
    // A city does not fall the way a garrison post does: there is always another block.
    will += rung(p.development ?? 0).will;
    will += p.resolve ?? 0;
    return Math.max(MIN_DEFENDER_WILL, Math.round(will));
}

export function openingWill(p: DefenceProfile): SiegeWill {
    const d = defenderStayingPower(p);
    return { attacker: { value: ATTACKER_WILL, max: ATTACKER_WILL }, defender: { value: d, max: d } };
}

/** What a side went through in one resolved round. */
export interface WillCycle {
    side: WillSide;
    /** 0..1: share of the side's men killed or captured this round. */
    lossShare: number;
    /** 0..1: the side's men now, as a share of the most it has had on this world. */
    remainingShare: number;
    /** Districts the side took / lost. */
    captured: number;
    lost: number;
    /** Attacks the side made that were thrown back. */
    repulsed: number;
    /** Enemy attacks the side threw back: a line that holds believes in itself. */
    stoodFirm: number;
    /** Strongpoints the side lost this round (the defender's works falling; the attacker's prizes retaken). */
    strongpointsLost: StrongpointKind[];
    /** Strongpoints the side took this round. */
    strongpointsTaken: StrongpointKind[];
    /** 0..1: share of the side's formations cut off from supply. */
    encircledShare: number;
    /** Supply reaches the side: the invader holds the orbit; the defender is not blockaded. */
    supplied: boolean;
    /** The enemy stands in the capital district (defender only). */
    capitalOccupied: boolean;
    /** Whether anything was fought this round. */
    fought: boolean;
}

export const WILL_PER_LOSS_SHARE = 25;
/**
 * An army bled below this share of its strength loses heart every round it
 * stays. A garrison in its own works, with nowhere to go, stands far more of it
 * than an invader with ships overhead.
 */
export const WILL_BLED_BELOW: Record<WillSide, number> = { attacker: 0.5, defender: 0.25 };
export const WILL_BLED = 12;
export const WILL_PER_DISTRICT_LOST = 1;
export const WILL_PER_DISTRICT_TAKEN = 1;
/** Walking into empty districts is not a victory: the lift from ground taken stops here each round. */
export const WILL_GROUND_TAKEN_CAP = 2;
export const WILL_PER_REPULSE = 2;
export const WILL_PER_STAND = 1.5;
export const WILL_ENCIRCLED = 5;
export const WILL_UNSUPPLIED = 1.5;
export const WILL_CAPITAL_OCCUPIED = 5;
/** Fighting is tiring whoever wins the round. */
export const WILL_EXHAUSTION = 0.5;
/** Losing a strongpoint costs this share of what it was worth; the rest was spent holding it. */
export const WILL_STRONGPOINT_LOST_SHARE = 0.5;
/** Taking one lifts the side that took it by this share of its worth. */
export const WILL_STRONGPOINT_TAKEN_SHARE = 0.25;
/** Regained in a round with supply coming in: a quiet one, and a fighting one. */
export const WILL_REST = 2;
export const WILL_RESUPPLY = 0.5;

/** How a round moved a side's will, itemised so the HUD can say why. */
export function willChange(cycle: WillCycle): { delta: number; reasons: Array<{ label: string; delta: number }> } {
    const reasons: Array<{ label: string; delta: number }> = [];
    const add = (label: string, delta: number) => { if (Math.abs(delta) >= 0.05) reasons.push({ label, delta }); };
    add('Losses', -Math.min(1, Math.max(0, cycle.lossShare)) * WILL_PER_LOSS_SHARE);
    add('Army bled white', -Math.max(0, WILL_BLED_BELOW[cycle.side] - Math.min(1, Math.max(0, cycle.remainingShare))) * WILL_BLED);
    add('Ground lost', -cycle.lost * WILL_PER_DISTRICT_LOST);
    add('Ground taken', Math.min(WILL_GROUND_TAKEN_CAP, cycle.captured * WILL_PER_DISTRICT_TAKEN));
    add('Attacks thrown back', -cycle.repulsed * WILL_PER_REPULSE);
    add('Held the line', cycle.stoodFirm * WILL_PER_STAND);
    add('Strongpoints lost', -cycle.strongpointsLost.reduce((s, k) => s + (STRONGPOINT_WILL[k] ?? 0), 0) * WILL_STRONGPOINT_LOST_SHARE);
    add('Strongpoints taken', cycle.strongpointsTaken.reduce((s, k) => s + (STRONGPOINT_WILL[k] ?? 0), 0) * WILL_STRONGPOINT_TAKEN_SHARE);
    add('Cut off', -Math.min(1, Math.max(0, cycle.encircledShare)) * WILL_ENCIRCLED);
    if (!cycle.supplied) add('No supply', -WILL_UNSUPPLIED);
    if (cycle.capitalOccupied) add('Enemy in the capital', -WILL_CAPITAL_OCCUPIED);
    if (cycle.fought) add('Exhaustion', -WILL_EXHAUSTION);
    if (cycle.supplied) add(cycle.fought ? 'Resupply' : 'Rest', cycle.fought ? WILL_RESUPPLY : WILL_REST);
    return { delta: reasons.reduce((s, r) => s + r.delta, 0), reasons };
}

/** The side's will after a round. */
export function nextWill(current: SideWill, cycle: WillCycle): SideWill {
    const { delta } = willChange(cycle);
    return { max: current.max, value: Math.max(0, Math.min(current.max, current.value + delta)) };
}

export const isBroken = (will: SideWill | undefined): boolean => !!will && will.value <= 0;

/** Will in words, for the side that only sees the enemy through fog. */
export function willWord(will: SideWill | undefined): string {
    if (!will) return 'unknown';
    const share = will.max > 0 ? will.value / will.max : 0;
    if (will.value <= 0) return 'broken';
    if (share > 0.75) return 'resolute';
    if (share > 0.5) return 'steady';
    if (share > 0.25) return 'shaken';
    return 'wavering';
}

/** What an invader should expect from a defence this strong, before committing. */
export function expectedFight(stayingPower: number): { label: string; detail: string } {
    if (stayingPower <= 50) return { label: 'Lightly held', detail: 'Should break in a handful of rounds.' };
    if (stayingPower <= 85) return { label: 'Garrisoned', detail: 'A hard evening: expect a dozen rounds or more.' };
    if (stayingPower <= 125) return { label: 'Fortified', detail: 'Blockade it and take its strongpoints before you assault.' };
    return { label: 'Fortress world', detail: 'A siege of days. Assaulting it fresh will break your army first.' };
}
