// scripts/ground-ready-probe.ts
// "End turn" in a ground war (lib/combat/siege/ready.ts): a round resolves
// early once every player at the board is ready, through the worker's own
// order handler and siege tick.
//
//   - nobody ready: the round runs its full length;
//   - one player ready, the other at the board and not ready: full length;
//   - both ready: resolves on the next tick;
//   - one ready, the other away: resolves after MIN_SOLO_TICKS, not at once;
//   - Ready is per round: the next one runs full length again;
//   - only a belligerent can end a turn.
//
// Run:  npx tsx scripts/ground-ready-probe.ts

import { bootSoakWorld, empireIds, quietConsole, seedSimulation } from './soak-harness';
import { executeOrder, processSieges } from './game-loop';
import { aiCommandGroundWars } from '../lib/ai/war-ai';
import { registerActOfWar } from '../lib/diplomacy/offer-service';
import { pacing } from '../lib/combat/siege/siege-pacing';
import { MIN_SOLO_TICKS, isAway, isReady } from '../lib/combat/siege/ready';

seedSimulation('ground-ready');
const CYCLE = 30; // ticks: long enough that MIN_SOLO_TICKS is shorter than a round
pacing.cycleLengthTicks = CYCLE;

let failures = 0;
const say = (line: string) => process.stdout.write(line + '\n');
const check = (label: string, ok: boolean, detail = '') => {
    if (!ok) failures++;
    say(`  ${ok ? 'ok  ' : 'FAIL'}  ${label}${detail ? ` — ${detail}` : ''}`);
};

const world: any = bootSoakWorld();
const quiet = quietConsole(() => false);
const ids = empireIds(world);
const [A, B, C] = ids;
world.claimedFactionIds = [...ids]; // every empire has a player behind it

const planet: any = [...world.construction.planets.values()].find((p: any) => p.ownerId === B);
for (const f of world.movement.fleets.values() as Iterable<any>) {
    if (f.factionId === B && f.currentSystemId === planet.systemId) f.currentSystemId = 'probe-elsewhere';
}
planet.garrison = undefined;
registerActOfWar(world, A, B);
const template: any = [...world.movement.fleets.values()].find((f: any) => f.factionId === A);
world.movement.fleets.set('rdy-fleet', {
    ...template, id: 'rdy-fleet', factionId: A, name: 'rdy', currentSystemId: planet.systemId, destinationSystemId: null,
    orbitingPlanetId: null, strength: 1, basePower: 400, composition: { cruiser: 9 }, transportedArmyIds: ['rdy-army'],
});
if (!world.movement.armies) world.movement.armies = new Map();
world.movement.armies.set('rdy-army', {
    id: 'rdy-army', factionId: A, name: 'rdy', currentPlanetId: null, currentSystemId: planet.systemId, transportFleetId: 'rdy-fleet',
    composition: { INFANTRY: 2600, ARMOR: 400, ARTILLERY: 250 }, stance: 'fortified', strength: 1, basePower: 100, supplyLevel: 1, morale: 100,
});
world.movement.armies.set('rdy-home', {
    id: 'rdy-home', factionId: B, name: 'rdy-home', currentPlanetId: planet.id, currentSystemId: planet.systemId, transportFleetId: null,
    composition: { INFANTRY: 2600, ANTI_ARMOR: 400, ARTILLERY: 250 }, stance: 'fortified', strength: 1, basePower: 100, supplyLevel: 1, morale: 100,
});
for (let i = 0; i < 120 && !planet.siege; i++) {
    executeOrder(world, 'MIL_INVASION_PLANET', { fleetId: 'rdy-fleet', planetId: planet.id, systemId: planet.systemId }, A);
}
check('an invasion between two players starts', !!planet.siege?.districts);

const tick = () => { aiCommandGroundWars(world); processSieges(world); world.nowSeconds += 5; };
/** Ticks until the round now running resolves (cap: two full rounds). */
const ticksToResolve = (before?: () => void): number => {
    const cycle = planet.siege.cycleCount;
    before?.();
    let n = 0;
    while (planet.siege && planet.siege.cycleCount === cycle && n < CYCLE * 2) { tick(); n++; }
    return n;
};
/** Run to the start of a fresh round so every case starts at tick 0 of one. */
const freshRound = () => { ticksToResolve(); };
const ready = (id: string) => executeOrder(world, 'MIL_GROUND_READY', { planetId: planet.id }, id);
/** Any ground order: marks its sender as at the board. */
const touch = (id: string) => executeOrder(world, 'MIL_SET_GENERAL', { planetId: planet.id, temperament: id === A ? 'aggressive' : 'defensive' }, id);

say('\n[1] Nobody ends their turn');
freshRound();
{
    const n = ticksToResolve();
    check('the round runs its full length', n === CYCLE, `${n} ticks`);
}

say('\n[2] One player ready, the other at the board');
{
    const n = ticksToResolve(() => { touch(B); ready(A); });
    check('the round waits for the player still giving orders', n === CYCLE, `${n} ticks`);
}

say('\n[3] Both ready');
{
    const n = ticksToResolve(() => { tick(); tick(); ready(A); ready(B); });
    check('the round resolves on the next tick', n === 1, `${n} tick after both pressed, 2 ticks into the round`);
    check('Ready does not carry into the next round', !isReady(planet.siege, 'attacker') && !isReady(planet.siege, 'defender'));
    const m = ticksToResolve();
    check('and that round runs full length again', m === CYCLE, `${m} ticks`);
}

say('\n[4] One ready, the other away');
{
    // B gives no order for more than two rounds.
    ticksToResolve(() => touch(A)); ticksToResolve(() => touch(A)); ticksToResolve(() => touch(A));
    check('a player with no orders for two rounds counts as away', isAway(planet.siege, 'defender') && !isAway(planet.siege, 'attacker'));
    const n = ticksToResolve(() => ready(A));
    check('the away player\'s general gets its minute, then the round resolves', n === MIN_SOLO_TICKS, `${n} ticks (minimum ${MIN_SOLO_TICKS}, full round ${CYCLE})`);
    const late = ticksToResolve(() => { for (let i = 0; i < MIN_SOLO_TICKS + 3; i++) tick(); ready(A); });
    check('ready after the minute has passed resolves at once', late === 1, `${late} tick after pressing, ${MIN_SOLO_TICKS + 3} ticks into the round`);
}

say('\n[5] The order');
{
    const cycle = planet.siege.cycleCount;
    executeOrder(world, 'MIL_GROUND_READY', { planetId: planet.id }, C);
    check('only a belligerent ends a turn', !isReady(planet.siege, 'attacker') && !isReady(planet.siege, 'defender') && planet.siege.cycleCount === cycle,
        world.economy.factions.get(C)?.lastOrderError?.reason ?? '');
}

quiet.restore();
say(`\n${failures === 0 ? 'all checks passed' : `${failures} check(s) failed`}`);
process.exit(failures ? 1 : 0);
