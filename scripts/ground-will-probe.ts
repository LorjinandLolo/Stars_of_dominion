// scripts/ground-will-probe.ts
// Will to fight (lib/combat/siege/will.ts) and capital worlds
// (lib/government/capitals.ts), through the worker's own handlers.
//
//   - staying power climbs with what a defender built: a pirate den is lightly
//     held, a fortified player capital is a fortress world;
//   - a lightly held world falls within a handful of rounds;
//   - an invader who assaults a fortress without the numbers breaks first and
//     the defender keeps the world;
//   - an empire founds sector capitals (one per four worlds), governs from the
//     nearest, moves its seat to one, and flees to one if the seat falls.
//
// Run:  npx tsx scripts/ground-will-probe.ts

import { bootSoakWorld, empireIds, quietConsole, seedSimulation } from './soak-harness';
import { executeOrder, processSieges } from './game-loop';
import { aiCommandGroundWars } from '../lib/ai/war-ai';
import { registerActOfWar } from '../lib/diplomacy/offer-service';
import { pacing } from '../lib/combat/siege/siege-pacing';
import { defaultGarrison } from '../lib/combat/siege/garrison';
import { defenderStayingPower, expectedFight, willWord } from '../lib/combat/siege/will';
import {
    SECTOR_CAPITAL_FORTIFICATION, WORLDS_PER_SECTOR_CAPITAL, capitalRank, capitalSystems, relocateFallenSeat, sectorCapitals,
} from '../lib/government/capitals';
import { distancesFromCapital } from '../lib/government/capital-distance';
import { getGovernment } from '../lib/government/government-service';

seedSimulation('ground-will');
pacing.cycleLengthTicks = 4;

let failures = 0;
const say = (line: string) => process.stdout.write(line + '\n');
const check = (label: string, ok: boolean, detail = '') => {
    if (!ok) failures++;
    say(`  ${ok ? 'ok  ' : 'FAIL'}  ${label}${detail ? ` — ${detail}` : ''}`);
};

// ── 1. Staying power ─────────────────────────────────────────────────────────
say('\n[1] Staying power');
{
    const den = defenderStayingPower({ fortificationLevel: 0, strongpoints: [], capitalRank: null, commander: 'irregulars' });
    const colony = defenderStayingPower({ fortificationLevel: 0, strongpoints: ['capital'], capitalRank: null, commander: 'empire_ai' });
    const garrisoned = defenderStayingPower({ fortificationLevel: 2, strongpoints: ['capital', 'barracks'], capitalRank: null, commander: 'empire_ai' });
    const sector = defenderStayingPower({ fortificationLevel: 2, strongpoints: ['capital', 'barracks', 'fortress'], capitalRank: 'sector', commander: 'player' });
    const fortress = defenderStayingPower({ fortificationLevel: 3, strongpoints: ['capital', 'barracks', 'fortress', 'shield', 'hall'], capitalRank: 'seat', commander: 'player' });
    check('what a defender built decides how long they stand', den < colony && colony < garrisoned && garrisoned < sector && sector < fortress,
        `pirate den ${den} < colony ${colony} < garrisoned ${garrisoned} < sector capital ${sector} < fortress seat ${fortress}`);
    check('the invader is told what to expect', expectedFight(den).label === 'Lightly held' && expectedFight(fortress).label === 'Fortress world',
        `${expectedFight(den).label} … ${expectedFight(garrisoned).label} … ${expectedFight(fortress).label}`);
    check('a fortress has several times a den\'s staying power', fortress >= den * 4, `${fortress} vs ${den}`);
}

const world: any = bootSoakWorld();
const quiet = quietConsole(() => false);
const ids = empireIds(world);
const A = ids[0];
world.claimedFactionIds = [A]; // the invader is a player; defenders are AI empires unless a test says otherwise
const defenders = ids.slice(1);

