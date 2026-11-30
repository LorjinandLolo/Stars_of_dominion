// scripts/ground-reserve-probe.ts
// Reserves and recon (lib/combat/siege/reserves.ts, recon.ts), through the
// worker's own order handler and siege tick.
//
//   - a piece pulled into reserve leaves the board, stays in the army's count,
//     and does not come back as a phantom arrival;
//   - the enemy sees a word for it, never the pieces;
//   - not under fire, not the last piece, not more than the cap;
//   - it can be put back the round it was pulled, never after;
//   - committing costs a point, needs a round to form up, lands rested with
//     its shock at one district, and a spent piece never goes back;
//   - a side with nobody on the board throws its reserve in;
//   - a look costs a point, counts the men, and reads massing right about
//     RECON_RELIABILITY of the time;
//   - an AI general keeps a reserve and commits it.
//
// Run:  npx tsx scripts/ground-reserve-probe.ts

import { bootSoakWorld, empireIds, quietConsole, seedSimulation } from './soak-harness';
import { executeOrder, processSieges } from './game-loop';
import { aiCommandGroundWars } from '../lib/ai/war-ai';
import { registerActOfWar } from '../lib/diplomacy/offer-service';
import { pacing } from '../lib/combat/siege/siege-pacing';
import { defaultGarrison } from '../lib/combat/siege/garrison';
import { generateSurface } from '../lib/planet-surface/generator';
import { fogView } from '../lib/combat/siege/ground-fog';
import type { Formation } from '../lib/combat/siege/formations';
import { COMMAND_POINTS, placeOrder, pointsLeft } from '../lib/combat/siege/command-orders';
import { RESERVE_MAX_SHARE, RESERVE_SHOCK_MULT, allPieces, formedUp, holdBlocked, reserveMen, reserveOf } from '../lib/combat/siege/reserves';
import { RECON_RELIABILITY, findingsOf, scout } from '../lib/combat/siege/recon';

seedSimulation('ground-reserve');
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

