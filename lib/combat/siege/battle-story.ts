// lib/combat/siege/battle-story.ts
//
// The battle told back. While a planetary battle runs, the worker writes one
// line a round into planet.battleLog: the men, the ground, each side's will,
// what fell, what the duel showed, where a reserve went in. When the battle is
// over (however it ended) the log is turned into a story and left on the
// planet as planet.lastBattle: how it opened, the rounds it turned on, who
// read whom, where the line broke, and one sentence on WHY it was won.
//
// The story is public: once a battle is over, both sides (and anyone who can
// see the world) may know how it went. Nothing in the log is a live secret;
// every order in it has already been played and shown.
//
// Text is third person with empire names, so the same beats read correctly to
// either side and to the chronicle. Pure.

import type { CommandReveal } from './command-orders';
import type { ReserveLanding } from './reserves';

type Side = 'attacker' | 'defender';
const SIDES: Side[] = ['attacker', 'defender'];
const foe = (s: Side): Side => (s === 'attacker' ? 'defender' : 'attacker');

/** One resolved round, as the worker logs it. Pairs are [attacker, defender]. */
export interface StoryRound {
    c: number;
    men: [number, number];
    lost: [number, number];
    /** Districts each side holds. */
    held: [number, number];
    /** Will to fight, 0-100 of each side's maximum. */
    will: [number, number];
    /** Districts the invader took / the defender took back. */
    took: number[];
    back: number[];
    reveals: CommandReveal[];
    reserve: ReserveLanding[];
    /** Strongpoints that changed hands. */
    points: Array<{ kind: string; sector: number; holder: Side }>;
    /** Whether each side's men were being fed (a blockade alone is not hunger: the stores last a while). */
    fed: [boolean, boolean];
}

export interface BattleLog {
    startedAt: number;
    attackerId: string;
    defenderId: string;
    rounds: StoryRound[];
}

export type StoryEnding = 'capitulated' | 'stormed' | 'broke' | 'destroyed' | 'withdrew';

export interface StoryBeat {
    round: number;
    /** Whose moment it was; absent for a beat about the battle as a whole. */
    side?: Side;
    kind: 'opening' | 'ground' | 'strongpoint' | 'read' | 'bait' | 'blow' | 'reserve' | 'blood' | 'will' | 'hunger' | 'ending';
    text: string;
}

export interface DuelTally {
    /** Braced the enemy's real blow. */
    reads: number;
    /** Feints of its own that drew a brace. */
    baits: number;
    /** Braced a feint. */
    fooled: number;
    /** Main efforts that fell on an unbraced district. */
    landed: number;
}

export interface BattleStory {
    id: string;
    planetId: string;
    planetName: string;
    attackerId: string;
    defenderId: string;
    names: Record<Side, string>;
    winner: Side;
    ending: StoryEnding;
    rounds: number;
    startedAt: number;
    endedAt: number;
    men: Record<Side, { start: number; end: number; lost: number }>;
    duel: Record<Side, DuelTally>;
    /** The one-sentence reason it went the way it did. */
    verdict: string;
    beats: StoryBeat[];
    /** For the chart: each round's will (0-100) and the invader's share of the ground (0-100). */
    curve: Array<{ c: number; a: number; d: number; ground: number }>;
}

export const MAX_LOG_ROUNDS = 240;
const MAX_BEATS = 14;
const MAX_CURVE = 80;

/** Appends a round to the log, keeping it bounded. */
export function logRound(log: BattleLog, round: StoryRound): void {
    log.rounds.push(round);
    if (log.rounds.length > MAX_LOG_ROUNDS) log.rounds.splice(1, log.rounds.length - MAX_LOG_ROUNDS); // keep the opening
}

const POINT_LABEL: Record<string, string> = {
    capital: 'the capital district', chokepoint: 'the mountain pass', shield: 'the shield generator',
    barracks: 'the barracks', airbase: 'the airbase', orbital_defense: 'the orbital defence platform',
    hall: 'the Hall of Triumphs', fortress: 'the fortress', bunker: 'the munitions bunker',
};
const n = (x: number) => Math.round(x).toLocaleString('en-US');
const ix = (s: Side) => (s === 'attacker' ? 0 : 1);
const districts = (xs: number[]) => xs.length === 1 ? `district ${xs[0]}` : `${xs.length} districts`;

