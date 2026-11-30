// scripts/development-probe.ts
// The development ladder (lib/development/ladder.ts), through the worker's own
// order handler and the strategic tick's development step.
//
//   - thirteen rungs, each one more city than the last;
//   - a world that predates the ladder lands on the rung its districts justify
//     and its housing does not move;
//   - raising needs districts, people and infrastructure, costs credits and
//     metals, takes time, and cannot be done under siege;
//   - a higher rung: more housing, more output, less food, upkeep, a longer
//     fight for whoever invades;
//   - small bodies stop early; a glassed world falls off the ladder;
//   - an AI empire raises its own worlds.
//
// Run:  npx tsx scripts/development-probe.ts

import { bootSoakWorld, empireIds, quietConsole, seedSimulation } from './soak-harness';
import { executeOrder } from './game-loop';
import { tickDevelopment } from '../lib/development/development-service';
import {
    LADDER, RAISE_POP_FILL, TOP_TIER, builtDistricts, devEffects, districtsNeeded, ensureDevelopment, inferTier, raiseBlocked, raiseChecks, rung, tierOf,
} from '../lib/development/ladder';
import { recalculatePlanetStats } from '../lib/construction/recalculation';
import { defenderStayingPower, expectedFight } from '../lib/combat/siege/will';
import { adminStatus } from '../lib/government/admin-capacity';
import { BUILDINGS } from '../data/buildings';

seedSimulation('development');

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
world.claimedFactionIds = [A];
const why = () => world.economy.factions.get(A)?.lastOrderError?.reason ?? '';
const reserves = world.economy.factions.get(A).reserves as Record<string, number>;

say('\n1. The ladder itself');
check('at least twelve rungs', LADDER.length >= 12, `${LADDER.length}`);
const rising = (key: 'popMult' | 'outputMult' | 'will' | 'upkeep' | 'credits' | 'seconds' | 'districts' | 'footprint' | 'cityFight' | 'levyMult') =>
    LADDER.every((r, i) => i === 0 || r[key] >= LADDER[i - 1][key]);
check('every rung houses, makes and costs at least as much as the one below', rising('popMult') && rising('outputMult') && rising('upkeep') && rising('credits') && rising('seconds'));
check('every rung is harder to take', rising('will') && rising('cityFight') && rising('levyMult'));
check('every rung is more city to look at', rising('footprint') && rising('districts'));
check('food falls as the city spreads', LADDER.every((r, i) => i === 0 || r.foodMult <= LADDER[i - 1].foodMult) && rung(TOP_TIER).foodMult < 0.1);
check('the top rung is the whole planet', rung(TOP_TIER).footprint === 1 && rung(TOP_TIER).districts === 1, rung(TOP_TIER).name);
say(`      ${LADDER.map(r => `${r.tier} ${r.name}`).join(' · ')}`);

say('\n2. A world that predates the ladder');
const home: any = [...world.construction.planets.values()].find((p: any) => p.ownerId === A);
const capBefore = home.popCapacity;
delete home.development;
const inferred = inferTier(home);
tickDevelopment(world);
check('it is placed on the rung its districts justify, a capital no lower than Province', home.development?.tier === Math.max(5, inferred), `${builtDistricts(home)} districts built → rung ${home.development?.tier} ${rung(home.development?.tier ?? 0).name}`);
check('its housing does not move', home.popCapacity === capBefore, `${capBefore} → ${home.popCapacity}`);

say('\n3. Raising a world');
const blank = (n: number) => {
    // A working building on the first n districts, whatever is cheapest to stand there.
    const def = BUILDINGS[0];
    home.tiles.forEach((t: any, i: number) => {
        if (i < n) { t.buildingId = t.buildingId ?? def.id; t.constructionState = 'active'; }
        else if (i >= n) { t.buildingId = null; t.constructionState = 'empty'; }
    });
};
blank(2);
home.development = { tier: 2, basePopCapacity: 100 };
home.popCapacity = 115;
home.population = 10;
home.infrastructureLevel = 1;
reserves.CREDITS = 1_000_000; reserves.METALS = 1_000_000;
executeOrder(world, 'DEV_RAISE_WORLD', { planetId: home.id }, A);
check('not without the districts and the people', /districts built|housing filled/.test(why()) && !home.development.raising, why());
blank(districtsNeeded(home, 3) + 2);
home.population = home.popCapacity * RAISE_POP_FILL + 1;
check('the checklist says what is met', raiseChecks(home).every(c => c.ok), raiseChecks(home).map(c => `${c.label} ${c.have}/${c.need}`).join(', '));
reserves.CREDITS = 10;
executeOrder(world, 'DEV_RAISE_WORLD', { planetId: home.id }, A);
check('not without the money', /costs/.test(why()) && !home.development.raising, why());
reserves.CREDITS = 1_000_000;
const c0 = reserves.CREDITS, m0 = reserves.METALS;
executeOrder(world, 'DEV_RAISE_WORLD', { planetId: home.id }, A);
const next = rung(3);
check('the works begin and are paid for', !!home.development.raising && c0 - reserves.CREDITS === next.credits && m0 - reserves.METALS === next.metals,
    `${c0 - reserves.CREDITS} credits, ${m0 - reserves.METALS} metals`);
