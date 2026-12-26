# Open Relics' viewer for 3D models

Copied from [herval/open-relics](https://github.com/herval/open-relics) (MIT, `LICENSE`), branch `3d-scene-draft` at `582b432`: the "3D model" type is a draft there. Change it there, then copy it here again.

| File | From there |
|-|-|
| `viewer.js`, `scene.js`, `shape.js`, `viewer.css` | `scripts/model-viewer/` |
| `three.js` | `examples/model/viewer/three.js`: three.js 0.188.0 and meshoptimizer (MIT, in its first lines), the parts of them the viewer uses |
| `manifold.js`, `manifold.wasm` | [Manifold](https://github.com/elalish/manifold) 4.0.0 (Apache 2.0, `manifold.LICENSE`), as it's on npm |

They're here rather than in package.json so that a checkout has them without an install.
