// scripts/tech-perks-probe.ts
// Technologies that change the ground war and the development ladder
// (lib/tech/perks.ts), through the worker's own order handler and siege tick.
//
//   - every perk sits on a real tech, as a flag and as the line the player reads;
//   - the ladder: no research stops a world at Township; each gate opens with
//     its tech; cost, time, housing, upkeep, unrest, food and output all move;
//   - the board: a fourth command point, better and worse scouts, a free first
//     look, a reserve with no forming-up round, a larger reserve, and a side
//     is served only its own edge;
//   - the battle: a defender's research opens it with more will, and an
//     attacker's attrition doctrine shows up in the defender's will report.
//
// Not covered here (worker-inline, no check): sapper rounds, the halved
// city-fighting bonus, the extra round of blockade grace, morale warfare.
//
// Run:  npx tsx scripts/tech-perks-probe.ts

import { bootSoakWorld, empireIds, quietConsole, seedSimulation } from './soak-harness';
import { executeOrder, processSieges } from './game-loop';
import { registerActOfWar } from '../lib/diplomacy/offer-service';
import { aiCommandGroundWars } from '../lib/ai/war-ai';
import { pacing } from '../lib/combat/siege/siege-pacing';
import { defaultGarrison } from '../lib/combat/siege/garrison';
import { generateSurface } from '../lib/planet-surface/generator';
import { fogView, GROUND_SECRET_FIELDS } from '../lib/combat/siege/ground-fog';
import type { Formation } from '../lib/combat/siege/formations';
import { pointsLeft } from '../lib/combat/siege/command-orders';
import { formedUp, holdBlocked, reserveOf } from '../lib/combat/siege/reserves';
import { findingsOf } from '../lib/combat/siege/recon';
import { edgeOf } from '../lib/combat/siege/edges';
import { defenderStayingPower } from '../lib/combat/siege/will';
import { TechEngine, registry } from '../lib/tech/engine';
import '../lib/tech/techData';
import { PERKS, perkFlag, type PerkId } from '../lib/tech/perks';
import { ALL_PERKS, devPerksFor, groundEdge, hasPerk } from '../lib/tech/perk-readers';
import { finishDevelopmentWorks, tickDevelopment } from '../lib/development/development-service';
import { BASE_DEV_PERKS, devEffects, districtsNeeded, raiseBlocked, raiseChecks, raiseCost, rung } from '../lib/development/ladder';
import { BUILDINGS } from '../data/buildings';

seedSimulation('tech-perks');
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
const A = ids[0], B = ids[1];
world.claimedFactionIds = [A, B];
const why = (who: string) => world.economy.factions.get(who)?.lastOrderError?.reason ?? '';

if (!world.tech) world.tech = new Map();
const techState = (who: string) => {
    if (!world.tech.get(who)) world.tech.set(who, TechEngine.initPlayerState(who));
    return world.tech.get(who);
};
/** Grants the perk by unlocking the tech that carries it, as research would. */
const grant = (who: string, id: PerkId) => {
    const s = techState(who);
    for (const techId of PERKS[id].techs.slice(0, 1)) if (!s.unlockedTechIds.includes(techId)) s.unlockedTechIds.push(techId);
};
const revoke = (who: string, id: PerkId) => {
    const s = techState(who);
    s.unlockedTechIds = s.unlockedTechIds.filter((t: string) => !(PERKS[id].techs as readonly string[]).includes(t));
};
// Nobody starts with any of it.
for (const who of [A, B]) for (const id of ALL_PERKS) revoke(who, id);

say('\n1. The table');
{
    const missing = ALL_PERKS.flatMap(id => PERKS[id].techs.filter(t => !registry.get(t)?.unlockFlags?.includes(perkFlag(id))).map(t => `${id}@${t}`));
    check('every perk is a flag on a tech that exists', missing.length === 0, missing.join(', ') || `${ALL_PERKS.length} perks`);
    const unread = ALL_PERKS.flatMap(id => PERKS[id].techs.filter(t => !(registry.get(t)?.mechanicalEffect ?? '').includes(PERKS[id].text)));
    check('and the tech says what it does in so many words', unread.length === 0, unread.join(', '));
    check('nobody has a perk they have not researched', ALL_PERKS.every(id => !hasPerk(world, A, id)));
    check('an inmate rising or a native people has none', !hasPerk(world, 'natives:somewhere', 'WAR_FOURTH_POINT') && !hasPerk(world, null, 'WAR_FOURTH_POINT'));
}