let n = 0;
/** A fresh invasion by A; returns the planet with its siege running. */
function invade(attackers: Record<string, number>, garrison: Record<string, number>, fortification: number, opts: { player?: boolean; colony?: boolean } = {}): any {
    const B = defenders.shift()!;
    // Every empire starts on its seat; a colony test moves the government off this world first.
    if (opts.colony) (world.economy.factions.get(B) as any).capitalSystemId = 'probe-seat-elsewhere';
    if (opts.player) world.claimedFactionIds = [...world.claimedFactionIds, B];
    const planet: any = [...world.construction.planets.values()].find((p: any) => p.ownerId === B && !p.siege);
    const tag = `will-${n++}`;
    for (const f of world.movement.fleets.values() as Iterable<any>) {
        if (f.factionId === B && f.currentSystemId === planet.systemId) f.currentSystemId = 'probe-elsewhere';
    }
    for (const a of world.movement.armies?.values?.() ?? []) if ((a as any).currentPlanetId === planet.id) (a as any).currentPlanetId = null;
    planet.garrison = defaultGarrison(planet, B, garrison, fortification);
    registerActOfWar(world, A, B);
    const template: any = [...world.movement.fleets.values()].find((f: any) => f.factionId === A);
    world.movement.fleets.set(`${tag}-fleet`, {
        ...template, id: `${tag}-fleet`, factionId: A, name: tag, currentSystemId: planet.systemId, destinationSystemId: null,
        orbitingPlanetId: null, strength: 1, basePower: 400, composition: { cruiser: 9 }, transportedArmyIds: [`${tag}-army`],
    });
    if (!world.movement.armies) world.movement.armies = new Map();
    world.movement.armies.set(`${tag}-army`, {
        id: `${tag}-army`, factionId: A, name: tag, currentPlanetId: null, currentSystemId: planet.systemId, transportFleetId: `${tag}-fleet`,
        composition: attackers, stance: 'fortified', strength: 1, basePower: 100, supplyLevel: 1, morale: 100,
    });
    for (let i = 0; i < 120 && !planet.siege; i++) {
        executeOrder(world, 'MIL_INVASION_PLANET', { fleetId: `${tag}-fleet`, planetId: planet.id, systemId: planet.systemId }, A);
    }
    processSieges(world); // the first tick sets the will the battle opens with
    return planet;
}

/** Fight until the siege ends (or `cap` rounds); returns rounds fought and the siege as it ended. */
function fight(planet: any, cap = 60): { rounds: number; siege: any; menLeft: { attacker: number; defender: number } } {
    const siege = planet.siege;
    let menLeft = { attacker: 0, defender: 0 };
    let guard = 0;
    while (planet.siege && siege.cycleCount < cap && guard++ < cap * 60) {
        const forms = siege.districts?.formations ?? [];
        menLeft = {
            attacker: forms.filter((f: any) => f.side === 'attacker').reduce((s: number, f: any) => s + f.strength, 0),
            defender: forms.filter((f: any) => f.side === 'defender').reduce((s: number, f: any) => s + f.strength, 0),
        };
        aiCommandGroundWars(world);
        processSieges(world);
        world.nowSeconds += 75;
    }
    return { rounds: siege.cycleCount, siege, menLeft };
}

// ── 2. A lightly held world ──────────────────────────────────────────────────
say('\n[2] A lightly held world');
{
    const strong = { INFANTRY: 2600, ARMOR: 400, ARTILLERY: 250 };
    const weak = { MILITIA: 500, INFANTRY: 300 };
    const planet = invade(strong, weak, 0, { colony: true });
    const opening = planet.siege.will?.defender.max;
    check('the battle opens with the defender\'s will set by the defence', opening > 0 && opening <= 70, `staying power ${opening}, invader ${planet.siege.will?.attacker.max}`);
    const withWill = fight(planet);
    check('it falls', planet.ownerId === A && !planet.siege, `owner ${planet.ownerId}`);
    check('within a handful of rounds', withWill.rounds <= 10, `${withWill.rounds} rounds`);

    const how = (withWill.siege.battleLog ?? []).map((e: any) => e.event).filter(Boolean);
    say(`        ended by: ${how.includes('CAPITULATION') ? 'capitulation' : 'the capital district'}; ${Math.round(withWill.menLeft.defender)} defenders still standing`);
}

// ── 3. Assaulting a fortress without the numbers ─────────────────────────────
say('\n[3] A fortress');
{
    const planet = invade({ INFANTRY: 1250, ARMOR: 160, ARTILLERY: 90 }, { INFANTRY: 2600, ANTI_ARMOR: 400, ARTILLERY: 300, MILITIA: 300 }, 3, { player: true });
    const siege = planet.siege;
    const defenderId = siege.defenderEmpireId;
    const opening = siege.will.defender.max;
    check('a fortified world run by a player opens with far more will', opening >= 90, `staying power ${opening} (${expectedFight(opening).label})`);
    const result = fight(planet, 80);
    check('the invasion breaks and the defender keeps the world', !planet.siege && planet.ownerId === defenderId && siege.endReason === 'ATTACKER_COLLAPSE',
        `owner ${planet.ownerId === defenderId ? 'defender' : planet.ownerId}, reason ${siege.endReason}, ${result.rounds} rounds`);
    check('it broke with men still standing, not by being wiped out', siege.brokeWill === 'attacker' && result.menLeft.attacker > 0,
        `${Math.round(result.menLeft.attacker)} invaders left when they broke; defender was ${willWord(siege.will.defender)}`);
}

