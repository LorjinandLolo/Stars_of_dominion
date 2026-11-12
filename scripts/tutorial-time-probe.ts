// scripts/tutorial-time-probe.ts
// How long does the campaign take a new player, in real minutes? Adds up the
// waits the game imposes on each goal (builds, flights, surveys, the raid), for
// every empire's start, and fails when the slowest start is over budget. Reading
// and clicking are on top: the budget leaves room for them.
//
// Run:  npx tsx scripts/tutorial-time-probe.ts

import { bootSoakWorld, empireIds, quietConsole, seedSimulation } from './soak-harness';
import { executeOrder } from './game-loop';
import { grantStarterKits } from '../lib/start/starter-kit';
import { issueMoveOrder } from '../lib/movement/movement-service';
import { EXPLORER_TIME_FACTOR } from '../lib/combat/civilian-ships';
import { CAMPAIGN_MINUTES, FIRST_WEEK_GOALS, campaignMinutesLeft, deepLinkFor } from '../lib/goals/first-week-goals';
import { RAID_PATIENCE, tickCampaignRaids } from '../lib/goals/campaign-raid';
import { processSectorCombats } from '../lib/combat/combat-manager';
import { TOURS } from '../lib/tutorial/tutorial-data';
import { SIM_SECONDS_PER_REAL_SECOND } from '../lib/time/time-config';
import config from '../lib/movement/movement-config.json';

/** Seconds a new player spends on one card of the first tour. */
const READ_SECONDS_PER_TOUR_STEP = 10;
/** Of a goal's minutes, at least this much must be left for reading and clicking once its wait is paid. */
const HANDS_MINUTES = 0.5;

/** The worker loops every 5 real seconds. */
const LOOP_SIM_SECONDS = 5 * SIM_SECONDS_PER_REAL_SECOND;

const realMin =(sim: number) => sim / SIM_SECONDS_PER_REAL_SECOND / 60;

