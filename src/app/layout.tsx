
import type { Metadata } from 'next';
import type { ReactNode } from 'react';

import './globals.css';
import SiteHeader from './components/SiteHeader';
import MessagePresenceHeartbeat from './components/MessagePresenceHeartbeat';
import { getLinkedUser } from '@/lib/linked-user';

export const metadata: Metadata = {
  title: 'HavenSocial',

  description:
    'Connect meaningfully and build community on HavenSocial.',

  // HAVENSOCIAL BROWSER FAVICON
  icons: {
    icon: '/images/favicon/favicon.ico',
    shortcut: '/images/favicon/favicon.ico',
  },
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
