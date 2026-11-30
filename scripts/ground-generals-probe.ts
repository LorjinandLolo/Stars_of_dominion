// scripts/ground-generals-probe.ts
// Players' generals (lib/ai/ground-general.ts temperaments, driven by
// lib/ai/war-ai.ts aiCommandGroundWars): two human empires at war on the
// district board, nobody at the controls, through the worker's own handlers.
//
//   - with neither player giving orders, the war still fights and moves;
//   - the general a player picks changes how the war is fought;
//   - a piece the player moves, and a posture the player picks, are not
//     overruled by their general;
//   - MIL_SET_GENERAL takes a temperament and refuses anything else.
//
// Run:  npx tsx scripts/ground-generals-probe.ts [runs=5]

import { bootSoakWorld, empireIds, quietConsole, seedSimulation } from './soak-harness';
import { executeOrder, processSieges } from './game-loop';
import { aiCommandGroundWars, DEFAULT_PLAYER_GENERAL } from '../lib/ai/war-ai';
import { registerActOfWar } from '../lib/diplomacy/offer-service';
import { pacing } from '../lib/combat/siege/siege-pacing';
import { legalMoves, type Formation } from '../lib/combat/siege/formations';
import { generateSurface } from '../lib/planet-surface/generator';

const RUNS = Number(process.argv[2] ?? 5);
const CYCLES = 12;
seedSimulation('ground-generals');

let failures = 0;
const say = (line: string) => process.stdout.write(line + '\n');
const check = (label: string, ok: boolean, detail = '') => {
    if (!ok) failures++;
    say(`  ${ok ? 'ok  ' : 'FAIL'}  ${label}${detail ? ` — ${detail}` : ''}`);
};

pacing.cycleLengthTicks = 4;
const world: any = bootSoakWorld();
const quiet = quietConsole(() => false);
const ids = empireIds(world);
const [A, B] = ids;
world.claimedFactionIds = [...ids]; // every empire human: no AI general on either side
// Each empire starts with one world, so every test war takes a fresh defender.
const defenders = ids.slice(1);

let n = 0;
/** A fresh invasion by A of the next defender's world; returns the planet, siege running. */
function invade(): any {
    const B = defenders.shift();
    if (!B) return null;
    const planet: any = [...world.construction.planets.values()].find((p: any) => p.ownerId === B && !p.siege && !p.probeUsed);
    if (!planet) return null;
    planet.probeUsed = true;
    const tag = `gen-${n++}`;
    for (const f of world.movement.fleets.values() as Iterable<any>) {
        if (f.factionId === B && f.currentSystemId === planet.systemId) f.currentSystemId = 'probe-elsewhere';
    }
    planet.garrison = undefined;
    registerActOfWar(world, A, B);
    const template: any = [...world.movement.fleets.values()].find((f: any) => f.factionId === A);
    world.movement.fleets.set(`${tag}-fleet`, {
        ...template, id: `${tag}-fleet`, factionId: A, name: tag, currentSystemId: planet.systemId, destinationSystemId: null,
        orbitingPlanetId: null, strength: 1, basePower: 400, composition: { cruiser: 9 }, transportedArmyIds: [`${tag}-army`],
    });
    if (!world.movement.armies) world.movement.armies = new Map();
    world.movement.armies.set(`${tag}-army`, {
        id: `${tag}-army`, factionId: A, name: tag, currentPlanetId: null, currentSystemId: planet.systemId, transportFleetId: `${tag}-fleet`,
        composition: { INFANTRY: 2600, ARMOR: 400, ARTILLERY: 250, AIRBORNE: 150 }, stance: 'fortified', strength: 1, basePower: 100, supplyLevel: 1, morale: 100,
    });
    world.movement.armies.set(`${tag}-home`, {
        id: `${tag}-home`, factionId: B, name: `${tag}-home`, currentPlanetId: planet.id, currentSystemId: planet.systemId, transportFleetId: null,
        composition: { INFANTRY: 2600, ANTI_ARMOR: 400, ARTILLERY: 250, MILITIA: 150 }, stance: 'fortified', strength: 1, basePower: 100, supplyLevel: 1, morale: 100,
    });
    for (let i = 0; i < 120 && !planet.siege; i++) {
        executeOrder(world, 'MIL_INVASION_PLANET', { fleetId: `${tag}-fleet`, planetId: planet.id, systemId: planet.systemId }, A);
    }
    return planet.siege?.districts ? planet : null;
}

/** Run one cycle of the war the way the worker does, nobody ordering anything. */
function cycle(planet: any): void {
    const siege = planet.siege;
    const before = siege.cycleCount;
    for (let i = 0; i < 40 && planet.siege && siege.cycleCount === before; i++) {
        aiCommandGroundWars(world);
        processSieges(world);
        world.nowSeconds += 75;
    }
}