let n = 0;
function invade(humans: boolean): any {
    const B = defenders.shift()!;
    world.claimedFactionIds = humans ? [A, B] : [A];
    const planet: any = [...world.construction.planets.values()].find((p: any) => p.ownerId === B && !p.siege);
    const tag = `res-${n++}`;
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

function resolveRound(planet: any, general = false): void {
    const before = planet.siege?.cycleCount;
    for (let i = 0; i < 40 && planet.siege && planet.siege.cycleCount === before; i++) {
        if (general) aiCommandGroundWars(world);
        processSieges(world);
        world.nowSeconds += 75;
    }
}

// ── A war between two players ────────────────────────────────────────────
const planet = invade(true);
const siege = planet.siege;
const war = siege.districts;
const B = siege.defenderEmpireId;
const surface = generateSurface(planet.id, planet.planetType, planet.tags);
const order = (who: string, payload: Record<string, unknown>) => executeOrder(world, 'MIL_COMMAND_ORDER', { planetId: planet.id, ...payload }, who);
const why = (who: string) => world.economy.factions.get(who)?.lastOrderError?.reason ?? '';
const round = () => siege.cycleCount + 1;
// Both commanders are at the board: the general leaves the reserve to them.
const present = () => { for (const who of [A, B]) executeOrder(world, 'MIL_GROUND_READY', { planetId: planet.id }, who); };
war.reserveAuto = { attacker: true, defender: true };
const men = (side: string) => allPieces(war).filter(f => f.side === side).reduce((s, f) => s + f.strength, 0);

say('\n1. Pulling a piece into reserve');
const quietPiece = (side: 'attacker' | 'defender') => (war.formations as Formation[])
    .filter(f => f.side === side && !holdBlocked(war, side, f.id)).sort((a, b) => a.strength - b.strength)[0];
const first = quietPiece('defender');
check('the defender has a piece that can be pulled out', !!first);
const totalBefore = men('defender');
const piecesBefore = allPieces(war).filter(f => f.side === 'defender').length;
order(B, { hold: first.id });
check('it leaves the board', !(war.formations as Formation[]).some(f => f.id === first.id));
check('it is in the reserve', reserveOf(war, 'defender').some(f => f.id === first.id));
check('holding costs no command point', pointsLeft(war, 'defender', round()) === COMMAND_POINTS);
const seenByA = fogView(surface, war, 'attacker', siege.cycleCount, siege.orbit?.holder);
const seenByB = fogView(surface, war, 'defender', siege.cycleCount, siege.orbit?.holder);
check('the enemy is served none of the reserve pieces', (seenByA.reserve ?? []).length === 0 && !(seenByA.formations ?? []).some(f => f.id === first.id));
check('the enemy sees a word for it', seenByA.enemyReserve !== 'none' && seenByA.enemyReserve != null, String(seenByA.enemyReserve));
check('its owner is served the pieces', (seenByB.reserve ?? []).some(f => f.id === first.id));

say('\n2. Taking it back, and when that stops being possible');
order(B, { unhold: first.id });
check('the same round it goes back where it stood', (war.formations as Formation[]).some(f => f.id === first.id && f.sectorIndex === first.sectorIndex));
order(B, { hold: first.id });
present();
resolveRound(planet);
check('a round later the army still counts it', Math.abs(siege.defenderState.garrisonTroops - men('defender')) < 1 && reserveMen(war, 'defender') > 0,
    `pool ${Math.round(siege.defenderState.garrisonTroops)}, pieces ${Math.round(men('defender'))}`);
check('no phantom arrivals for the men held back', allPieces(war).filter(f => f.side === 'defender').length <= piecesBefore && men('defender') <= totalBefore + 1,
    `${Math.round(totalBefore)} before, ${Math.round(men('defender'))} after`);
order(B, { unhold: first.id });
check('after it has formed up it cannot simply walk back', /commit/.test(why(B)), why(B));

say('\n3. What cannot go into reserve');
const inContact = (war.formations as Formation[]).find(f => f.side === 'attacker' && (war.formations as Formation[]).some(e => e.side === 'defender' && e.sectorIndex === f.sectorIndex));
if (inContact) check('not a piece under fire', /under fire|you hold/.test(holdBlocked(war, 'attacker', inContact.id) ?? ''), holdBlocked(war, 'attacker', inContact.id) ?? '');
{
    let held = 0;
    for (let i = 0; i < 40; i++) {
        const next = quietPiece('defender');
        if (!next) break;
        order(B, { hold: next.id });
        held++;
    }
    const share = reserveMen(war, 'defender') / men('defender');
    check('never more than the cap', share <= RESERVE_MAX_SHARE + 1e-9, `${(share * 100).toFixed(0)}% held after ${held} more`);
    check('and the line is still manned', (war.formations as Formation[]).some(f => f.side === 'defender' && f.strength > 0));
}

say('\n4. Committing it');
const fresh = quietPiece('attacker');
if (fresh) order(A, { hold: fresh.id });
const ownGround = surface.sectors.find(s => war.control?.[s.index] === 'defender' || (war.formations as Formation[]).some(f => f.side === 'defender' && f.sectorIndex === s.index))!.index;
const target = first.sectorIndex;
if (fresh) {
    order(A, { commit: (war.formations as Formation[]).find(f => f.side === 'attacker')!.sectorIndex });
    check('a reserve pulled out this round is not formed up yet', /form up/.test(why(A)), why(A));
}
order(B, { commit: target });
check('committing costs a command point', pointsLeft(war, 'defender', round()) === COMMAND_POINTS - 1, why(B));
check('the enemy is not served the order', !fogView(surface, war, 'attacker', siege.cycleCount, siege.orbit?.holder).reserveCommit?.defender);
order(B, { cancelCommit: true });
check('it can be taken back for the point', pointsLeft(war, 'defender', round()) === COMMAND_POINTS && !war.reserveCommit?.defender);
order(B, { commit: target });
// Only what has formed up goes: a piece pulled out this round stays behind.
const going = formedUp(war, 'defender', round()).map(f => f.id);
const goingMen = formedUp(war, 'defender', round()).reduce((s, f) => s + f.strength, 0);
const staying = reserveOf(war, 'defender').length - going.length;
for (const f of reserveOf(war, 'defender')) f.organization = 40;
present();
resolveRound(planet);
const back = (war.formations as Formation[]).filter(f => going.includes(f.id));
check('everything that had formed up is on the board', reserveOf(war, 'defender').length === staying && going.length > 0, `${going.length} went in, ${staying} stayed`);
check('both sides saw it arrive', (war.reserveLanded ?? []).some((r: any) => r.side === 'defender' && r.sector === target && Math.abs(r.men - goingMen) <= 1));
check('it came in rested', back.every(f => (f.organization ?? 100) > 40));
check('the army took heart', (siege.willReport?.defender?.reasons ?? []).some((r: any) => /reserve/i.test(r.label)), JSON.stringify(siege.willReport?.defender?.reasons?.map((r: any) => r.label)));
check('the shock is a real multiplier', RESERVE_SHOCK_MULT > 1);
if (back[0]) {
    check('a spent piece never goes back', /once already/.test(holdBlocked(war, 'defender', back[0].id) ?? ''), holdBlocked(war, 'defender', back[0].id) ?? '');
}
void ownGround;

say('\n5. Recon');
{
    const r = round();
    const foe = (war.formations as Formation[]).find(f => f.side === 'defender' && f.strength > 0)!;
    const truth = (war.formations as Formation[]).filter(f => f.side === 'defender' && f.sectorIndex === foe.sectorIndex).reduce((s, f) => s + f.strength, 0);
    const before = pointsLeft(war, 'attacker', r);
    order(A, { kind: 'recon', sectorIndex: foe.sectorIndex });
    const got = findingsOf(war, 'attacker', r).find(f => f.sector === foe.sectorIndex);
    check('a look costs a command point', pointsLeft(war, 'attacker', r) === before - 1, why(A));
    check('the scouts count the men properly', !!got && Math.abs(got.men - truth) <= 5, `${got?.men} reported, ${Math.round(truth)} there`);
    order(A, { kind: 'recon', sectorIndex: foe.sectorIndex });
    check('one look a district a round', /already reported/.test(why(A)), why(A));
    check('the enemy is not served the report', (fogView(surface, war, 'defender', siege.cycleCount, siege.orbit?.holder).recon ?? []).length === 0);

    // Reading a massing: right about RECON_RELIABILITY of the time, real or show alike.
    let right = 0; const trials = 400;
    for (let i = 0; i < trials; i++) {
        const real = i % 2 === 0;
        const copy: any = { formations: [], commandOrders: [], command: {} };
        placeOrder(copy, 'defender', real ? 'main' : 'feint', 5, 9);
        const f = scout(copy, 'attacker', 5, 10, `trial-${i}`);
        if (f.massing === (real ? 'real' : 'show')) right++;
    }
    const rate = right / trials;
    check('a massing is read right most of the time, not always', Math.abs(rate - RECON_RELIABILITY) < 0.07, `${(rate * 100).toFixed(0)}% of ${trials}`);
}

say('\n6. Nobody left on the line');
{
    const piece = quietPiece('attacker') ?? reserveOf(war, 'attacker')[0];
    if (piece && !reserveOf(war, 'attacker').length) order(A, { hold: piece.id });
    const held = reserveMen(war, 'attacker');
    // Killed between rounds: off the board AND out of the pool, as orbital fire does it.
    for (const f of war.formations as Formation[]) if (f.side === 'attacker') f.strength = 0;
    const comp: Record<string, number> = {};
    for (const f of reserveOf(war, 'attacker')) comp[f.unitType] = (comp[f.unitType] ?? 0) + f.strength;
    siege.attackerState.unitComposition = comp;
    siege.attackerState.totalLandedTroops = held;
    present();
    resolveRound(planet);
    check('the attacker had a reserve to throw in', held > 0, `${Math.round(held)} men`);
    check('the reserve goes in and the invasion is not over', !!planet.siege && (planet.siege.districts.formations as Formation[]).some(f => f.side === 'attacker' && f.strength > 0)
        && reserveOf(planet.siege.districts, 'attacker').length === 0);
}

// ── An AI defender keeps a reserve and spends it ─────────────────────────
say('\n7. The AI general');
{
    const p2 = invade(false);
    const w2 = p2.siege.districts;
    let peak = 0, landedAt = -1;
    for (let i = 0; i < 16 && p2.siege; i++) {
        resolveRound(p2, true);
        if (!p2.siege) break;
        peak = Math.max(peak, reserveMen(p2.siege.districts, 'defender'));
        if (landedAt < 0 && (p2.siege.districts.reserveLanded ?? []).some((r: any) => r.side === 'defender' && !r.forced)) landedAt = p2.siege.cycleCount;
    }
    void w2;
    check('it sets a reserve aside', peak > 0, `${Math.round(peak)} men at most`);
    check('and commits it before the war is old', landedAt > 0 || !p2.siege, landedAt > 0 ? `round ${landedAt}` : 'the war ended first');
}

quiet.restore();
say(failures ? `\n${failures} check(s) FAILED` : '\nAll checks passed.');
process.exit(failures ? 1 : 0);
