import type { MetadataRoute } from 'next';

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'Farmlit — Balcony Micro-Farmlet AI',
    short_name: 'Farmlit',
    description:
      'Turn any Indian apartment balcony into a hyper-local hydroponic micro-farmlet with 3D planning and ₹ ROI tracking.',
    start_url: '/',
    display: 'standalone',
    background_color: '#0b1410',
    theme_color: '#10b981',
    icons: [
      {
        src: '/favicon.ico',
        sizes: 'any',
        type: 'image/x-icon',
      },
    ],
  };
}
