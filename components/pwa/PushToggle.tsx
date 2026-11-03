'use client';
// components/pwa/PushToggle.tsx
// "Phone alerts" switch at the foot of the notification feed. Hidden wherever
// push cannot work: no service worker (dev), no VAPID key on the server, or an
// iPhone still in Safari, which only allows push once added to the home screen.

import React, { useEffect, useState } from 'react';
import { BellRing } from 'lucide-react';

type State = 'hidden' | 'off' | 'on' | 'blocked' | 'busy';

function keyBytes(base64url: string): Uint8Array<ArrayBuffer> {
    const raw = atob(base64url.replace(/-/g, '+').replace(/_/g, '/'));
    const bytes = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
    return bytes;
}

export default function PushToggle() {
    const [state, setState] = useState<State>('hidden');
    const [publicKey, setPublicKey] = useState<string | null>(null);

    useEffect(() => {
        if (!('serviceWorker' in navigator) || !('PushManager' in window)) return;
        let cancelled = false;
        (async () => {
            const registration = await navigator.serviceWorker.getRegistration();
            const res = await fetch('/api/push');
            const { publicKey: key } = await res.json();
            if (cancelled || !registration || !key) return;
            setPublicKey(key);
            if (Notification.permission === 'denied') return setState('blocked');
            setState((await registration.pushManager.getSubscription()) ? 'on' : 'off');
        })().catch(() => undefined);
        return () => { cancelled = true; };
    }, []);

    const turnOn = async () => {
        setState('busy');
        try {
            if ((await Notification.requestPermission()) !== 'granted') {
                setState(Notification.permission === 'denied' ? 'blocked' : 'off');
                return;
            }
            const registration = await navigator.serviceWorker.ready;
            const subscription = await registration.pushManager.subscribe({
                userVisibleOnly: true,
                applicationServerKey: keyBytes(publicKey!),
            });
            const res = await fetch('/api/push', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(subscription),
            });
            if (!res.ok) {
                await subscription.unsubscribe();
                setState('off');
                return;
            }
            setState('on');
        } catch {
            setState('off');
        }
    };

    const turnOff = async () => {
        setState('busy');
        try {
            const registration = await navigator.serviceWorker.ready;
            const subscription = await registration.pushManager.getSubscription();
            if (subscription) {
                await fetch('/api/push', {
                    method: 'DELETE',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ endpoint: subscription.endpoint }),
                });
                await subscription.unsubscribe();
            }
            setState('off');
        } catch {
            setState('on');
        }
    };

    if (state === 'hidden') return null;

    return (
        <div className="flex items-center gap-3 px-5 py-3 border-t border-white/10">
            <BellRing className="w-3.5 h-3.5 shrink-0 text-slate-400" />
            <span className="flex-1 min-w-0 text-[11px] text-slate-400">
                {state === 'blocked' ? 'Alerts are blocked in your phone settings.' : 'Phone alerts for urgent news'}
            </span>
            {state !== 'blocked' && (
                <button
                    onClick={state === 'on' ? turnOff : turnOn}
                    disabled={state === 'busy'}
                    className="min-h-[40px] min-w-[56px] shrink-0 rounded-lg border border-white/10 px-3 text-[11px] text-slate-200 hover:bg-white/10 disabled:opacity-50"
                >
                    {state === 'on' ? 'Turn off' : 'Turn on'}
                </button>
            )}
        </div>
    );
}
