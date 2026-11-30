// scripts/battle-story-probe.ts
// The battle told back (lib/combat/siege/battle-story.ts), through the worker's
// own siege tick.
//
//   - while a battle runs, each round is logged on the planet;
//   - when it ends, however it ends, the log becomes planet.lastBattle and is
//     cleared, and both sides are told;
//   - the story has an opening, an ending that matches who holds the world,
//     what it cost, the duel tally, a chart, and one sentence of why;
//   - the verdict follows the battle: a side that read every blow is said to
//     have out-thought the other; a walkover is called one.
//
// Run:  npx tsx scripts/battle-story-probe.ts

import { bootSoakWorld, empireIds, quietConsole, seedSimulation } from './soak-harness';
import { executeOrder, processSieges } from './game-loop';
import { aiCommandGroundWars } from '../lib/ai/war-ai';
import { registerActOfWar } from '../lib/diplomacy/offer-service';
import { pacing } from '../lib/combat/siege/siege-pacing';
import { defaultGarrison } from '../lib/combat/siege/garrison';
import { buildStory, type BattleLog, type BattleStory, type StoryRound } from '../lib/combat/siege/battle-story';

seedSimulation('battle-story');
pacing.cycleLengthTicks = 4;

let failures = 0;
const say = (line: string) => process.stdout.write(line + '\n');
const check = (label: string, ok: boolean, detail = '') => {
    if (!ok) failures++;
    say(`  ${ok ? 'ok  ' : 'FAIL'}  ${label}${detail ? ` — ${detail}` : ''}`);
};

const world: any = bootSoakWorld();
const quiet = quietConsole(() => false);
const ids = empireIds(world);
const A = ids[0];
const defenders = ids.slice(1);
world.claimedFactionIds = [A];

let n = 0;
function invade(garrison: Record<string, number>, army: Record<string, number>, fort: number): any {
    const B = defenders.shift()!;
    const planet: any = [...world.construction.planets.values()].find((p: any) => p.ownerId === B && !p.siege && !p.isCapital && !p.isHomeworld)
        ?? [...world.construction.planets.values()].find((p: any) => p.ownerId === B && !p.siege);
    const tag = `story-${n++}`;
    for (const f of world.movement.fleets.values() as Iterable<any>) {
        if (f.factionId === B && f.currentSystemId === planet.systemId) f.currentSystemId = 'probe-elsewhere';
    }
    planet.garrison = defaultGarrison(planet, B, garrison, fort);
    registerActOfWar(world, A, B);
    const template: any = [...world.movement.fleets.values()].find((f: any) => f.factionId === A);
    world.movement.fleets.set(`${tag}-fleet`, {
        ...template, id: `${tag}-fleet`, factionId: A, name: tag, currentSystemId: planet.systemId, destinationSystemId: null,
        orbitingPlanetId: null, strength: 1, basePower: 400, composition: { cruiser: 9 }, transportedArmyIds: [`${tag}-army`],
    });
    if (!world.movement.armies) world.movement.armies = new Map();
    world.movement.armies.set(`${tag}-army`, {
        id: `${tag}-army`, factionId: A, name: tag, currentPlanetId: null, currentSystemId: planet.systemId, transportFleetId: `${tag}-fleet`,
        composition: army, stance: 'fortified', strength: 1, basePower: 100, supplyLevel: 1, morale: 100,
    });
    for (let i = 0; i < 120 && !planet.siege; i++) {
        executeOrder(world, 'MIL_INVASION_PLANET', { fleetId: `${tag}-fleet`, planetId: planet.id, systemId: planet.systemId }, A);
    }
    processSieges(world);
    return planet;
}

function fight(planet: any, maxRounds: number): number {
    let rounds = 0;
    while (planet.siege && rounds < maxRounds) {
        const before = planet.siege.cycleCount;
        for (let i = 0; i < 40 && planet.siege && planet.siege.cycleCount === before; i++) {
            aiCommandGroundWars(world);
            processSieges(world);
            world.nowSeconds += 75;
        }
        rounds++;
    }
    processSieges(world); // the sweep that closes the story runs at the top of the tick
    return rounds;
}

const notes = (who: string, planet: any) => ((world as any).__notes ?? []).filter((x: any) => x.factionId === who && String(x.id).startsWith('battle-story-') && x.id.includes(planet.id));
void notes;