export function duelTally(rounds: StoryRound[]): Record<Side, DuelTally> {
    const t: Record<Side, DuelTally> = {
        attacker: { reads: 0, baits: 0, fooled: 0, landed: 0 },
        defender: { reads: 0, baits: 0, fooled: 0, landed: 0 },
    };
    for (const r of rounds) for (const v of r.reveals) {
        if (v.kind === 'brace' && v.outcome === 'read') t[v.side].reads++;
        if (v.kind === 'brace' && v.outcome === 'baited') t[v.side].fooled++;
        if (v.kind === 'feint' && v.outcome === 'bit') t[v.side].baits++;
        if (v.kind === 'main' && v.outcome === 'landed') t[v.side].landed++;
    }
    return t;
}

/** How well a side played the duel, as one number: reads and baits for, being fooled against. */
export const duelScore = (t: DuelTally): number => t.reads + t.baits - t.fooled;

/**
 * Why it ended as it did, from what the log shows. `winner` is decided by the
 * caller (who holds the world now); the ending is read off the last round.
 */
export function endingOf(log: BattleLog, winner: Side): StoryEnding {
    const last = log.rounds[log.rounds.length - 1];
    if (!last) return winner === 'attacker' ? 'stormed' : 'withdrew';
    if (winner === 'attacker') return last.will[1] <= 0 ? 'capitulated' : 'stormed';
    if (last.will[0] <= 0) return 'broke';
    return last.men[0] <= 0 ? 'destroyed' : 'withdrew';
}

interface Scored extends StoryBeat { weight: number }