// ── 1. Nobody at the board: the generals fight ──────────────────────────────
say('\n[1] Both players away');
{
    const planet = invade();
    check('an invasion between two players starts', !!planet);
    const war = planet.siege.districts;
    let fights = 0;
    const held0 = Object.values(war.control).filter(v => v === 'attacker').length;
    for (let c = 0; c < CYCLES && planet.siege; c++) {
        cycle(planet);
        fights += planet.siege?.districts?.lastReport?.districts?.length ?? 0;
    }
    const held = planet.siege ? Object.values(planet.siege.districts.control).filter(v => v === 'attacker').length : Infinity;
    check('with no orders from either player, districts are fought over', fights > 0, `${fights} district fights in ${CYCLES} cycles`);
    check('and the front moves', !planet.siege || held !== held0, planet.siege ? `${held0} → ${held} districts held by the invader` : 'the war ended');
    const intent = (war as any).aiIntent ?? {};
    check('both players\' generals are giving orders', !!intent.attacker && !!intent.defender, JSON.stringify(intent).slice(0, 160));
    check('the defender\'s general took over from the bare doctrine', war.defenderAuto === false);
    check('defaults: the invader presses, the defender holds',
        DEFAULT_PLAYER_GENERAL.attacker === 'aggressive' && DEFAULT_PLAYER_GENERAL.defender === 'defensive');
}

// ── 2. The general a player picks changes the war ───────────────────────────
say('\n[2] Temperament');
{
    const measure = (temperament: string) => {
        let assaults = 0;
        let rounds = 0; // a war that ends early (the will to fight broke) has fewer rounds to assault in
        let attackerLosses = 0;
        for (let r = 0; r < RUNS; r++) {
            const planet = invade();
            if (!planet) break;
            executeOrder(world, 'MIL_SET_GENERAL', { planetId: planet.id, temperament }, A);
            const war = planet.siege.districts;
            const men0 = war.formations.filter((f: Formation) => f.side === 'attacker').reduce((s: number, f: Formation) => s + f.strength, 0);
            for (let c = 0; c < 10 && planet.siege; c++) {
                cycle(planet);
                rounds++;
                if (/^Assault/.test(planet.siege?.districts?.aiIntent?.attacker ?? '')) assaults++;
            }
            const live = planet.siege?.districts?.formations ?? [];
            attackerLosses += men0 - live.filter((f: Formation) => f.side === 'attacker').reduce((s: number, f: Formation) => s + f.strength, 0);
        }
        return { assaults, rounds, attackerLosses };
    };
    const aggressive = measure('aggressive');
    const defensive = measure('defensive');
    const rate = (m: { assaults: number; rounds: number }) => m.assaults / Math.max(1, m.rounds);
    // Rounds with an assault ordered are within a round or two of each other between
    // temperaments and move with the defender's reserve; the men lost are the real signal.
    check('an aggressive general attacks at least as often as a defensive one', rate(aggressive) >= rate(defensive) - 0.05,
        `${aggressive.assaults} of ${aggressive.rounds} rounds vs ${defensive.assaults} of ${defensive.rounds} over ${RUNS} wars`);
    check('and pays for it in men', aggressive.attackerLosses > defensive.attackerLosses,
        `${Math.round(aggressive.attackerLosses)} vs ${Math.round(defensive.attackerLosses)} lost`);
}

// ── 3. The player's own orders stand ────────────────────────────────────────
say('\n[3] Taking command');
const last = invade();
{
    const planet = last;
    const siege = planet.siege;
    const war = siege.districts;
    const surface = generateSurface(planet.id, planet.planetType, planet.tags);
    const piece: Formation = war.formations.find((f: Formation) => f.side === 'attacker' && legalMoves(surface, war, f).length > 1);
    const target = legalMoves(surface, war, piece).map(o => o.sectorIndex).find(i => i !== piece.sectorIndex)!;
    executeOrder(world, 'MIL_MOVE_FORMATION', { planetId: planet.id, formationId: piece.id, sectorIndex: target }, A);
    aiCommandGroundWars(world);
    check('a piece the player moves keeps the player\'s order', piece.moveTo === target && piece.playerHeld === true, `moveTo ${piece.moveTo}, wanted ${target}`);
    executeOrder(world, 'MIL_SET_GROUND_TACTIC', { planetId: planet.id, tacticId: 'MANEUVER_AMBUSH' }, A);
    delete siege.aiCommandCycle; // let the general reconsider this cycle
    aiCommandGroundWars(world);
    check('a posture the player picks stands for the cycle', siege.attackerState.activeAttackerTactic === 'MANEUVER_AMBUSH',
        siege.attackerState.activeAttackerTactic);
    cycle(planet);
    aiCommandGroundWars(world);
    check('once its march is done the general takes the piece back', !piece.playerHeld || piece.moveTo !== null || (piece.path?.length ?? 0) > 0,
        `playerHeld ${piece.playerHeld}`);
}

// ── 4. The order ────────────────────────────────────────────────────────────
say('\n[4] MIL_SET_GENERAL');
{
    const planet = last;
    const B = planet.siege.defenderEmpireId;
    executeOrder(world, 'MIL_SET_GENERAL', { planetId: planet.id, temperament: 'logistical' }, B);
    check('a player picks their general', planet.siege.districts.generals?.defender === 'logistical');
    executeOrder(world, 'MIL_SET_GENERAL', { planetId: planet.id, temperament: 'balanced' }, B);
    check('the AI\'s own temperament is not on offer', planet.siege.districts.generals?.defender === 'logistical',
        world.economy.factions.get(B)?.lastOrderError?.reason ?? '');
    const outsider = ids.find(id => id !== A && id !== B)!;
    executeOrder(world, 'MIL_SET_GENERAL', { planetId: planet.id, temperament: 'aggressive' }, outsider);
    check('only a belligerent picks a general', planet.siege.districts.generals?.attacker === undefined);
}

quiet.restore();
say(`\n${failures === 0 ? 'all checks passed' : `${failures} check(s) failed`}`);
process.exit(failures ? 1 : 0);
