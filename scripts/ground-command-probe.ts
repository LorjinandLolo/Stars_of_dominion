// scripts/ground-command-probe.ts
// Command orders (lib/combat/siege/command-orders.ts): three points a round,
// main effort / feint / brace, hidden until played, through the worker's own
// order handlers and siege tick.
//
//   - a commander has three points a round and cannot do everything;
//   - moving pieces by hand costs one point for the round, support one each;
//   - an order is invisible to the enemy the round it is given; the next round
//     a main effort and a feint both show as "massing", indistinguishable;
//   - after the round everything is shown: bracing the real blow is a read and
//     lifts will, bracing a feint is the bait taken and costs it;
//   - with nobody giving orders, both generals play the duel themselves.
//
// Run:  npx tsx scripts/ground-command-probe.ts

import { bootSoakWorld, empireIds, quietConsole, seedSimulation } from './soak-harness';
import { executeOrder, processSieges } from './game-loop';
import { aiCommandGroundWars } from '../lib/ai/war-ai';
import { registerActOfWar } from '../lib/diplomacy/offer-service';
import { pacing } from '../lib/combat/siege/siege-pacing';
import { defaultGarrison } from '../lib/combat/siege/garrison';
import { generateSurface } from '../lib/planet-surface/generator';
import { fogView } from '../lib/combat/siege/ground-fog';
import { legalMoves, type Formation } from '../lib/combat/siege/formations';
import {
    BRACE_MULT, COMMAND_POINTS, MAIN_EFFORT_MULT, WILL_BAIT, WILL_BAITED, WILL_READ,
    commandBuffs, commandTargets, ordersOf, pointsLeft,
} from '../lib/combat/siege/command-orders';

seedSimulation('ground-command');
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
world.claimedFactionIds = [...ids]; // players on both sides

let n = 0;
function invade(): any {
    const B = defenders.shift()!;
    const planet: any = [...world.construction.planets.values()].find((p: any) => p.ownerId === B && !p.siege);
    const tag = `cmd-${n++}`;
    for (const f of world.movement.fleets.values() as Iterable<any>) {
        if (f.factionId === B && f.currentSystemId === planet.systemId) f.currentSystemId = 'probe-elsewhere';
    }
    planet.garrison = defaultGarrison(planet, B, { INFANTRY: 2600, ANTI_ARMOR: 400, ARTILLERY: 250 }, 1);
    registerActOfWar(world, A, B);
    const template: any = [...world.movement.fleets.values()].find((f: any) => f.factionId === A);
    world.movement.fleets.set(`${tag}-fleet`, {
        ...template, id: `${tag}-fleet`, factionId: A, name: tag, currentSystemId: planet.systemId, destinationSystemId: null,
        orbitingPlanetId: null, strength: 1, basePower: 400, composition: { cruiser: 9 }, transportedArmyIds: [`${tag}-army`],
    });
    if (!world.movement.armies) world.movement.armies = new Map();
    world.movement.armies.set(`${tag}-army`, {
        id: `${tag}-army`, factionId: A, name: tag, currentPlanetId: null, currentSystemId: planet.systemId, transportFleetId: `${tag}-fleet`,
        composition: { INFANTRY: 2600, ARMOR: 400, ARTILLERY: 250 }, stance: 'fortified', strength: 1, basePower: 100, supplyLevel: 1, morale: 100,
    });
    for (let i = 0; i < 120 && !planet.siege; i++) {
        executeOrder(world, 'MIL_INVASION_PLANET', { fleetId: `${tag}-fleet`, planetId: planet.id, systemId: planet.systemId }, A);
    }
    processSieges(world);
    return planet;
}

/** Runs the round now being planned to its resolution. */
function resolveRound(planet: any): void {
    const before = planet.siege.cycleCount;
    for (let i = 0; i < 40 && planet.siege && planet.siege.cycleCount === before; i++) {
        aiCommandGroundWars(world);
        processSieges(world);
        world.nowSeconds += 75;
    }
}

const planet = invade();
const siege = planet.siege;
const war = siege.districts;
const B = siege.defenderEmpireId;
const surface = generateSurface(planet.id, planet.planetType, planet.tags);
const order = (who: string, payload: Record<string, unknown>) => executeOrder(world, 'MIL_COMMAND_ORDER', { planetId: planet.id, ...payload }, who);
const why = (who: string) => world.economy.factions.get(who)?.lastOrderError?.reason ?? '';
const round = () => siege.cycleCount + 1;

