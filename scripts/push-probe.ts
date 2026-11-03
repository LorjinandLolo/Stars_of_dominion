// scripts/push-probe.ts
// Rules for push alerts: npx tsx scripts/push-probe.ts

import { alertFor, isPushEndpoint, isPushKey, wakesPhone } from '../lib/push/push-rules';
import type { GameNotification } from '../lib/time/time-types';

let failed = 0;
const check = (label: string, ok: boolean) => {
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}`);
    if (!ok) failed++;
};

const note = (over: Partial<GameNotification>) => ({
    id: 'n', factionId: 'f', category: 'combat', priority: 'urgent', title: 'Fleet lost', body: 'At Vega.',
    createdAt: 0, read: false, ...over,
}) as GameNotification;

check('chrome endpoint accepted', isPushEndpoint('https://fcm.googleapis.com/fcm/send/abc'));
check('apple endpoint accepted', isPushEndpoint('https://web.push.apple.com/QAbc'));
check('firefox endpoint accepted', isPushEndpoint('https://updates.push.services.mozilla.com/wpush/v2/abc'));
check('windows endpoint accepted', isPushEndpoint('https://wns2-par02p.notify.windows.com/w/?token=abc'));
check('home network refused', !isPushEndpoint('https://192.168.2.3/admin'));
check('localhost refused', !isPushEndpoint('https://localhost:3000/api'));
check('plain http refused', !isPushEndpoint('http://fcm.googleapis.com/fcm/send/abc'));
check('lookalike host refused', !isPushEndpoint('https://fcm.googleapis.com.evil.example/x'));
check('userinfo trick refused', !isPushEndpoint('https://fcm.googleapis.com@evil.example/x'));
check('custom port refused', !isPushEndpoint('https://fcm.googleapis.com:8443/x'));
check('non-string refused', !isPushEndpoint({ endpoint: 'x' }));
check('base64url key accepted', isPushKey('BNc-_a1=='));
check('junk key refused', !isPushKey('a b<c'));

check('urgent wakes phone', wakesPhone(note({})));
check('normal stays in feed', !wakesPhone(note({ priority: 'normal' })));

const one = alertFor('f', [note({})]);
check('single note keeps its title', one.title === 'Fleet lost');
const many = alertFor('f', [note({}), note({ id: 'm' }), note({ id: 'k' })]);
check('several notes become a count', many.title === '3 urgent reports');
const long = alertFor('f', [note({ title: 'x'.repeat(200), body: 'y'.repeat(500) })]);
check('payload is clipped', long.title.length <= 80 && long.body.length <= 180);

console.log(failed ? `\n${failed} failed` : '\nall passed');
process.exit(failed ? 1 : 0);
