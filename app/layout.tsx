import { Orbitron, Rajdhani } from 'next/font/google';
import '@/app/theme.css'; // New theme file
import '@/app/global.css';

import { initRegistries } from '@/lib/politics/registry';

const orbitron = Orbitron({ subsets: ['latin'], variable: '--font-orbitron' });
const rajdhani = Rajdhani({ weight: ['300', '400', '500', '600', '700'], subsets: ['latin'], variable: '--font-rajdhani' });

import type { Metadata, Viewport } from 'next';
import AppInstall from '@/components/pwa/AppInstall';

export const metadata: Metadata = {
  title: 'Stars of Dominion',
  description: 'A cloud-authoritative grand strategy experience.',
  applicationName: 'Stars of Dominion',
  appleWebApp: { capable: true, title: 'Dominion', statusBarStyle: 'black' },
  icons: { apple: '/icons/apple-touch-icon.png' },
};

export const viewport: Viewport = { themeColor: '#020617' };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  // Initialize server-side global JSON registries
  initRegistries();

  return (
    <html lang="en" className={`${orbitron.variable} ${rajdhani.variable}`} suppressHydrationWarning>
       <body suppressHydrationWarning>
          {children}
          <AppInstall />
       </body>
    </html>
  );
}