// ── 1. Three points ──────────────────────────────────────────────────────────
say('\n[1] Three points a round');
{
    const enemyGround = commandTargets(surface, war, 'attacker', 'main');
    const ownGround = commandTargets(surface, war, 'attacker', 'brace');
    check('a round opens with three points', pointsLeft(war, 'attacker', round()) === COMMAND_POINTS, `${pointsLeft(war, 'attacker', round())}`);
    order(A, { kind: 'brace', sectorIndex: enemyGround[0] });
    check('you can only brace ground you hold', ordersOf(war, 'attacker').length === 0, why(A));
    order(A, { kind: 'main', sectorIndex: enemyGround[0] });
    order(A, { kind: 'main', sectorIndex: enemyGround[1] });
    check('one main effort a round', ordersOf(war, 'attacker').filter(o => o.kind === 'main').length === 1, why(A));
    order(A, { kind: 'feint', sectorIndex: enemyGround[1] });
    order(A, { kind: 'brace', sectorIndex: ownGround[0] });
    check('main effort, feint and brace spend all three', pointsLeft(war, 'attacker', round()) === 0 && ordersOf(war, 'attacker').length === 3);
    order(A, { kind: 'feint', sectorIndex: enemyGround[2] });
    check('a fourth order is refused', ordersOf(war, 'attacker').length === 3, why(A));

    const piece: Formation = war.formations.find((f: Formation) => f.side === 'attacker' && legalMoves(surface, war, f).length > 1);
    const to = legalMoves(surface, war, piece).map(o => o.sectorIndex).find(i => i !== piece.sectorIndex)!;
    executeOrder(world, 'MIL_MOVE_FORMATION', { planetId: planet.id, formationId: piece.id, sectorIndex: to }, A);
    check('with no points left the general keeps the pieces', piece.moveTo !== to || !piece.playerHeld, why(A));

    const feint = ordersOf(war, 'attacker').find(o => o.kind === 'feint')!;
    order(A, { cancel: feint.id });
    check('an order taken back the same round returns its point', pointsLeft(war, 'attacker', round()) === 1 && ordersOf(war, 'attacker').length === 2);
    executeOrder(world, 'MIL_MOVE_FORMATION', { planetId: planet.id, formationId: piece.id, sectorIndex: to }, A);
    check('taking command of the pieces costs one point', piece.playerHeld === true && pointsLeft(war, 'attacker', round()) === 0, why(A));
    const other: Formation | undefined = war.formations.find((f: Formation) => f.side === 'attacker' && f.id !== piece.id && legalMoves(surface, war, f).length > 1);
    if (other) {
        const dest = legalMoves(surface, war, other).map(o => o.sectorIndex).find(i => i !== other.sectorIndex)!;
        executeOrder(world, 'MIL_MOVE_FORMATION', { planetId: planet.id, formationId: other.id, sectorIndex: dest }, A);
        check('and covers every piece moved that round', other.playerHeld === true, why(A));
    }
}

// ── 2. Hidden, then massing ──────────────────────────────────────────────────
say('\n[2] Hidden until played');
let mainAt = -1, feintAt = -1;
{
    resolveRound(planet); // the round with the main effort from [1] still preparing
    // A clean round: a main effort and a feint, prepared for the round after.
    const enemyGround = commandTargets(surface, war, 'attacker', 'main').filter(s => commandTargets(surface, war, 'defender', 'brace').includes(s));
    [mainAt, feintAt] = [enemyGround[0], enemyGround[1]];
    // Drop anything still pending from [1] so this round's picture is exact.
    war.commandOrders = [];
    war.massing = [];
    order(A, { kind: 'main', sectorIndex: mainAt });
    order(A, { kind: 'feint', sectorIndex: feintAt });
    const theirs = fogView(surface, war, 'defender', siege.cycleCount, siege.orbit?.holder);
    check('the enemy cannot see orders the round they are given', (theirs.commandOrders ?? []).length === 0
        && !(theirs.massing ?? []).some((m: any) => m.side === 'attacker' && (m.sector === mainAt || m.sector === feintAt)));
    const mine = fogView(surface, war, 'attacker', siege.cycleCount, siege.orbit?.holder);
    check('you see your own', (mine.commandOrders ?? []).length === 2);

    order(B, { kind: 'brace', sectorIndex: commandTargets(surface, war, 'defender', 'brace')[0] }); // so the defender's general stays out of it
    resolveRound(planet);
    const massing = (war.massing ?? []).filter((m: any) => m.side === 'attacker').map((m: any) => m.sector).sort();
    check('next round both show as massing', massing.length === 2 && massing.includes(mainAt) && massing.includes(feintAt), `districts ${massing.join(', ')}`);
    check('with nothing to tell the blow from the bluff', (war.massing ?? []).every((m: any) => Object.keys(m).sort().join() === 'sector,side'));
    const buffs = commandBuffs(war, round());
    check('the main effort lends its weight, the feint none', buffs.some(b => b.sector === mainAt && b.mult === MAIN_EFFORT_MULT) && !buffs.some(b => b.sector === feintAt),
        `×${MAIN_EFFORT_MULT} at district ${mainAt}`);
}