/** Turns a finished battle's log into its story. */
export function buildStory(
    log: BattleLog,
    meta: { planetId: string; planetName: string; names: Record<Side, string>; winner: Side; endedAt: number },
): BattleStory {
    const { names, winner } = meta;
    const rounds = log.rounds;
    const first = rounds[0];
    const last = rounds[rounds.length - 1];
    const ending = endingOf(log, winner);
    const duel = duelTally(rounds);
    const lostTotal: [number, number] = [0, 0];
    for (const r of rounds) { lostTotal[0] += r.lost[0]; lostTotal[1] += r.lost[1]; }
    const men: BattleStory['men'] = {
        attacker: { start: Math.round(first?.men[0] ?? 0) + Math.round(first?.lost[0] ?? 0), end: Math.round(last?.men[0] ?? 0), lost: Math.round(lostTotal[0]) },
        defender: { start: Math.round(first?.men[1] ?? 0) + Math.round(first?.lost[1] ?? 0), end: Math.round(last?.men[1] ?? 0), lost: Math.round(lostTotal[1]) },
    };

    const beats: Scored[] = [];
    const add = (weight: number, b: StoryBeat) => beats.push({ ...b, weight });

    if (first) {
        add(100, {
            round: first.c, kind: 'opening',
            text: `${names.attacker} came down on ${meta.planetName} with ${n(men.attacker.start)} men against ${n(men.defender.start)} of ${names.defender}'s.`,
        });
    }

    // The single rounds the ground moved most, and bled most.
    const swing = (r: StoryRound) => r.took.length - r.back.length;
    const bigPush = [...rounds].sort((x, y) => swing(y) - swing(x))[0];
    if (bigPush && swing(bigPush) >= 3) {
        add(60, { round: bigPush.c, side: 'attacker', kind: 'ground', text: `${names.attacker} broke through: ${districts(bigPush.took)} fell in one round.` });
    }
    const bigCounter = [...rounds].sort((x, y) => swing(x) - swing(y))[0];
    if (bigCounter && swing(bigCounter) <= -2) {
        add(65, { round: bigCounter.c, side: 'defender', kind: 'ground', text: `${names.defender} counter-attacked and took back ${districts(bigCounter.back)}.` });
    }
    const blood = (r: StoryRound) => r.lost[0] + r.lost[1];
    const bloodiest = [...rounds].sort((x, y) => blood(y) - blood(x))[0];
    if (bloodiest && rounds.length >= 4 && blood(bloodiest) > 0) {
        add(45, {
            round: bloodiest.c, kind: 'blood',
            text: `The bloodiest round: ${n(bloodiest.lost[0])} of ${names.attacker}'s and ${n(bloodiest.lost[1])} of ${names.defender}'s fell.`,
        });
    }

    const halved: Record<Side, boolean> = { attacker: false, defender: false };
    const hungry: Record<Side, number> = { attacker: 0, defender: 0 };
    let hungerTold: Record<Side, boolean> = { attacker: false, defender: false };
    for (const r of rounds) {
        for (const p of r.points) {
            const what = POINT_LABEL[p.kind] ?? `the ${p.kind.replace(/_/g, ' ')}`;
            add(p.kind === 'capital' ? 90 : p.kind === 'shield' || p.kind === 'fortress' ? 75 : 55, {
                round: r.c, side: p.holder, kind: 'strongpoint',
                text: p.holder === 'attacker'
                    ? `${names.attacker} took ${what} (district ${p.sector}).`
                    : `${names.defender} retook ${what} (district ${p.sector}).`,
            });
        }
        for (const v of r.reveals) {
            const me = names[v.side], them = names[foe(v.side)];
            if (v.kind === 'brace' && v.outcome === 'read') {
                const heldIt = v.side === 'defender' ? !r.took.includes(v.sector) : !r.back.includes(v.sector);
                add(heldIt ? 70 : 50, {
                    round: r.c, side: v.side, kind: 'read',
                    text: `${me} read the blow: braced at district ${v.sector} exactly where ${them} struck${heldIt ? ', and the line held' : ', and lost it anyway'}.`,
                });
            }
            if (v.kind === 'feint' && v.outcome === 'bit') {
                add(68, { round: r.c, side: v.side, kind: 'bait', text: `${me}'s feint at district ${v.sector} drew ${them}'s brace for nothing.` });
            }
            if (v.kind === 'main' && v.outcome === 'landed') {
                const fell = v.side === 'attacker' ? r.took.includes(v.sector) : r.back.includes(v.sector);
                if (fell) add(62, { round: r.c, side: v.side, kind: 'blow', text: `${me}'s main effort caught district ${v.sector} unbraced, and it fell.` });
            }
        }
        for (const res of r.reserve) {
            add(res.forced ? 58 : 72, {
                round: r.c, side: res.side, kind: 'reserve',
                text: res.forced
                    ? `With nobody left on the line, ${names[res.side]} threw in its last ${n(res.men)} men.`
                    : `${names[res.side]} committed its reserve: ${n(res.men)} fresh men at district ${res.sector}.`,
            });
        }
        for (const side of SIDES) {
            if (!halved[side] && r.will[ix(side)] < 50 && r.will[ix(side)] > 0) {
                halved[side] = true;
                add(48, { round: r.c, side: foe(side), kind: 'will', text: `${names[side]}'s army began to waver: its will to fight fell below half.` });
            }
            hungry[side] = r.fed[ix(side)] ? 0 : hungry[side] + 1;
            if (hungry[side] === 3 && !hungerTold[side]) {
                hungerTold = { ...hungerTold, [side]: true };
                add(57, { round: r.c, side: foe(side), kind: 'hunger', text: `${names[side]}'s men had been without supply for three rounds.` });
            }
        }
    }

    const loser = foe(winner);
    const endText: Record<StoryEnding, string> = {
        capitulated: `${names.defender}'s garrison laid down its arms with ${n(men.defender.end)} men still standing. ${meta.planetName} fell.`,
        stormed: `${names.attacker} took the capital district. ${meta.planetName} fell.`,
        broke: `${names.attacker}'s army had had enough: the invasion broke with ${n(men.attacker.end)} men left. ${meta.planetName} held.`,
        destroyed: `The last of ${names.attacker}'s men were killed or taken. ${meta.planetName} held.`,
        withdrew: `${names.attacker} gave it up and pulled out. ${meta.planetName} held.`,
    };
    if (last) add(100, { round: last.c, side: winner, kind: 'ending', text: endText[ending] });

    // The reason, in one sentence: the duel, the hunger, the weight, or the grind.
    const score = { w: duelScore(duel[winner]), l: duelScore(duel[loser]) };
    const starved = rounds.filter(r => !r.fed[ix(loser)]).length;
    const loserShare = men[loser].start > 0 ? men[loser].lost / men[loser].start : 0;
    const winnerShare = men[winner].start > 0 ? men[winner].lost / men[winner].start : 0;
    let verdict: string;
    if (men[winner].start >= 3 * Math.max(1, men[loser].start)) {
        // No duel decides three to one.
        verdict = `${names[winner]} won by weight of numbers: ${n(men[winner].start)} men against ${n(men[loser].start)}.`;
    } else if (score.w - score.l >= 2) {
        const w = duel[winner];
        const bits = [w.reads ? `read ${w.reads} of their blows` : '', w.baits ? `drew ${w.baits} wasted brace${w.baits > 1 ? 's' : ''} with feints` : ''].filter(Boolean).join(' and ');
        verdict = `${names[winner]} out-thought ${names[loser]}: it ${bits || 'won the duel of orders'}.`;
    } else if (rounds.length >= 4 && starved >= Math.max(3, rounds.length / 3)) {
        verdict = `${names[loser]} was starved out: ${starved} of ${rounds.length} rounds without supply.`;
    } else if (loserShare >= 0.7) {
        verdict = `${names[winner]} won by weight: ${Math.round(loserShare * 100)}% of ${names[loser]}'s army was destroyed.`;
    } else if (winnerShare > loserShare * 1.5 && winnerShare > 0.3) {
        verdict = `${names[winner]} paid for it: it lost ${Math.round(winnerShare * 100)}% of its army to break ${names[loser]}'s will.`;
    } else if (ending === 'stormed') {
        verdict = `${names[winner]} fought its way to the capital district and took it.`;
    } else if (ending === 'destroyed') {
        verdict = `${names[loser]}'s landing was fought to the last man.`;
    } else {
        verdict = `${names[loser]} was ground down: its will broke with ${Math.round((1 - loserShare) * 100)}% of its army still in the field.`;
    }
    // Calling it off is its own story, whatever the numbers say.
    if (ending === 'withdrew') {
        verdict = `${names.attacker} called the invasion off with ${Math.round((1 - loserShare) * 100)}% of its army intact: abandoned, not beaten.`;
    }
    if (rounds.length <= 3 && men[winner].start < 3 * Math.max(1, men[loser].start)) verdict = `It was over in ${rounds.length || 1} round${rounds.length === 1 ? '' : 's'}: ${names[loser]} had nothing to stop it.`;

    // The story keeps the opening, the ending and the heaviest moments between.
    const kept = [...beats].sort((x, y) => y.weight - x.weight).slice(0, MAX_BEATS)
        .sort((x, y) => x.round - y.round || (x.kind === 'ending' ? 1 : y.kind === 'ending' ? -1 : 0))
        .map(({ weight: _w, ...b }) => b);

    const step = Math.max(1, Math.ceil(rounds.length / MAX_CURVE));
    const curve = rounds.filter((_, i) => i % step === 0 || i === rounds.length - 1).map(r => ({
        c: r.c, a: Math.round(r.will[0]), d: Math.round(r.will[1]),
        ground: Math.round(100 * r.held[0] / Math.max(1, r.held[0] + r.held[1])),
    }));

    return {
        id: `battle-${meta.planetId}-${log.startedAt}`,
        planetId: meta.planetId, planetName: meta.planetName,
        attackerId: log.attackerId, defenderId: log.defenderId,
        names, winner, ending, rounds: rounds.length,
        startedAt: log.startedAt, endedAt: meta.endedAt,
        men, duel, verdict, beats: kept, curve,
    };
}
