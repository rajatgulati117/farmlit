import type { Metadata, Viewport } from 'next';
import { Plus_Jakarta_Sans } from 'next/font/google';
import './globals.css';

const plusJakarta = Plus_Jakarta_Sans({
  subsets: ['latin'],
  weight: ['400', '500', '600', '700'],
  variable: '--font-plus-jakarta',
  display: 'swap',
});

export const metadata: Metadata = {
  title: 'Farmlit — Balcony Micro-Farmlet AI',
  description:
    'Turn any Indian apartment balcony into a hyper-local hydroponic micro-farmlet with 3D CAD planning, ₹ ROI tracking, and 12-language voice coaching.',
  appleWebApp: {
    capable: true,
    statusBarStyle: 'default',
    title: 'Farmlit',
  },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  maximumScale: 1,
  viewportFit: 'cover',
  themeColor: '#ffffff',
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className={`${plusJakarta.variable} h-full overflow-hidden`}>
      <body className="h-full overflow-hidden overscroll-none bg-white font-[family-name:var(--font-plus-jakarta)] text-gray-900 antialiased selection:bg-emerald-100 selection:text-emerald-900">
        {children}
      </body>
    </html>
  );
}
