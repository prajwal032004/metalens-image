import { Archivo, IBM_Plex_Mono } from 'next/font/google';
import { SITE_DESCRIPTION, SITE_NAME, SITE_TITLE, SITE_URL } from '@/lib/site';
import './globals.css';
import './home.css';

const archivo = Archivo({ subsets: ['latin'], variable: '--ff-archivo', axes: ['wdth'] });
const mono = IBM_Plex_Mono({ subsets: ['latin'], variable: '--ff-mono', weight: ['400', '500'] });

const THEME_SCRIPT = "var t;try{t=localStorage.getItem('metalens-theme')}catch(e){}document.documentElement.dataset.theme=t||(matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light')";

export const metadata = {
  ...(SITE_URL && { metadataBase: new URL(SITE_URL), alternates: { canonical: '/' } }),
  title: SITE_TITLE,
  description: SITE_DESCRIPTION,
  applicationName: SITE_NAME,
  openGraph: { type: 'website', siteName: SITE_NAME, title: SITE_TITLE, description: SITE_DESCRIPTION, locale: 'en_US', ...(SITE_URL && { url: '/' }) },
  twitter: { card: 'summary_large_image', title: SITE_TITLE, description: SITE_DESCRIPTION },
  robots: { index: true, follow: true, googleBot: { index: true, follow: true, 'max-image-preview': 'large', 'max-snippet': -1 } },
};

export const viewport = {
  width: 'device-width',
  initialScale: 1,
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#f2f5f4' },
    { media: '(prefers-color-scheme: dark)', color: '#0c1b20' },
  ],
};

export default function RootLayout({ children }) {
  return (
    <html lang="en" className={`${archivo.variable} ${mono.variable}`} suppressHydrationWarning>
      <head>
        {/* Sets the theme before first paint so dark mode doesn't flash white */}
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
      </head>
      <body>{children}</body>
    </html>
  );
}
