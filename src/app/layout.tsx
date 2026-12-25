import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'Farmlit — Balcony Micro-Farmlet AI',
  description:
    'Turn any Indian apartment balcony into a hyper-local hydroponic micro-farmlet with 3D planning, ₹ ROI tracking, and vernacular voice coaching.',
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className="dark">
      <body className="min-h-screen bg-[#0b1410] text-emerald-50 antialiased selection:bg-emerald-500/30">
        {children}
      </body>
    </html>
  );
}
