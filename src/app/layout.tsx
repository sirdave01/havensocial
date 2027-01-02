
import type { Metadata } from 'next';
import type { ReactNode } from 'react';

import './globals.css';
import '@livekit/components-styles';
import SiteHeader from './components/SiteHeader';
import MessagePresenceHeartbeat from './components/MessagePresenceHeartbeat';
import IncomingCallListener from './components/IncomingCallListener';
import { getLinkedUser } from '@/lib/linked-user';

export const metadata: Metadata = {
  title: 'HavenSocial',

  description:
    'Connect meaningfully and build community on HavenSocial.',

  icons: {
    icon: [
      { url: '/images/favicon/favicon.ico' },
      { url: '/images/favicon/favicon-16x16.png', sizes: '16x16', type: 'image/png' },
      { url: '/images/favicon/favicon-32x32.png', sizes: '32x32', type: 'image/png' },
      { url: '/images/favicon/android-chrome-192x192.png', sizes: '192x192', type: 'image/png' },
      { url: '/images/favicon/android-chrome-512x512.png', sizes: '512x512', type: 'image/png' },
    ],
    shortcut: '/images/favicon/favicon.ico',
    apple: '/images/favicon/apple-touch-icon.png',
  },
  manifest: '/images/favicon/site.webmanifest',
};

export default async function RootLayout({
  children,
}: Readonly<{
  children: ReactNode;
}>) {
  const user = await getLinkedUser();

  return (
    <html lang="en" data-theme="light">
      <body>
        <SiteHeader />

        {/* App-wide online presence heartbeat */}
        {user && <MessagePresenceHeartbeat />}
        {user && <IncomingCallListener />}

        {children}

        <footer className="main-footer">
          <p>
            © {new Date().getFullYear()} HavenSocial by ByteHaven Tech Solutions Ltd
          </p>
        </footer>
      </body>
    </html>
  );
}