say('\n2. The development ladder');
const home: any = [...world.construction.planets.values()].find((p: any) => p.ownerId === A);
const reserves = world.economy.factions.get(A).reserves as Record<string, number>;
{
    const ready = (tier: number) => {
        const def = BUILDINGS[0];
        const n = Math.max(districtsNeeded(home, tier + 1), tier) + 2;
        // The world is seeded with a dozen tiles; a city needs more of its 64 districts built.
        while (home.tiles.length < n) home.tiles.push({ ...home.tiles[0], tileId: `probe-tile-${home.tiles.length}`, sectorIndex: home.tiles.length });
        home.tiles.forEach((t: any, i: number) => {
            if (i < n) { t.buildingId = t.buildingId ?? def.id; t.constructionState = 'active'; }
        });
        home.development = { tier, basePopCapacity: 100 };
        home.popCapacity = 1000; home.population = 1000; home.infrastructureLevel = 9; home.siege = null; delete home.size;
        finishDevelopmentWorks(world);
    };
    reserves.CREDITS = 10_000_000; reserves.METALS = 10_000_000;

    check('with no research an empire knows how to build as far as Township', devPerksFor(world, A).cap === 4 && BASE_DEV_PERKS.cap === 4);
    ready(4);
    executeOrder(world, 'DEV_RAISE_WORLD', { planetId: home.id }, A);
    check('a Township cannot be raised without Urban Development I', /research Urban Development I/.test(why(A)) && !home.development.raising, why(A));
    check('and the checklist says so', raiseChecks(home).some(c => c.label === 'Research' && !c.ok && /Urban Development/.test(c.need)));
    grant(A, 'DEV_RUNGS_7');
    executeOrder(world, 'DEV_RAISE_WORLD', { planetId: home.id }, A);
    check('with it, the works begin', !!home.development.raising, raiseBlocked(home) ?? '');

    ready(7);
    check('Developed World is the next wall', /cannot build past/.test(raiseBlocked(home) ?? ''), raiseBlocked(home) ?? '');
    grant(A, 'DEV_RUNGS_10');
    ready(7);
    check('Integrated Service Networks opens it', raiseBlocked(home) === null, raiseBlocked(home) ?? '');
    ready(10);
    check('Megacity World is the last wall', /cannot build past/.test(raiseBlocked(home) ?? ''), raiseBlocked(home) ?? '');
    grant(A, 'DEV_RUNGS_13');
    ready(12);
    check('an era IV ending opens the road to a City-Planet', raiseBlocked(home) === null, raiseBlocked(home) ?? '');

    // What the other techs are worth.
    ready(9);
    const plain = { cost: raiseCost(home), fx: devEffects(home) };
    home.population = 550;
    check('housing must be 60% full', /housing filled/.test(raiseBlocked(home) ?? ''), raiseBlocked(home) ?? '');
    grant(A, 'DEV_EASY_FILL'); finishDevelopmentWorks(world);
    check('half full is enough with Housing Expansion Protocols', raiseBlocked(home) === null, raiseBlocked(home) ?? '');
    for (const id of ['DEV_CHEAP_RAISE', 'DEV_FAST_RAISE', 'DEV_CHEAP_UPKEEP', 'DEV_CALM', 'DEV_OUTPUT', 'DEV_FOOD'] as PerkId[]) grant(A, id);
    finishDevelopmentWorks(world);
    const cost = raiseCost(home), fx = devEffects(home);
    check('raising costs a fifth less', cost.credits === Math.round(plain.cost.credits * 0.8) && cost.metals === Math.round(plain.cost.metals * 0.8), `${plain.cost.credits} → ${cost.credits} credits`);
    check('and takes a quarter less time', cost.seconds === Math.round(plain.cost.seconds * 0.75), `${plain.cost.seconds}s → ${cost.seconds}s`);
    check('upkeep is a fifth lower', fx.upkeep === Math.round(plain.fx.upkeep * 0.8), `${plain.fx.upkeep} → ${fx.upkeep}`);
    check('half the unrest', fx.stability === plain.fx.stability / 2, `${plain.fx.stability} → ${fx.stability}`);
    check('more of the food survives', fx.foodMult > plain.fx.foodMult && fx.foodMult < 1, `${plain.fx.foodMult} → ${fx.foodMult.toFixed(3)}`);
    check('more output', fx.outputMult > plain.fx.outputMult, `${plain.fx.outputMult} → ${fx.outputMult.toFixed(3)}`);

    const c0 = reserves.CREDITS;
    executeOrder(world, 'DEV_RAISE_WORLD', { planetId: home.id }, A);
    check('the order charges the cheaper price and the works run the shorter time',
        c0 - reserves.CREDITS === cost.credits && home.development.raising?.completesAt - home.development.raising?.startedAt === cost.seconds,
        `${c0 - reserves.CREDITS} credits, ${home.development.raising?.completesAt - home.development.raising?.startedAt}s`);
    delete home.development.raising;
    reserves.CREDITS = 1_000_000;
    const before = reserves.CREDITS;
    tickDevelopment(world);
    const bill = world.economy.factions.get(A).lastDevUpkeep;
    check('the upkeep bill is the cheaper one', bill?.paid > 0 && before - reserves.CREDITS === bill.paid && bill.credits < [...world.construction.planets.values()].filter((p: any) => p.ownerId === A).reduce((s: number, p: any) => s + rung(p.development?.tier ?? 0).upkeep, 0), JSON.stringify(bill));
}

