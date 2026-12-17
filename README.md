# ScanWalk — 3D Capture Export Navigator

**ScanWalk** is a cross-platform Progressive Web App (PWA) for browsing, leveling, and exploring exports from 3D capture apps — including Polycam, Luma AI, Scaniverse, KIRI Engine, RealityScan, Nerfstudio, and iPhone/drone LiDAR scanners — 100% locally in your browser.

## Features

- **Unified Multi-Format Ingestion (100% Client-Side)**
  - **3D Gaussian Splats**: `.spz`, `.splat`, `.ksplat`, `.sog`, and 3DGS `.ply` (rendered natively alongside Three.js meshes via `@sparkjsdev/spark` on WebGL2)
  - **Textured 3D Meshes**: `.glb`, `.gltf`, `.obj` (+ `.mtl` & textures), `.usdz`, `.fbx`, and mesh `.ply`
  - **LiDAR & Photogrammetry Point Clouds**: `.las`, `.laz`, `.xyz`, `.pts`, `.asc`, and point-cloud `.ply` with Float64 origin centering (no jitter on georeferenced UTM scans) and elevation color ramps
  - **Zipped Capture Bundles**: `.zip` archives with auto-paired textures/materials and automatic camera pose detection (`transforms.json`, `cameras.json`, Polycam camera records)
  - **Smart `.ply` Sniffer**: Reads the first 8 KB of any `.ply` header to automatically distinguish 3D Gaussian Splats, triangle meshes, and point clouds
- **First-Person Walk, Fly & Orbit Navigation**
  - **Walk Mode**: `WASD` / Arrows, drag-to-look or FPS Pointer Lock (`L`), floor-height lock with gentle stair/ramp following, and Matterport-style click-to-teleport
  - **Fly Mode**: 6-DOF free camera for multi-story captures and aerial surveys
  - **Orbit Mode**: Turntable rotate, pan, zoom, and double-click focus
  - **Mobile Touch Controls**: Responsive dual virtual joysticks and altitude pads
- **Orientation & Horizon Leveling**
  - One-click **Auto-Level Horizon & Floor** (area-weighted normal clustering for meshes; seeded RANSAC + least-squares floor plane fitting for point clouds and splats)
  - Interactive **Pick 3 Floor Points** tool
  - Quick up-axis presets (`Y-Up`, `Flip 180°`, `Z-Up`, `-Z-Up`), `90°` axis step buttons, and fine Pitch / Roll / Yaw / Floor-Height sliders with a live reference grid & horizon reticle
- **Saved Viewpoints, Guided Tours & Interactive Top-Down Minimap**
  - Bookmark camera stops (`B`) with automatic thumbnails, smooth Catmull-Rom + SLERP guided tour playback, and `.scanwalk.json` tour export/import
  - Live top-down orthographic minimap showing the capture footprint, camera FOV cone, tour spline, and click-to-teleport
- **Multi-Capture Folder Library**
  - Browse a local folder of exports via the File System Access API (with universal `webkitdirectory` & drag-and-drop folder fallback), automatic companion file grouping (`.obj` + `.mtl` + textures), search/filter/sort, and IndexedDB persistence for thumbnails, leveling transforms, and tours
- **Built-In Demo Captures**
  - Includes 3 ready-to-explore procedural captures (**Atelier Loft Gallery Mesh**, **Tilted 7° Courtyard LiDAR Point Cloud**, and **Sculpture Alcove 3DGS**)

## Local Development

```bash
npm install
npm run dev
```

## Verification & Production Build

```bash
npm run lint
npm test
npm run build
npm run preview
```
