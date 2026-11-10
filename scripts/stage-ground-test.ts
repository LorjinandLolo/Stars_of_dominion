// scripts/stage-ground-test.ts
// Dev only: stage a ground-war playtest at Sha Gaura (Vektori's capital) in the
// dev world. The player attacks as Aurelian (DEV 1); Vektori defends.
//
//   Level 1, ground contact: a Vektori force dug in on Sha Gaura II, an empty
//            world. Aurelian's Vanguard waits aboard the fleet overhead; landing
//            it there starts a field battle on the 64-district board.
//   Level 2, planet siege:   Sha Gaura gets a real garrison. Aurelian's Main
//            Body waits aboard; the Invade order on Sha Gaura starts the siege.
//
// The worker must be STOPPED: this loads the world, edits it and saves it, and
// a running worker would overwrite the save. Fixed ids, so it is safe to re-run
// (a re-run puts the forces back as staged). Start the worker afterwards with
// SIEGE_CYCLE_TICKS=6 for 30-second cycles.
//
//   Rematch (after Sha Gaura has fallen): Vektori resettles Sha Gaura II with
//            a garrison, its field army still there; a fresh Aurelian Second
//            Wave waits aboard. Invade Sha Gaura II to start the siege.
//
// Run:  npx tsx scripts/stage-ground-test.ts [rematch]

import { loadWorld, saveWorldState } from './game-loop';
import { unitConfigFor } from '../lib/combat/ship-registry';
import { defaultGarrison } from '../lib/combat/siege/garrison';
import { extractFactionShard } from '../lib/persistence/save-service';
import { prisma } from '../lib/db';

const SYSTEM = 'alpha-fe148b9a69a680fa14a3';
const CAPITAL = 'planet-alpha-fe148b9a69a680fa14a3';
const FIELD = 'planet-alpha-fe148b9a69a680fa14a3-colony-1';
const ATTACKER = 'faction-aurelian';
const DEFENDER = 'faction-vektori';
const CARRIER = 'dev-siege-fleet-1792710356136';

const L1_DEFENDERS = { INFANTRY: 120, ARMOR: 20, ARTILLERY: 20 };
const L1_ATTACKERS = { INFANTRY: 140, ARMOR: 30, AIRBORNE: 20 };
const L2_GARRISON = { INFANTRY: 300, ARMOR: 60, ARTILLERY: 40, ANTI_ARMOR: 30, MILITIA: 100 };
const L2_ATTACKERS = { INFANTRY: 450, ARMOR: 100, ARTILLERY: 60, AIRBORNE: 40, SPECIAL_OPS: 20 };

const powerOf = (comp: Record<string, number>) =>
    Object.entries(comp).reduce((s, [k, n]) => s + n * (unitConfigFor(k)?.power ?? 5), 0);

function army(world: any, id: string, factionId: string, name: string, composition: Record<string, number>, place: Record<string, unknown>) {
    world.movement.armies.set(id, {
        id, factionId, name,
        currentSystemId: SYSTEM,
        composition: { ...composition },
        stance: 'fortified', strength: 1.0, basePower: powerOf(composition),
        supplyLevel: 1.0, morale: 100, leaderId: undefined,
        ...place,
    });
}

// Even numbers behind fortification 2: long enough to play a few dozen rounds.
const REMATCH_GARRISON = { INFANTRY: 480, ARMOR: 70, ARTILLERY: 70, ANTI_ARMOR: 60, MILITIA: 120 };
const REMATCH_ATTACKERS = { INFANTRY: 540, ARMOR: 110, ARTILLERY: 70, AIRBORNE: 60, SPECIAL_OPS: 20 };

async function saveWithShard(world: any) {
    await saveWorldState(world, true);
    // Fleets live in the faction shards, which saveWorldState does not write:
    // without this the carrier forgets what it is carrying.
    const shard = extractFactionShard(world, ATTACKER);
    await prisma.gameFactionShard.upsert({
        where: { id: ATTACKER },
        update: { factionId: ATTACKER, data: shard },
        create: { id: ATTACKER, factionId: ATTACKER, data: shard },
    });
}

