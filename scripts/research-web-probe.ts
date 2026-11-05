// scripts/research-web-probe.ts
// The research tree as a web (Civilization-style): few roots, every tech
// reachable, a queue that walks the road to a far target, breakthroughs that
// pay research for deeds, and buildings that wait on the techs that open them.
// Pure checks first, then the real worker: orders through executeOrder and
// strategic ticks through the soak harness.
//
// Run:  npx tsx scripts/research-web-probe.ts

import { bootSoakWorld, empireIds, quietConsole, seedSimulation, stepSoak } from './soak-harness';
import { executeOrder } from './game-loop';
import { BOOST_SHARE, TechEngine, applyUnlock, registry } from '../lib/tech/engine';
import { MAX_QUEUE, fillSlotsFromQueue, researchPath } from '../lib/tech/queue';
import { checkBoosts } from '../lib/tech/boosts';
import { bumpMetric } from '../lib/tech/history-ledger';
import { validateTechUnlocks } from '../lib/tech/validation';
import { unlocksOf } from '../lib/tech/unlocks';
import { closedTechIds, forksOf } from '../lib/tech/forks';
import { StrategicAIService } from '../lib/ai/strategic-ai-service';
import { REFORM_COHESION_SHOCK, REFORM_CREDIT_SHARE, applyReform, planReform } from '../lib/tech/reform';
import { getGovernment } from '../lib/government/government-service';
import { POLITICAL_CAPITAL_COSTS } from '../lib/actions/political-costs';
import { peekBuffer } from '../lib/narrative/chronicle';
import '../lib/tech/techData';

let failures = 0;
const results: string[] = [];
function check(label: string, ok: boolean, detail = ''): void {
    if (!ok) failures++;
    results.push(`  ${ok ? 'ok  ' : 'FAIL'}  ${label}${detail ? ` — ${detail}` : ''}`);
}

/** Finish every running slot at once (the pure path; no worker). */
function finishSlots(state: any): void {
    for (const s of state.activeSlots) {
        if (!s.techId) continue;
        applyUnlock(state, s.techId);
        s.techId = null; s.status = 'empty'; s.ticksCompleted = 0; s.ticksRequired = 0;
    }
}