async function main() {
    seedSimulation('tutorial-time');
    const realLog = console.log;
    quietConsole();
    const world: any = bootSoakWorld();
    const empires = empireIds(world);
    world.claimedFactionIds = [...empires];
    grantStarterKits(world);
    world.firstWeekGoals = new Map();

    const campaign = FIRST_WEEK_GOALS.filter(g => g.phase !== 'next');
    const surveyGoal = campaign.find(g => g.id === 'survey_three');
    const rows: string[] = [];
    const lost: string[] = [];
    let worst = 0;
    const worstWait: Record<string, number> = { survey_three: 0, commission_ships: 0, repel_raid: 0 };

    for (const me of empires) {
        const faction = world.economy.factions.get(me);
        const home = faction.capitalSystemId;
        const capital: any = [...world.construction.planets.values()].find((p: any) => p.ownerId === me && p.systemId === home);
        if (!capital) continue;
        for (const k of Object.keys(faction.reserves)) faction.reserves[k] = 10_000_000;

        // Surveys: fly the starter explorer where the goal card points, one after another.
        let survey = 0;
        if (surveyGoal) {
            const vis = world.movement.factionVisibility.get(me) ?? {};
            world.movement.factionVisibility.set(me, vis);
            let explorer: any = world.movement.fleets.get(`fleet-${me}-scout-1`);
            for (let i = 0; i < surveyGoal.target && explorer; i++) {
                const target = deepLinkFor(world, me, 'survey_three').selectSystemId;
                if (!target) break;
                const moved: any = issueMoveOrder(explorer, target, 'hyperlane', world.movement);
                survey += Number(moved.etaSeconds) || 0;
                survey += config.exploration.surveyDurationSeconds * EXPLORER_TIME_FACTOR;
                explorer = { ...explorer, currentSystemId: target, destinationSystemId: null, plannedPath: [] };
                vis[target] = { ...(vis[target] ?? {}), revealStage: 'surveyed' };
            }
        }

        // The first warship, through the real order.
        world.combat.recruitmentJobs = [];
        executeOrder(world, 'MIL_BUILD_FLEET', { planetId: capital.id, systemId: home, reserve: true, recruitUnitType: 'CORVETTE' }, me);
        const job = (world.combat.recruitmentJobs ?? []).find((j: any) => j.factionId === me);
        const warship = job ? job.completesAt - world.nowSeconds : NaN;

        // The raid, fought by that one warship in the capital's reserve, on the worker's 5-second loop.
        world.combat.recruitmentJobs = [];
        world.firstWeekGoals.set(me, { index: 0, completedAt: Object.fromEntries(FIRST_WEEK_GOALS.slice(0, FIRST_WEEK_GOALS.findIndex(g => g.id === 'repel_raid')).map(g => [g.id, 1])) });
        const reserve: any = [...world.movement.fleets.values()].find((f: any) => f.reserveOf === capital.id);
        if (reserve) Object.assign(reserve, { composition: { corvette: 1 }, basePower: 12, strength: 1 });
        const raidStart = world.nowSeconds;
        let raid = NaN;
        for (let loop = 0; loop < 400; loop++) {
            tickCampaignRaids(world);
            if (capital.campaignRaid?.done) { raid = world.nowSeconds - raidStart; break; }
            processSectorCombats(world);
            world.nowSeconds += LOOP_SIM_SECONDS;
        }
        const won = !world.movement.fleets.has(`pirate-campaign-${me}`) && !!reserve && world.movement.fleets.has(reserve.id);
        world.activeCombats.clear();
        world.nowSeconds = raidStart;

        const total = survey + warship + raid;
        worst = Math.max(worst, total);
        worstWait.survey_three = Math.max(worstWait.survey_three, survey);
        worstWait.commission_ships = Math.max(worstWait.commission_ships, warship);
        worstWait.repel_raid = Math.max(worstWait.repel_raid, raid);
        if (!won) lost.push(me);
        rows.push(`  ${me.padEnd(28)} surveys ${realMin(survey).toFixed(1)}m  warship ${realMin(warship).toFixed(1)}m  raid ${realMin(raid).toFixed(1)}m${won ? '' : ' (not won)'}  waits ${realMin(total).toFixed(1)}m`);
    }

    const tourSteps = TOURS.screen.steps.length;
    const tour = tourSteps * READ_SECONDS_PER_TOUR_STEP / 60;
    const goals = campaignMinutesLeft({});
    const minutesOf = (id: string) => campaign.find(g => g.id === id)?.minutes ?? 0;
    const fails: string[] = [];
    for (const g of campaign) if (!g.minutes) fails.push(`${g.id} has no minutes`);
    for (const [id, sim] of Object.entries(worstWait)) {
        if (!(realMin(sim) + HANDS_MINUTES <= minutesOf(id))) fails.push(`${id}: waits ${realMin(sim).toFixed(1)}m of its ${minutesOf(id)}m`);
    }
    if (lost.length) fails.push(`the first warship did not beat the raider for: ${lost.join(', ')}`);
    if (goals + tour > CAMPAIGN_MINUTES) fails.push(`goals ${goals}m + tour ${tour.toFixed(1)}m is over ${CAMPAIGN_MINUTES}m`);
    // The worst case: no warship at home, so the raider has to get bored.
    const unanswered = goals - minutesOf('repel_raid') + realMin(RAID_PATIENCE) + tour;
    if (unanswered > CAMPAIGN_MINUTES + 2) fails.push(`a raid nobody answers stretches the campaign to ${unanswered.toFixed(1)}m`);

    console.log = realLog;
    console.log('\ntutorial time probe (real minutes)\n' + rows.join('\n'));
    console.log(`\n  campaign goals: ${campaign.map(g => `${g.id} ${g.minutes}m`).join(', ')}`);
    console.log(`  first tour: ${tourSteps} steps, about ${tour.toFixed(1)}m`);
    console.log(`  slowest start waits ${realMin(worst).toFixed(1)}m; campaign ${goals}m + tour = ${(goals + tour).toFixed(1)}m of ${CAMPAIGN_MINUTES}m`);
    console.log(`  a raid nobody answers: ${unanswered.toFixed(1)}m`);
    const ok = !fails.length;
    console.log(ok ? '\nall ok' : '\nFAILED\n  ' + fails.join('\n  '));
    process.exit(ok ? 0 : 1);
}

main().catch(e => { process.stderr.write(`tutorial time probe crashed: ${e?.stack ?? e}\n`); process.exit(1); });