say('\n1. A strong invasion of a weak world');
{
    const planet = invade({ INFANTRY: 500 }, { INFANTRY: 3000, ARMOR: 600, ARTILLERY: 300 }, 0);
    const defenderId = planet.siege.defenderEmpireId;
    // One round in: the log is there and growing.
    const c0 = planet.siege.cycleCount;
    for (let i = 0; i < 40 && planet.siege && planet.siege.cycleCount === c0; i++) { aiCommandGroundWars(world); processSieges(world); world.nowSeconds += 75; }
    const midLog: BattleLog | undefined = planet.battleLog;
    check('a running battle logs its rounds on the planet', !planet.siege || (midLog?.rounds.length ?? 0) >= 1, `${midLog?.rounds.length ?? 0} round(s)`);
    fight(planet, 60);
    const story: BattleStory | undefined = planet.lastBattle;
    check('the battle ended', !planet.siege);
    check('it left a story', !!story);
    check('the log is cleared', planet.battleLog === undefined);
    if (story) {
        check('the winner is whoever holds the world', (story.winner === 'attacker') === (planet.ownerId === A), `${story.winner}, owner ${planet.ownerId === A ? 'invader' : 'defender'}`);
        check('it opens with the landing and closes with the end', story.beats[0]?.kind === 'opening' && story.beats[story.beats.length - 1]?.kind === 'ending');
        check('beats are in order', story.beats.every((b, i) => i === 0 || b.round >= story.beats[i - 1].round));
        check('it says why', story.verdict.length > 20, story.verdict);
        check('it counts the cost', story.men.attacker.start > 0 && story.men.defender.start > 0 && story.men.defender.lost > 0,
            `${story.men.attacker.start}→${story.men.attacker.end} vs ${story.men.defender.start}→${story.men.defender.end}`);
        check('it names both sides', story.names.attacker.length > 0 && story.names.defender.length > 0 && story.defenderId === defenderId);
        check('it is small enough to ride the snapshot', JSON.stringify(story).length < 12000, `${JSON.stringify(story).length} bytes`);
        say(`      ${story.rounds} rounds, ${story.ending}. ${story.beats.length} beats:`);
        for (const b of story.beats) say(`        r${b.round} ${b.kind}: ${b.text}`);
    }
}

say('\n2. A weak invasion of a strong world');
{
    const planet = invade({ INFANTRY: 3000, ANTI_ARMOR: 500, ARTILLERY: 300 }, { INFANTRY: 500 }, 2);
    fight(planet, 80);
    const story: BattleStory | undefined = planet.lastBattle;
    check('the battle ended', !planet.siege);
    check('the defender is the winner', story?.winner === 'defender' && planet.ownerId !== A, story?.ending ?? 'no story');
    check('the ending is the invader\'s', !!story && ['broke', 'destroyed', 'withdrew'].includes(story.ending), story?.ending);
    if (story) say(`      ${story.rounds} rounds. ${story.verdict}`);
}

say('\n3. The verdict follows the battle');
{
    const round = (c: number, over: Partial<StoryRound> = {}): StoryRound => ({
        c, men: [2000 - c * 60, 2000 - c * 40], lost: [60, 40], held: [10 + c, 54 - c], will: [90 - c * 9, 95 - c * 2],
        took: [], back: [], reveals: [], reserve: [], points: [], fed: [true, true], ...over,
    });
    const names = { attacker: 'Aurelian', defender: 'Vektori' };
    const meta = { planetId: 'p', planetName: 'Testworld', names, endedAt: 999 };
    const read = (c: number) => round(c, { reveals: [{ side: 'defender', kind: 'brace', sector: 12, outcome: 'read' }, { side: 'attacker', kind: 'main', sector: 12, outcome: 'read' }] });
    const outThought = buildStory({ startedAt: 1, attackerId: 'a', defenderId: 'd', rounds: [round(1), read(2), read(3), read(4), round(5), round(6), round(7), round(8), round(9), round(10, { will: [0, 70] })] }, { ...meta, winner: 'defender' });
    check('a defender who read every blow out-thought the invader', /out-thought/.test(outThought.verdict) && outThought.duel.defender.reads === 3, outThought.verdict);
    check('and the invasion is said to have broken', outThought.ending === 'broke');
    check('the reads are in the story', outThought.beats.filter(b => b.kind === 'read').length === 3);

    const walkover = buildStory({ startedAt: 2, attackerId: 'a', defenderId: 'd', rounds: [round(1), round(2, { will: [80, 0] })] }, { ...meta, winner: 'attacker' });
    check('a two-round battle is called a walkover', /over in 2 rounds/.test(walkover.verdict) && walkover.ending === 'capitulated', walkover.verdict);

    const hungry = Array.from({ length: 9 }, (_, i) => round(i + 1, { fed: [i < 2, true], will: [80 - i * 10, 90] }));
    const starved = buildStory({ startedAt: 3, attackerId: 'a', defenderId: 'd', rounds: hungry }, { ...meta, winner: 'defender' });
    check('an army that fought unfed is said to have been starved out', /starved out/.test(starved.verdict), starved.verdict);

    const reserve = buildStory({ startedAt: 4, attackerId: 'a', defenderId: 'd', rounds: [round(1), round(2), round(3), round(4, { reserve: [{ side: 'defender', sector: 7, at: 7, men: 400, cycle: 4 }], back: [7, 8] }), round(5, { will: [0, 60] })] }, { ...meta, winner: 'defender' });
    check('a committed reserve and the counter-attack are told', reserve.beats.some(b => b.kind === 'reserve') && reserve.beats.some(b => b.kind === 'ground' && b.side === 'defender'));
    const long = buildStory({ startedAt: 5, attackerId: 'a', defenderId: 'd', rounds: Array.from({ length: 200 }, (_, i) => read(i + 1)) }, { ...meta, winner: 'defender' });
    check('a long siege is still a short story', long.beats.length <= 14 && long.curve.length <= 81, `${long.beats.length} beats, ${long.curve.length} chart points`);
}

quiet.restore();
say(failures ? `\n${failures} check(s) FAILED` : '\nAll checks passed.');
process.exit(failures ? 1 : 0);