say('\n3. Edges, as numbers');
{
    const none = groundEdge(world, A, B);
    check('no research, no edge', none.points === 3 && none.recon === 0.8 && !none.freeScout && !none.quickReserve && none.reserveShare === 0.35, JSON.stringify(none));
    for (const id of ['WAR_FOURTH_POINT', 'WAR_SCOUTS', 'WAR_FREE_SCOUT', 'WAR_QUICK_RESERVE', 'WAR_BIG_RESERVE'] as PerkId[]) grant(A, id);
    const full = groundEdge(world, A, B);
    check('all five show', full.points === 4 && full.recon === 0.9 && full.freeScout && full.quickReserve && full.reserveShare === 0.5, JSON.stringify(full));
    grant(B, 'WAR_VEIL');
    check("the enemy's deception blunts the scouts", groundEdge(world, A, B).recon === 0.75 && groundEdge(world, B, A).recon === 0.8, `${groundEdge(world, A, B).recon}`);
    check('a defender with the research opens with more will', defenderStayingPower({ fortificationLevel: 1, strongpoints: [], capitalRank: null, commander: 'player', resolve: 10 })
        - defenderStayingPower({ fortificationLevel: 1, strongpoints: [], capitalRank: null, commander: 'player' }) === 10);
}

say('\n4. A battle');
{
    grant(A, 'WAR_ATTRITION');
    grant(B, 'WAR_RESOLVE');
    const planet: any = [...world.construction.planets.values()].find((p: any) => p.ownerId === B && !p.siege);
    for (const f of world.movement.fleets.values() as Iterable<any>) {
        if (f.factionId === B && f.currentSystemId === planet.systemId) f.currentSystemId = 'probe-elsewhere';
    }
    planet.garrison = defaultGarrison(planet, B, { INFANTRY: 2600, ANTI_ARMOR: 400, ARTILLERY: 250 }, 1);
    registerActOfWar(world, A, B);
    const template: any = [...world.movement.fleets.values()].find((f: any) => f.factionId === A);
    world.movement.fleets.set('perk-fleet', {
        ...template, id: 'perk-fleet', factionId: A, name: 'perk', currentSystemId: planet.systemId, destinationSystemId: null,
        orbitingPlanetId: null, strength: 1, basePower: 400, composition: { cruiser: 9 }, transportedArmyIds: ['perk-army'],
    });
    if (!world.movement.armies) world.movement.armies = new Map();
    world.movement.armies.set('perk-army', {
        id: 'perk-army', factionId: A, name: 'perk', currentPlanetId: null, currentSystemId: planet.systemId, transportFleetId: 'perk-fleet',
        composition: { INFANTRY: 2600, ARMOR: 400, ARTILLERY: 250 }, stance: 'fortified', strength: 1, basePower: 100, supplyLevel: 1, morale: 100,
    });
    for (let i = 0; i < 120 && !planet.siege; i++) {
        executeOrder(world, 'MIL_INVASION_PLANET', { fleetId: 'perk-fleet', planetId: planet.id, systemId: planet.systemId }, A);
    }
    processSieges(world);
    const siege = planet.siege;
    const war = siege?.districts;
    check('the invasion is on', !!war?.formations?.length);
    const surface = generateSurface(planet.id, planet.planetType, planet.tags);
    const round = () => siege.cycleCount + 1;
    const order = (who: string, payload: Record<string, unknown>) => executeOrder(world, 'MIL_COMMAND_ORDER', { planetId: planet.id, ...payload }, who);
    war.reserveAuto = { attacker: true, defender: true };

    check('the worker writes both edges onto the board', war.edges?.attacker?.points === 4 && war.edges?.defender?.points === 3, JSON.stringify(war.edges));
    check('the attacker has four points to spend, the defender three', pointsLeft(war, 'attacker', round()) === 4 && pointsLeft(war, 'defender', round()) === 3);
    const seenByB = fogView(surface, war, 'defender', siege.cycleCount, siege.orbit?.holder) as any;
    check('each side is served only its own edge', !!seenByB.edges?.defender && !seenByB.edges?.attacker && (GROUND_SECRET_FIELDS as readonly string[]).includes('edges'));

    // A defender's research in the opening will.
    const withTech = siege.will?.defender?.max;
    revoke(B, 'WAR_RESOLVE'); delete siege.will; processSieges(world);
    const without = siege.will?.defender?.max;
    check('the defender opened with 6 more will for its research', withTech - without === 6, `${without} → ${withTech}`);

    // The first look is free; the second costs.
    const enemySector = (war.formations as Formation[]).find(f => f.side === 'defender' && f.strength > 0)!.sectorIndex;
    order(A, { kind: 'recon', sectorIndex: enemySector });
    check('the first look of the round is free', findingsOf(war, 'attacker', round()).length === 1 && pointsLeft(war, 'attacker', round()) === 4, why(A));
    const other = surface.sectors.find(s => s.index !== enemySector && s.terrain !== 'ocean')!.index;
    order(A, { kind: 'recon', sectorIndex: other });
    check('the second costs a point', findingsOf(war, 'attacker', round()).length === 2 && pointsLeft(war, 'attacker', round()) === 3, why(A));

    // A reserve with no forming-up round.
    const spare = (war.formations as Formation[]).filter(f => f.side === 'attacker' && !holdBlocked(war, 'attacker', f.id)).sort((a, b) => a.strength - b.strength)[0];
    if (spare) {
        const from = spare.sectorIndex;
        order(A, { hold: spare.id });
        check('pulled back and formed up the same round', reserveOf(war, 'attacker').length === 1 && formedUp(war, 'attacker', round()).length === 1);
        order(A, { commit: from });
        check('and committed the same round', war.reserveCommit?.attacker?.round === round(), why(A));
        const theirs = (war.formations as Formation[]).filter(f => f.side === 'defender' && !holdBlocked(war, 'defender', f.id)).sort((a, b) => a.strength - b.strength)[0];
        if (theirs) {
            order(B, { hold: theirs.id });
            check('the defender, without the research, still waits a round', formedUp(war, 'defender', round()).length === 0 && edgeOf(war, 'defender').quickReserve === false);
        }
    } else check('the attacker has a piece it can pull back', false);

    // Attrition doctrine in the defender's will report.
    let seen = false, fought = false, wrongSide = false;
    for (let r = 0; r < 12 && planet.siege && !seen; r++) {
        const before = planet.siege.cycleCount;
        for (let i = 0; i < 40 && planet.siege && planet.siege.cycleCount === before; i++) { aiCommandGroundWars(world); processSieges(world); world.nowSeconds += 75; }
        const rep = planet.siege?.willReport;
        if (rep?.defender?.reasons?.some((x: any) => x.label === 'Exhaustion')) fought = true;
        seen = !!rep?.defender?.reasons?.some((x: any) => x.label === 'Enemy attrition doctrine' && x.delta === -1);
        if (rep?.attacker?.reasons?.some((x: any) => x.label === 'Enemy attrition doctrine')) wrongSide = true;
    }
    check("the attacker's attrition doctrine costs the defender will in a fought round", seen, fought ? 'fought' : 'no round was fought');
    check('and never the attacker', !wrongSide);
}

quiet.restore();
say(failures ? `\n${failures} check(s) FAILED` : '\nAll checks passed.');
process.exit(failures ? 1 : 0);
