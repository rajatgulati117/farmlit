# Farmlit Sculpted 3D Assets (`.glb`)

Drop any sculpted `.glb` model (e.g., from **Tripo3D**, **Meshy**, **Rodin**, or **Poly Haven CC0**) into this folder using the exact filenames below, and Farmlit's `ModelLoader.tsx` will automatically load, normalize, cast shadows, and apply Plumbing X-Ray translucency with zero code changes:

- `tower.glb` — Vertical hydroponic tower
- `nft_rack.glb` — 3-tier A-frame NFT rack
- `crate.glb` — DWC crate / Dutch bucket
- `ac_unit.glb` — Split AC outdoor condenser

The normal 3D view and the photo use these CAD models with the materials in `src/components/three/real/equipment-parts.ts`, and grow their plants in code (`real/plants.ts`). The plant files below are only used by X-Ray:

- `plant_leafy.glb` — Leafy rosette (*Palak*, *Lettuce*, *Sarson*)
- `plant_herb.glb` — Bushy herb (*Dhaniya*, *Pudina*, *Basil*, *Methi*)
- `plant_tomato.glb` — Fruiting vine (*Cherry Tomato*, *Green Chilli*, *Brinjal*)
- `plant_stalk.glb` — Upright stalk (*Spring Onion*, *Bok Choy*)
