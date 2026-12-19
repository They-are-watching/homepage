# Eye Library

A small JavaScript library for animating photographic eyes.

## Use

After `npm run build`, place the following code in a JavaScript module inside
the built package directory (`dist/eye-library/` in this repository):

```js
import { loadEyeLibrary } from "./index.js";

const eyes = await loadEyeLibrary({
    container: document.querySelector("#stage")
});

const eye = eyes.spawn({
    position: { x: 160, y: 120 },
    size: 120
});

eye.lookAt({ x: 300, y: 160 });
```

## Modifiers

Spawn options include `position`, `size`, `rotationDeg`, `managed`, `seed`, `state`, `target`, `dazeTarget`, `poi`, `spawnSpeed`, `smoothness`, `speed`, `movement`, `movementInterrupt`, `blinking`, `personality`, `spawn`, and `spawnArea`; `size` scales the longest side of each source image while preserving its aspect ratio. Runtime controls include `lookAt`, `setTarget`, `setPosition`, `setSize`, `setRotation`, `setBehavior`, `setSpeed`, `setBlinking`, `pauseBlinking`, `resumeBlinking`, `setBlinkConfig`, `setDazeTarget`, `setPointsOfInterest`, `blink`, `open`, `close`, `despawn`, `pop`, `setManaged`, and `destroy`. `pauseBlinking()` and `resumeBlinking()` preserve each eye's remaining automatic-blink delay, including while a manual blink is playing. Both methods are chainable and safe to call repeatedly. Systems accept `container`, `autoStart`, `pauseWhenHidden`, weighted spawn points and regions, and `follow`, `direction`, or `orbit` controllers.

## License

- **Source code:** MIT, copyright (c) 2026 Herasy. See `LICENSE`.
- **Photographs and dataset assets:** copyright (c) 2026 Herasy. All rights reserved. See `ASSET-LICENSE.md`.

The MIT License does not cover the photographs, annotations, or compiled visual assets.