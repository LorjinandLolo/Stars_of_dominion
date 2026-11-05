// scripts/fleet-power-repair-probe.ts
// The one-off fleet power repair (lib/combat/fleet-power-repair.ts): fleets
// commissioned while an empty shell rated 100 lose the extra, everything else
// is left alone, and it runs once. Then a read-only dry run against the dev
// database lists what the worker will change on its next load.
//
// Run:  npx tsx scripts/fleet-power-repair-probe.ts

import dotenv from 'dotenv';
dotenv.config({ path: '.env.local' });
import { FLEET_POWER_REPAIR_ID, ratedFleetPower, repairFleetShellPower } from '../lib/combat/fleet-power-repair';
import { DEFAULT_DESIGNS, defaultDesignFor, resolveDesign, summarizeDesign } from '../lib/combat/ship-registry';

let failures = 0;
const results: string[] = [];
function check(label: string, ok: boolean, detail = ''): void {
    if (!ok) failures++;
    results.push(`  ${ok ? 'ok  ' : 'FAIL'}  ${label}${detail ? ` — ${detail}` : ''}`);
}

const std = (hull: string) => summarizeDesign(defaultDesignFor(hull)!, null).power;

async function main() {
    const picketRated = 10 + 3 * std('corvette') + std('destroyer');
    const fleets = new Map<string, any>([
        ['picket', { id: 'picket', factionId: 'f1', name: 'Belt Picket', composition: { corvette: 3, destroyer: 1 }, basePower: 152 }],
        ['empty', { id: 'empty', factionId: 'f1', name: 'Empty Task Force', composition: {}, basePower: 100 }],
        ['fresh', { id: 'fresh', factionId: 'f1', name: 'Fresh', composition: { corvette: 3, destroyer: 1 }, basePower: picketRated }],
        ['pirate', { id: 'pirate', factionId: 'pirates', name: 'Raider', composition: { interceptor: 2 }, basePower: 100 }],
        ['under', { id: 'under', factionId: 'f1', name: 'Under-rated', composition: { cruiser: 8 }, designCounts: { 'default-corvette': 2 }, basePower: 400 }],
        ['veteran', { id: 'veteran', factionId: 'f1', name: 'Within margin', composition: { cruiser: 1 }, basePower: 10 + std('cruiser') + 40 }],
    ]);
    const world: any = { movement: { fleets }, shipDesigns: new Map() };

    const report = repairFleetShellPower(world);
    const power = (id: string) => fleets.get(id).basePower;
    check('an old picket drops to what is aboard', power('picket') === picketRated, `${power('picket')} (rated ${picketRated})`);
    check('an empty shell drops to the shell rating', power('empty') === 10, `${power('empty')}`);
    check('a fleet already right is untouched', power('fresh') === picketRated);
    check('ships outside the registry are never rated', power('pirate') === 100);
    check('a fleet is never raised', power('under') === 400);
    check('a small surplus (experience, refits) is left alone', power('veteran') === 10 + std('cruiser') + 40);
    check('the report names what changed', report.fixed.map(f => f.fleetId).sort().join() === 'empty,picket', report.fixed.map(f => f.fleetId).join());
    check('it records itself', world.appliedRepairs.includes(FLEET_POWER_REPAIR_ID));
    fleets.get('fresh').basePower = 500;
    check('and runs once', !repairFleetShellPower(world).applied && power('fresh') === 500);

    const custom = { id: 'd-1', factionId: 'f1', hullId: 'cruiser', components: DEFAULT_DESIGNS.find(d => d.hullId === 'cruiser')!.components, name: 'Mine' } as any;
    const rated = ratedFleetPower({ composition: { cruiser: 2 }, designCounts: { 'd-1': 2 } }, id => resolveDesign(id, 'f1', [custom]));
    check('a faction design is rated by its own summary', rated === 10 + 2 * summarizeDesign(custom, null).power, `${rated}`);

    // ── Dry run on the dev database (read-only) ──────────────────────────────
    try {
        const { prisma } = await import('../lib/db');
        const shards = await prisma.gameFactionShard.findMany();
        const dry: any = { movement: { fleets: new Map() }, shipDesigns: new Map() };
        for (const s of shards) {
            const d = JSON.parse(s.data);
            for (const f of d.fleets ?? []) dry.movement.fleets.set(f.id, { ...f, factionId: f.factionId ?? s.factionId });
            for (const des of d.shipDesigns ?? d.designs ?? []) if (des?.id) dry.shipDesigns.set(des.id, des);
        }
        const plan = repairFleetShellPower(dry);
        results.push(`\n  dev database: ${dry.movement.fleets.size} fleets, ${plan.fixed.length} would change`);
        for (const f of plan.fixed) results.push(`    ${f.name}: ${f.from} -> ${f.to}`);
    } catch (e: any) {
        results.push(`\n  dev database dry run skipped: ${e.message}`);
    }

    console.log(results.join('\n'));
    console.log(`\n${results.filter(r => r.includes('ok  ') || r.includes('FAIL')).length - failures} passed, ${failures} failed.`);
    process.exit(failures ? 1 : 0);
}

main().catch(e => { console.error(e); process.exit(1); });
