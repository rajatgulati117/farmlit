import type { MetadataRoute } from 'next';

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'Farmlit — Balcony Micro-Farmlet AI',
    short_name: 'Farmlit',
    description:
      'Turn any Indian apartment balcony into a hyper-local hydroponic micro-farmlet with 3D CAD planning, ₹ ROI tracking, and 12-language voice coaching.',
    start_url: '/',
    display: 'standalone',
    background_color: '#ffffff',
    theme_color: '#16a34a',
    icons: [
      {
        src: '/favicon.ico',
        sizes: 'any',
        type: 'image/x-icon',
      },
    ],
  };
}
