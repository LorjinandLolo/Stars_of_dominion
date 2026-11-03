// app/manifest.ts
// The web app manifest: what makes the game installable to a home screen, and
// what the Play Store wrapper reads. Next links it from every page.

import type { MetadataRoute } from 'next';

export default function manifest(): MetadataRoute.Manifest {
    return {
        id: '/',
        name: 'Stars of Dominion',
        short_name: 'Dominion',
        description: 'A living galaxy of rival empires. Check in, give your orders, make history.',
        start_url: '/',
        scope: '/',
        display: 'standalone',
        // Battles want landscape, the brief wants portrait: follow the phone.
        orientation: 'any',
        background_color: '#020617',
        theme_color: '#020617',
        categories: ['games', 'strategy'],
        icons: [
            { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
            { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
            { src: '/icons/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
    };
}