executeOrder(world, 'DEV_RAISE_WORLD', { planetId: home.id }, A);
check('one set of works at a time', /already under way/.test(why()), why());
tickDevelopment(world);
check('the world does not go up before the works are done', home.development.tier === 2);
world.nowSeconds += next.seconds + 1;
tickDevelopment(world);
check('then it does', home.development.tier === 3 && !home.development.raising, rung(home.development.tier).name);
check('and houses more people', home.popCapacity === Math.round(100 * next.popMult), `${home.popCapacity}`);
home.siege = { fake: true };
check('not while it is being fought over', /fought over/.test(raiseBlocked(home) ?? ''), raiseBlocked(home) ?? '');
home.siege = null;

say('\n4. What a rung does');
{
    const at = (tier: number) => { home.development = { tier, basePopCapacity: 100 }; return recalculatePlanetStats(home, world.nowSeconds); };
    const low = at(3), high = at(11);
    const made = (s: any) => s.metalsOutput + s.chemicalsOutput + s.energyOutput + s.researchOutput + s.manpowerOutput;
    check('a hive world gets more out of the same buildings', made(high) > made(low) || made(low) === 0, `${made(low).toFixed(0)} → ${made(high).toFixed(0)}`);
    check('and grows less of its own food', high.foodOutput < low.foodOutput || low.foodOutput === 0, `${low.foodOutput.toFixed(0)} → ${high.foodOutput.toFixed(0)}`);
    const profile = (development: number) => defenderStayingPower({ fortificationLevel: 1, strongpoints: ['capital'], capitalRank: null, commander: 'empire_ai', development });
    check('an outpost is no harder to take than before', profile(1) === profile(0));
    check('a city-planet is a far longer fight', profile(TOP_TIER) - profile(1) >= 30, `${profile(1)} → ${profile(TOP_TIER)} will`);
    check('and the invader is warned', expectedFight(profile(TOP_TIER)).label !== expectedFight(profile(1)).label, `${expectedFight(profile(1)).label} → ${expectedFight(profile(TOP_TIER)).label}`);
    const planets = [...world.construction.planets.values()];
    home.development = { tier: 3, basePopCapacity: 100 };
    const before = adminStatus(planets as any, A).capacity;
    home.development = { tier: TOP_TIER, basePopCapacity: 100 };
    check('a great city lends administration', adminStatus(planets as any, A).capacity === before + rung(TOP_TIER).admin, `${before} → ${adminStatus(planets as any, A).capacity} systems`);

    reserves.CREDITS = 5000;
    home.stability = 60;
    tickDevelopment(world);
    const bill = world.economy.factions.get(A).lastDevUpkeep;
    check('the city is paid for every cycle', bill?.credits >= rung(TOP_TIER).upkeep && bill.paid === bill.credits, JSON.stringify(bill));
    reserves.CREDITS = 0;
    tickDevelopment(world);
    check('unpaid, the built-up worlds grow restless', home.stability < 60, `stability ${home.stability}`);
    reserves.CREDITS = 1_000_000;
}

say('\n5. Limits');
{
    home.development = { tier: 9, basePopCapacity: 100 };
    home.size = 'small';
    check('a small body stops early', /cannot grow past/.test(raiseBlocked(home) ?? ''), raiseBlocked(home) ?? '');
    delete home.size;
    home.development = { tier: TOP_TIER, basePopCapacity: 100 };
    check('nothing above a city-planet', /nothing above/.test(raiseBlocked(home) ?? ''));
    check('an unowned world is not on the ladder', tierOf({ ownerId: '' }) === 0 && devEffects({ ownerId: '' }).outputMult === 1);
}

say('\n6. An AI empire raises its own world');
{
    const B = ids[1];
    const theirs: any = [...world.construction.planets.values()].find((p: any) => p.ownerId === B);
    const r = world.economy.factions.get(B).reserves;
    r.CREDITS = 5_000_000; r.METALS = 5_000_000;
    ensureDevelopment(theirs);
    theirs.development = { tier: 2, basePopCapacity: Math.max(50, theirs.popCapacity) };
    const def = BUILDINGS[0];
    theirs.tiles.slice(0, 12).forEach((t: any) => { t.buildingId = t.buildingId ?? def.id; t.constructionState = 'active'; });
    theirs.population = theirs.popCapacity;
    theirs.siege = null;
    tickDevelopment(world);
    const queued = (world.aiOrderOutbox ?? []).filter((o: any) => o.actionId === 'DEV_RAISE_WORLD' && o.payload.planetId === theirs.id);
    check('it queues the order like a player', queued.length === 1, `${queued.length} queued`);
    for (const o of queued) executeOrder(world, o.actionId, o.payload, o.factionId);
    check('and the works begin', !!theirs.development.raising, raiseBlocked(theirs) ?? '');
}

quiet.restore();
say(failures ? `\n${failures} check(s) FAILED` : '\nAll checks passed.');
process.exit(failures ? 1 : 0);
