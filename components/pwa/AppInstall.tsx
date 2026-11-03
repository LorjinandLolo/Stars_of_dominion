'use client';
// components/pwa/AppInstall.tsx
// Registers the service worker and offers "add to home screen" on phones.
// Android hands us a real install prompt; iPhones have none, so they get the
// instructions instead. A player who says no is not asked again.

import React, { useEffect, useState } from 'react';
import { Download, X } from 'lucide-react';

const DISMISSED_KEY = 'stars-of-dominion-install-dismissed';

type InstallEvent = Event & { prompt: () => Promise<void> };

const isInstalled = () =>
    window.matchMedia('(display-mode: standalone)').matches || (navigator as any).standalone === true;

const isPhone = () => window.matchMedia('(pointer: coarse) and (max-width: 900px)').matches;

// iPadOS Safari reports itself as a Mac; the touch points give it away.
const isIos = () =>
    /iphone|ipad|ipod/i.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

function wasDismissed(): boolean {
    try {
        return localStorage.getItem(DISMISSED_KEY) === '1';
    } catch {
        return false;
    }
}

export default function AppInstall() {
    const [installEvent, setInstallEvent] = useState<InstallEvent | null>(null);
    const [iosHint, setIosHint] = useState(false);

    useEffect(() => {
        // Not in dev: the worker would cache Next's unhashed dev bundles.
        if (process.env.NODE_ENV === 'production' && 'serviceWorker' in navigator) {
            navigator.serviceWorker.register('/sw.js').catch(() => undefined);
        }
        if (isInstalled() || !isPhone() || wasDismissed()) return;
        if (isIos()) setIosHint(true);

        const onPrompt = (e: Event) => {
            e.preventDefault();
            setInstallEvent(e as InstallEvent);
        };
        const onInstalled = () => setInstallEvent(null);
        window.addEventListener('beforeinstallprompt', onPrompt);
        window.addEventListener('appinstalled', onInstalled);
        return () => {
            window.removeEventListener('beforeinstallprompt', onPrompt);
            window.removeEventListener('appinstalled', onInstalled);
        };
    }, []);

    const dismiss = () => {
        setInstallEvent(null);
        setIosHint(false);
        try {
            localStorage.setItem(DISMISSED_KEY, '1');
        } catch {
            // Private window: it comes back next visit, which is fine.
        }
    };

    if (!installEvent && !iosHint) return null;

    return (
        <div className="fixed inset-x-2 bottom-2 z-[300] mx-auto max-w-md flex items-center gap-3 rounded-2xl border border-cyan-500/30 bg-slate-950/95 p-3 shadow-2xl shadow-black/60 backdrop-blur-xl">
            <img src="/icons/icon-192.png" alt="" className="w-10 h-10 shrink-0 rounded-xl" />
            <p className="flex-1 min-w-0 text-[13px] leading-snug text-slate-200">
                {installEvent
                    ? 'Install Stars of Dominion for full screen and alerts.'
                    : <>Tap <b>Share</b>, then <b>Add to Home Screen</b> to install.</>}
            </p>
            {installEvent && (
                <button
                    onClick={() => { void installEvent.prompt(); setInstallEvent(null); }}
                    className="min-h-[40px] shrink-0 flex items-center gap-1.5 rounded-lg bg-cyan-500/20 border border-cyan-500/40 px-3 text-[13px] text-cyan-200"
                >
                    <Download className="w-3.5 h-3.5" /> Install
                </button>
            )}
            <button
                onClick={dismiss}
                aria-label="Not now"
                className="min-h-[40px] min-w-[40px] shrink-0 flex items-center justify-center rounded-lg text-slate-400"
            >
                <X className="w-4 h-4" />
            </button>
        </div>
    );
}