async function main() {
    const all = registry.getAll();

    // ── The data ─────────────────────────────────────────────────────────────
    const issues = validateTechUnlocks();
    check('tech data validates', issues.length === 0, issues.map(i => i.detail).join('; '));
    const roots = all.filter(t => !t.prerequisites?.length && !t.id.startsWith('emg_'));
    check('a handful of roots, not a flat list', roots.length <= 8, `${roots.length}: ${roots.map(r => r.id).join(', ')}`);
    const fresh = TechEngine.initPlayerState('probe');
    const unreachable = all.filter(t => !t.id.startsWith('emg_')).map(t => ({ t, p: researchPath(fresh, t.id) })).filter(x => x.p.error);
    check('every tech has a road from a fresh empire', unreachable.length === 0, unreachable.slice(0, 3).map(x => `${x.t.id}: ${x.p.error}`).join('; '));
    const deepest = Math.max(...all.filter(t => !t.id.startsWith('emg_')).map(t => researchPath(fresh, t.id).ids.length));
    check(`deepest road fits the queue (${MAX_QUEUE})`, deepest <= MAX_QUEUE, `${deepest}`);
    const crossDomain = all.filter(t => (t.prerequisites ?? []).some(p => registry.get(p)?.tree !== t.tree)).length;
    check('domains feed each other', crossDomain >= 25, `${crossDomain} techs need another domain`);
    check('a tech shows the building it opens', unlocksOf(registry.get('mil_t1_3')!).some(u => u.kind === 'building' && u.id === 'tank_foundry'));
    check('a tech shows the hull it opens', unlocksOf(registry.get('mil_t3_9')!).some(u => u.kind === 'hull'));
    check('a tech shows the order it opens', unlocksOf(registry.get('mil_t1_7')!).some(u => u.kind === 'order'));

    // ── The queue, pure ──────────────────────────────────────────────────────
    const target = 'mil_t3_4';
    const road = researchPath(fresh, target);
    check('the road ends at the target', road.ids.at(-1) === target, road.ids.join(' > '));
    const order = new Map(road.ids.map((id, i) => [id, i] as const));
    check('every prerequisite comes first', road.ids.every(id => (registry.get(id)!.prerequisites ?? []).every(p => (order.get(p) ?? -1) < order.get(id)!)));
    const s: any = TechEngine.initPlayerState('probe');
    s.researchQueue = [...road.ids];
    let steps = 0;
    while (!s.unlockedTechIds.includes(target) && steps++ < 40) {
        fillSlotsFromQueue(s, 0);
        if (!s.activeSlots.some((x: any) => x.techId)) break;
        finishSlots(s);
    }
    check('the queue walks the whole road', s.unlockedTechIds.includes(target), `${steps} steps, ${s.unlockedTechIds.length} unlocked`);
    check('and empties itself', (s.researchQueue ?? []).length === 0);

    // A council project on the road is adopted, one off it gives way, a crash is never taken.
    const c: any = TechEngine.initPlayerState('probe');
    c.unlockedTechIds.push('dip_t1_1');
    Object.assign(c, TechEngine.assignResearch(c, 'slot-1', 'dip_t1_3', 0));
    c.activeSlots[0].startedBy = 'council';
    c.researchQueue = researchPath(c, 'dip_t3_2').ids;
    fillSlotsFromQueue(c, 0);
    check('council work on the road is adopted, not replaced', c.activeSlots[0].techId === 'dip_t1_3' && !c.activeSlots[0].startedBy);
    const d: any = TechEngine.initPlayerState('probe');
    d.unlockedTechIds.push('dip_t1_1');
    Object.assign(d, TechEngine.assignResearch(d, 'slot-1', 'dip_t1_5', 0));
    d.activeSlots[0].startedBy = 'council';
    d.activeSlots[0].crash = true;
    d.researchQueue = researchPath(d, 'mil_t1_2').ids;
    fillSlotsFromQueue(d, 0);
    check('a crashed council slot is never taken', d.activeSlots[0].techId === 'dip_t1_5');
    d.activeSlots[0].crash = false;
    fillSlotsFromQueue(d, 0);
    check('council work off the road gives way to the queue', d.activeSlots[0].techId === 'mil_t1_1');
    // A prerequisite lost from under the queue (replaced council work, a reform) is put back.
    const q: any = TechEngine.initPlayerState('probe');
    applyUnlock(q, 'dip_t1_1'); applyUnlock(q, 'esp_t1_1'); applyUnlock(q, 'esp_t1_2');
    q.researchQueue = ['dip_t1_6', 'dip_t3_2'];
    fillSlotsFromQueue(q, 0);
    check('a lost prerequisite goes back into the queue', q.activeSlots[0].techId === 'dip_t1_3' && q.researchQueue.join() === 'dip_t1_6,dip_t3_2', `${q.activeSlots[0].techId}; ${q.researchQueue.join()}`);

    // ── Forks: one identity per lane, decided in era II ──────────────────────
    const forks = forksOf(all);
    check('one fork per lane', forks.size === 5 && [...forks.values()].every(f => f.tier === 2), [...forks.keys()].join(', '));
    const afterOvr = closedTechIds(all, forks.get('military_t2_path')!.options.filter(o => o.id !== 'mil_t2_ovr_1').map(o => o.id));
    check('Overwhelming Force closes the other military endings', afterOvr.has('mil_t4_pre_1') && afterOvr.has('mil_t4_adp_1') && !afterOvr.has('mil_t4_tot_1'));
    const endings: Record<string, string> = { mil_t4_tot_1: 'mil_t2_ovr_1', mil_t4_pre_1: 'mil_t2_pre_1', mil_t4_adp_1: 'mil_t2_adp_1', eco_t4_ind_1: 'eco_t2_ind_1', eco_t4_trd_1: 'eco_t2_trd_1', eco_t4_eff_1: 'eco_t2_eff_1', dip_t4_coa_1: 'dip_t2_all_1', dip_t4_shd_1: 'dip_t2_man_1', dip_t4_lon_1: 'dip_t2_opp_1', inf_t4_mac_1: 'inf_t2_ind_1', inf_t4_uto_1: 'inf_t2_wel_1', inf_t4_hyp_1: 'inf_t2_spc_1', esp_t4_omn_1: 'esp_t2_int_1', esp_t4_obf_1: 'esp_t2_dec_1', esp_t4_man_1: 'esp_t2_sub_1' };
    const wrongEnding = Object.entries(endings).filter(([end, path]) => !researchPath(fresh, end).ids.includes(path));
    check('every era IV ending runs through its own era II path', wrongEnding.length === 0, wrongEnding.map(([e]) => e).join(', '));
    const twoOptions = researchPath(fresh, 'esp_t3_9');
    check('a road may not need two options of one fork', !twoOptions.error, twoOptions.error ?? '');
    const w: any = TechEngine.initPlayerState('probe');
    for (const t of all.filter(t => t.tree === 'military' && t.tier === 1)) for (const id of researchPath(w, t.id).ids) applyUnlock(w, id);
    w.researchQueue = researchPath(w, 'mil_t2_ovr_3').ids;
    fillSlotsFromQueue(w, 0);
    check('the queue waits at a fork instead of choosing', !w.activeSlots.some((s: any) => s.techId) && w.researchQueue[0] === 'mil_t2_ovr_1', w.researchQueue.join(', '));
    Object.assign(w, TechEngine.assignResearch(w, 'slot-1', 'mil_t2_ovr_1', 0));
    finishSlots(w);
    fillSlotsFromQueue(w, 0);
    check('and goes on once the player chose', w.activeSlots[0].techId === 'mil_t2_ovr_3', w.activeSlots[0].techId ?? 'idle');

    // ── Doctrinal reform, pure ───────────────────────────────────────────────
    const r: any = TechEngine.initPlayerState('probe');
    for (const t of all.filter(t => t.tree === 'military' && t.tier === 1)) for (const id of researchPath(r, t.id).ids) applyUnlock(r, id);
    const modsBefore = JSON.stringify(r.globalModifiers);
    for (const id of ['mil_t2_ovr_1', 'mil_t2_ovr_3']) { Object.assign(r, TechEngine.assignResearch(r, 'slot-1', id, 0)); finishSlots(r); }
    check('nothing to reform while undecided', !!planReform(TechEngine.initPlayerState('x'), 'military_t2_path').error);
    const reformed = applyReform(r, 'military_t2_path');
    check('a reform takes the path back', !!reformed.plan && !r.unlockedTechIds.includes('mil_t2_ovr_1') && !r.unlockedTechIds.includes('mil_t2_ovr_3'));
    const round = (m: Record<string, number>) => JSON.stringify(Object.fromEntries(Object.entries(m).map(([k, v]) => [k, Math.round(v * 1e9) / 1e9])));
    check('its effects are withdrawn', round(r.globalModifiers) === round(JSON.parse(modsBefore)), `${modsBefore} vs ${JSON.stringify(r.globalModifiers)}`);
    check('the other paths reopen, the old one stays shut', !r.lockedTechIds.includes('mil_t2_pre_1') && r.lockedTechIds.includes('mil_t2_ovr_1'));
    const lostHours = registry.get('mil_t2_ovr_1')!.researchCost + registry.get('mil_t2_ovr_3')!.researchCost;
    check(`${REFORM_CREDIT_SHARE * 100}% of the lost research is banked`, r.reformCredit.military_t2_path === Math.round(lostHours * REFORM_CREDIT_SHARE), `${r.reformCredit.military_t2_path}`);
    check('once per lane per season', !!planReform(r, 'military_t2_path').error);
    const fresh2 = TechEngine.assignResearch(r, 'slot-1', 'mil_t2_pre_1', 0).activeSlots[0];
    check('the banked research goes into the new path', fresh2.ticksCompleted > 0, `${fresh2.ticksCompleted}/${fresh2.ticksRequired}`);
    const e: any = TechEngine.initPlayerState('probe');
    for (const id of researchPath(e, 'mil_t4_tot_1').ids) applyUnlock(e, id);
    check('an ending reached is final', !!planReform(e, 'military_t2_path').error);

    // ── Breakthroughs, pure ──────────────────────────────────────────────────
    const boosted = registry.get('mil_t1_5')!; // Commission three warships
    const bw: any = { techHistory: new Map() };
    const b: any = TechEngine.initPlayerState('probe');
    check('no breakthrough before the deed', checkBoosts(bw, 'probe', b).length === 0);
    bumpMetric(bw, 'probe', boosted.boost!.metric, boosted.boost!.count);
    const fired = checkBoosts(bw, 'probe', b).map(t => t.id);
    check('the deed fires the breakthrough', fired.includes(boosted.id), fired.join(', '));
    check('and only once', checkBoosts(bw, 'probe', b).length === 0);
    b.unlockedTechIds.push(...(boosted.prerequisites ?? []));
    const started = TechEngine.assignResearch(b, 'slot-1', boosted.id, 0).activeSlots[0];
    check(`a banked breakthrough starts at ${BOOST_SHARE * 100}%`, Math.abs(started.ticksCompleted / started.ticksRequired - BOOST_SHARE) < 1e-9, `${started.ticksCompleted}/${started.ticksRequired}`);

    // ── The AI never stalls in the web ───────────────────────────────────────
    const aw: any = { tech: new Map(), nowSeconds: 0 };
    let guard = 0;
    for (; guard < 400; guard++) {
        StrategicAIService.manageResearch('ai', aw, { avoidForks: true });
        const st = aw.tech.get('ai');
        if (!st.activeSlots.some((x: any) => x.techId)) break;
        finishSlots(st);
    }
    const aiDone = aw.tech.get('ai').unlockedTechIds.length;
    const nonFork = all.filter(t => !t.id.startsWith('emg_') && !t.mutuallyExclusiveGroup && researchPath(fresh, t.id).ids.every(id => !registry.get(id)!.mutuallyExclusiveGroup)).length;
    check('a council that avoids forks researches everything outside them', aiDone === nonFork, `${aiDone} of ${nonFork}`);

    // ── The worker ───────────────────────────────────────────────────────────
    seedSimulation('research-web');
    const realLog = console.log;
    const quiet = quietConsole();
    let world: any = bootSoakWorld();
    const human = empireIds(world)[0];
    world.claimedFactionIds = [human];
    const ts = () => world.tech.get(human);
    if (ts()) { ts().unlockedTechIds = []; ts().researchQueue = []; for (const x of ts().activeSlots) { x.techId = null; x.status = 'empty'; } }

    executeOrder(world, 'TECH_QUEUE_RESEARCH', { techId: 'eco_t1_5' }, human);
    const queued = ts().researchQueue ?? [];
    const running = ts().activeSlots.map((x: any) => x.techId).filter(Boolean);
    check('queueing starts the first step at once', running.includes('eco_t1_1'), running.join(', '));
    check('the rest waits in the queue', queued.includes('eco_t1_5'), queued.join(', '));
    executeOrder(world, 'TECH_QUEUE_RESEARCH', { techId: 'esp_t2_int_99' }, human);
    check('an unknown target is refused, queue kept', (ts().researchQueue ?? []).includes('eco_t1_5'));

    for (let i = 0; i < 60 && !ts().unlockedTechIds.includes('eco_t1_5'); i++) ({ world } = await stepSoak(world, i));
    check('the worker walks the queue to the target', ts().unlockedTechIds.includes('eco_t1_5'), ts().unlockedTechIds.join(', '));

    executeOrder(world, 'TECH_QUEUE_RESEARCH', { techId: 'dip_t3_10' }, human);
    executeOrder(world, 'TECH_CLEAR_QUEUE', {}, human);
    check('clearing empties the queue', (ts().researchQueue ?? []).length === 0);

    // A deed in the world boosts research underway.
    for (const x of ts().activeSlots) { x.techId = null; x.status = 'empty'; }
    ts().unlockedTechIds.push(...(boosted.prerequisites ?? []).filter((p: string) => !ts().unlockedTechIds.includes(p)));
    for (const p of boosted.prerequisites ?? []) for (const pp of registry.get(p)!.prerequisites ?? []) if (!ts().unlockedTechIds.includes(pp)) ts().unlockedTechIds.push(pp);
    executeOrder(world, 'TECH_START_RESEARCH', { techId: boosted.id }, human);
    const slot = () => ts().activeSlots.find((x: any) => x.techId === boosted.id);
    const before = slot()?.ticksCompleted ?? -1;
    bumpMetric(world, human, boosted.boost!.metric, boosted.boost!.count);
    ({ world } = await stepSoak(world, 100));
    const after = slot()?.ticksCompleted ?? (ts().unlockedTechIds.includes(boosted.id) ? Infinity : -1);
    check('a breakthrough pays research underway', after - before >= (slot()?.ticksRequired ?? 0) * BOOST_SHARE, `${before} -> ${after}`);
    check('and is remembered', (ts().boostedTechIds ?? []).includes(boosted.id));

    // Doctrinal reform through the worker: price, cohesion, the press.
    for (const t of all.filter(t => t.tree === 'military' && t.tier === 1)) for (const id of researchPath(ts(), t.id).ids) applyUnlock(ts(), id);
    for (const x of ts().activeSlots) { x.techId = null; x.status = 'empty'; }
    applyUnlock(ts(), 'mil_t2_ovr_1');
    const heldBefore = ts().unlockedTechIds.includes('mil_t2_ovr_1') || ts().activeSlots.some((x: any) => x.techId === 'mil_t2_ovr_1');
    const gov = getGovernment(world, human)!;
    gov.politicalCapitalCap = 200;
    gov.politicalCapital = 100;
    const cohesionOf = () => [...(world.planetCohesion?.values() ?? [])].filter((r: any) => r.factionId === human).map((r: any) => r.cohesion);
    const cohBefore = cohesionOf();
    executeOrder(world, 'TECH_DOCTRINAL_REFORM', { group: 'military_t2_path' }, human);
    const why = world.economy.factions.get(human)?.lastOrderError?.reason ?? 'none';
    check('the worker reforms the doctrine', !ts().unlockedTechIds.includes('mil_t2_ovr_1') && ts().lockedTechIds.includes('mil_t2_ovr_1'), `last error: ${why}; ovr_1 held before: ${heldBefore}`);
    check(`and charges ${POLITICAL_CAPITAL_COSTS.TECH_DOCTRINAL_REFORM} political capital`, getGovernment(world, human)!.politicalCapital === 100 - POLITICAL_CAPITAL_COSTS.TECH_DOCTRINAL_REFORM, `${getGovernment(world, human)!.politicalCapital}`);
    const cohAfter = cohesionOf();
    check(`and shakes every world by ${REFORM_COHESION_SHOCK} cohesion`, cohBefore.length > 0 && cohAfter.every((c: number, i: number) => c === Math.max(0, cohBefore[i] - REFORM_COHESION_SHOCK)));
    check('and the press hears of it', peekBuffer().some(r => r.type === 'doctrine_reformed' && r.actorIds.includes(human)));
    getGovernment(world, human)!.politicalCapital = 100;
    executeOrder(world, 'TECH_DOCTRINAL_REFORM', { group: 'military_t2_path' }, human);
    check('a refused reform costs nothing', getGovernment(world, human)!.politicalCapital === 100);

    quiet.restore();
    console.log = realLog;
    console.log(results.join('\n'));
    console.log(`\n${results.length - failures} passed, ${failures} failed.`);
    process.exit(failures ? 1 : 0);
}

main().catch(e => { console.error(e); process.exit(1); });