// ── 3. The reveal ────────────────────────────────────────────────────────────
say('\n[3] The reveal');
{
    // The defender guesses wrong: braces the feint.
    const willBefore = { a: siege.will.attacker.value, d: siege.will.defender.value };
    order(A, { kind: 'brace', sectorIndex: commandTargets(surface, war, 'attacker', 'brace')[0] }); // attacker's general stays out
    order(B, { kind: 'brace', sectorIndex: feintAt });
    check('a brace is in effect the round it is given', commandBuffs(war, round()).some(b => b.side === 'defender' && b.sector === feintAt && b.mult === BRACE_MULT));
    resolveRound(planet);
    const reveals = war.commandReport?.reveals ?? [];
    const of = (side: string, kind: string, sector: number) => reveals.find((r: any) => r.side === side && r.kind === kind && r.sector === sector)?.outcome;
    check('everything is shown afterwards', of('attacker', 'main', mainAt) === 'landed' && of('attacker', 'feint', feintAt) === 'bit' && of('defender', 'brace', feintAt) === 'baited',
        `main effort ${of('attacker', 'main', mainAt)}, feint ${of('attacker', 'feint', feintAt)}, their brace ${of('defender', 'brace', feintAt)}`);
    const rep = siege.willReport;
    const reason = (side: string, label: string) => rep?.[side]?.reasons?.find((r: any) => r.label === label)?.delta;
    check('the feint that drew a brace lifts the bluffer and costs the fooled', reason('attacker', 'Feint drew their brace') === WILL_BAIT && reason('defender', 'Took the bait') === -WILL_BAITED,
        `attacker ${reason('attacker', 'Feint drew their brace')}, defender ${reason('defender', 'Took the bait')} (will ${Math.round(willBefore.a)}→${Math.round(siege.will.attacker.value)}, ${Math.round(willBefore.d)}→${Math.round(siege.will.defender.value)})`);

    // And once more, the defender reads it.
    if (planet.siege) {
        const targets = commandTargets(surface, war, 'attacker', 'main').filter(s => commandTargets(surface, war, 'defender', 'brace').includes(s));
        war.commandOrders = [];
        order(A, { kind: 'main', sectorIndex: targets[0] });
        order(B, { kind: 'brace', sectorIndex: commandTargets(surface, war, 'defender', 'brace').find(s => s !== targets[0]) });
        resolveRound(planet);
        if (planet.siege && controllerHolds(targets[0])) {
            order(A, { kind: 'brace', sectorIndex: commandTargets(surface, war, 'attacker', 'brace')[0] });
            order(B, { kind: 'brace', sectorIndex: targets[0] });
            resolveRound(planet);
            const r2 = war.commandReport?.reveals ?? [];
            const main = r2.find((r: any) => r.side === 'attacker' && r.kind === 'main')?.outcome;
            const brace = r2.find((r: any) => r.side === 'defender' && r.kind === 'brace' && r.sector === targets[0])?.outcome;
            check('bracing the real blow is a read, and lifts the defender', main === 'read' && brace === 'read'
                && siege.willReport?.defender?.reasons?.some((r: any) => r.label === 'Read the enemy' && r.delta === WILL_READ), `main effort ${main}, brace ${brace}`);
        } else {
            say('        (the district fell before the blow landed; read case skipped)');
        }
    }
}
function controllerHolds(sector: number): boolean {
    return commandTargets(surface, war, 'defender', 'brace').includes(sector);
}

// ── 4. Nobody at the board ───────────────────────────────────────────────────
say('\n[4] The generals play it themselves');
{
    const p2 = invade();
    const w2 = p2.siege.districts;
    let autoReveals = 0, massed = 0, braced = 0, feints = 0;
    for (let c = 0; c < 14 && p2.siege; c++) {
        resolveRound(p2);
        const reveals = w2.commandReport?.reveals ?? [];
        autoReveals += reveals.length;
        feints += reveals.filter((r: any) => r.kind === 'feint').length;
        braced += reveals.filter((r: any) => r.kind === 'brace').length;
        massed += (w2.massing ?? []).length;
    }
    check('with no orders from either player the generals give command orders', autoReveals > 0, `${autoReveals} orders played in 14 rounds`);
    check('they mass, bluff and brace', massed > 0 && feints > 0 && braced > 0, `${massed} massings shown, ${feints} feints, ${braced} braces`);
}

quiet.restore();
say(`\n${failures === 0 ? 'all checks passed' : `${failures} check(s) failed`}`);
process.exit(failures ? 1 : 0);