async function rematch(world: any) {
    const carrier = world.movement.fleets.get(CARRIER);
    const field = world.construction.planets.get(FIELD);
    if (!carrier || !field) throw new Error('Dev world is not the expected one (carrier or Sha Gaura II missing).');
    if (carrier.currentSystemId !== SYSTEM || carrier.destinationSystemId) throw new Error(`${carrier.name} is not parked at Sha Gaura.`);
    if (field.siege) throw new Error('A siege is already running on Sha Gaura II.');
    // Re-runnable: if Aurelian won the last rematch, the world goes back to Vektori.
    if (field.ownerId && field.ownerId !== DEFENDER && field.ownerId !== ATTACKER) throw new Error(`Sha Gaura II belongs to ${field.ownerId}.`);

    field.ownerId = DEFENDER;
    field.garrison = defaultGarrison(field, DEFENDER, REMATCH_GARRISON, 2);
    army(world, 'army-test-aurelian-second', ATTACKER, 'Second Wave', REMATCH_ATTACKERS, { currentPlanetId: null, transportFleetId: CARRIER });
    carrier.transportedArmyIds = [...new Set([...(carrier.transportedArmyIds ?? []), 'army-test-aurelian-second'])];
    carrier.orbitingPlanetId = FIELD;

    await saveWithShard(world);
    console.log('Rematch staged on Sha Gaura II:');
    console.log(`  Vektori garrison ${field.garrison.garrisonTroops} (fortification 2); Aurelian Second Wave ${Object.values(REMATCH_ATTACKERS).reduce((a, b) => a + b, 0)} aboard ${carrier.name}`);
}

async function main() {
    const world: any = await loadWorld();
    if (process.argv[2] === 'rematch') { await rematch(world); process.exit(0); }
    const carrier = world.movement.fleets.get(CARRIER);
    const capital = world.construction.planets.get(CAPITAL);
    const field = world.construction.planets.get(FIELD);
    if (!carrier || !capital || !field) throw new Error('Dev world is not the expected one (carrier, Sha Gaura or Sha Gaura II missing).');
    if (carrier.currentSystemId !== SYSTEM || carrier.destinationSystemId) throw new Error(`${carrier.name} is not parked at Sha Gaura.`);
    if (capital.siege || field.siege) throw new Error('A siege is already running at Sha Gaura: let it finish before re-staging.');
    if (field.ownerId) throw new Error('Sha Gaura II is owned; level 1 needs it empty.');

    // Level 1: Vektori already holds the field, dug in for a while.
    army(world, 'army-test-vektori-field', DEFENDER, 'Sha Gaura Field Guard', L1_DEFENDERS, {
        currentPlanetId: FIELD, transportFleetId: null, stationedAt: world.nowSeconds - 4 * 3600, dugIn: 0.3,
    });
    // Aurelian's two landing forces, aboard the fleet overhead.
    army(world, 'army-test-aurelian-vanguard', ATTACKER, 'Vanguard', L1_ATTACKERS, { currentPlanetId: null, transportFleetId: CARRIER });
    army(world, 'army-test-aurelian-main', ATTACKER, 'Main Body', L2_ATTACKERS, { currentPlanetId: null, transportFleetId: CARRIER });
    carrier.transportedArmyIds = [...new Set([...(carrier.transportedArmyIds ?? []), 'army-test-aurelian-vanguard', 'army-test-aurelian-main'])];
    carrier.orbitingPlanetId = CAPITAL;

    // Level 2: the capital's standing defence.
    capital.garrison = defaultGarrison(capital, DEFENDER, L2_GARRISON, 2);

    await saveWithShard(world);
    console.log('Staged at Sha Gaura:');
    console.log(`  Level 1  Vektori ${Object.values(L1_DEFENDERS).reduce((a, b) => a + b, 0)} dug in on Sha Gaura II; Aurelian Vanguard ${Object.values(L1_ATTACKERS).reduce((a, b) => a + b, 0)} aboard ${carrier.name}`);
    console.log(`  Level 2  Sha Gaura garrison ${capital.garrison.garrisonTroops} (fortification 2); Aurelian Main Body ${Object.values(L2_ATTACKERS).reduce((a, b) => a + b, 0)} aboard`);
    process.exit(0);
}

main().catch(e => { console.error(e); process.exit(1); });