// ── 4. Capital worlds ────────────────────────────────────────────────────────
say('\n[4] Capital worlds');
{
    const faction: any = world.economy.factions.get(A);
    faction.reserves.CREDITS = 500000; faction.reserves.METALS = 100000;
    const gov: any = getGovernment(world, A);
    if (gov) { gov.politicalCapitalCap = 1000; gov.politicalCapital = 1000; }
    const mine = () => [...world.construction.planets.values()].filter((p: any) => p.ownerId === A) as any[];
    const seat = mine().find(p => capitalRank(world, p) === 'seat');
    check('the homeworld is the seat', !!seat, seat?.name);

    // The starting kit is a handful of worlds: enough for one sector capital, not two.
    const jumps = () => distancesFromCapital(world, A).distances;
    const far: any = [...world.construction.planets.values()].find((p: any) => !p.ownerId && p.systemId !== seat.systemId && (jumps().get(p.systemId) ?? 0) >= 3);
    far.ownerId = A;
    while (mine().length < WORLDS_PER_SECTOR_CAPITAL) ([...world.construction.planets.values()].find((p: any) => !p.ownerId) as any).ownerId = A;
    const jumpsBefore = jumps().get(far.systemId) ?? -1;
    const creditsBefore = faction.reserves.CREDITS;
    executeOrder(world, 'GOV_FOUND_SECTOR_CAPITAL', { planetId: far.id }, A);
    check('an empire founds a sector capital', capitalRank(world, far) === 'sector', faction.lastOrderError?.reason ?? far.name);
    check('it is charged', faction.reserves.CREDITS < creditsBefore, `${creditsBefore} → ${faction.reserves.CREDITS}`);
    check('a capital is walled as one', (far.garrison?.fortificationLevel ?? 0) >= SECTOR_CAPITAL_FORTIFICATION, `fortification ${far.garrison?.fortificationLevel}`);
    const jumpsAfter = jumps().get(far.systemId);
    check('worlds are governed from the nearest capital', jumpsBefore >= 3 && jumpsAfter === 0, `${far.name}: ${jumpsBefore} jumps from a capital → ${jumpsAfter}`);

    const second = mine().find(p => !capitalRank(world, p));
    const creditsMid = faction.reserves.CREDITS;
    executeOrder(world, 'GOV_FOUND_SECTOR_CAPITAL', { planetId: second.id }, A);
    check(`a second needs ${WORLDS_PER_SECTOR_CAPITAL * 2} worlds`, mine().length < WORLDS_PER_SECTOR_CAPITAL * 2 && capitalRank(world, second) === null, faction.lastOrderError?.reason ?? '');
    check('and a refused founding costs nothing', faction.reserves.CREDITS === creditsMid, `${creditsMid} → ${faction.reserves.CREDITS}`);
    const rankWill = defenderStayingPower({ fortificationLevel: 2, strongpoints: [], capitalRank: 'sector', commander: 'player' })
        - defenderStayingPower({ fortificationLevel: 2, strongpoints: [], capitalRank: null, commander: 'player' });
    check('and its garrison fights longer for it', rankWill > 0, `+${rankWill} will`);

    const ordinary = mine().find(p => !capitalRank(world, p));
    executeOrder(world, 'GOV_MOVE_CAPITAL', { planetId: ordinary.id }, A);
    check('the seat only moves to a sector capital', faction.capitalSystemId === seat.systemId, faction.lastOrderError?.reason ?? '');
    executeOrder(world, 'GOV_MOVE_CAPITAL', { planetId: far.id }, A);
    check('the seat moves', faction.capitalSystemId === far.systemId && capitalRank(world, far) === 'seat', `seat now ${far.name}`);
    check('the old seat stays a capital', capitalRank(world, seat) === 'sector' && capitalSystems(world, A).length === 2);
    executeOrder(world, 'GOV_MOVE_CAPITAL', { planetId: seat.id }, A);
    check('the government cannot move again straight away', faction.capitalSystemId === far.systemId, faction.lastOrderError?.reason ?? '');

    // The seat falls: the government flees to the capital that still stands.
    far.ownerId = 'someone-else';
    delete far.capitalRank;
    const refuge = relocateFallenSeat(world, A, far.systemId);
    check('when the seat falls the government flees to a sector capital', refuge === seat && faction.capitalSystemId === seat.systemId && capitalRank(world, seat) === 'seat',
        `seat now ${refuge?.name}`);
    check('leaving no sector capital behind', sectorCapitals(world, A).length === 0);
}

quiet.restore();
say(`\n${failures === 0 ? 'all checks passed' : `${failures} check(s) failed`}`);
process.exit(failures ? 1 : 0);
