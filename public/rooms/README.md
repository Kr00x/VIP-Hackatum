# Photo-real rooms

Drop an unzipped glTF/GLB room here (e.g. `public/rooms/hospital/scene.gltf`) and create
`active.json` next to this file:

```json
{
  "url": "/rooms/hospital/scene.gltf",
  "scale": 1,
  "position": [0, -0.56, 0],
  "rotationY": 0,
  "hide": ["bed"],
  "keep": ["bed", "blanket", "lap"],
  "credit": "\"Room name\" by Author (CC BY 4.0), sketchfab.com/…"
}
```

Delete or rename `active.json` (or open the app with `?room=off`) to get the built-in room back.
