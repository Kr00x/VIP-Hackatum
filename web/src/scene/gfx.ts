// Emergency switch for every graphics improvement: opening the page with ?gfx=base shows the original picture.
// Every new change to looks or motion in scene/* checks `GFX_BASE` and then falls back to the old behaviour.
export const GFX_BASE = new URLSearchParams(globalThis.location?.search ?? '').get('gfx') === 'base';
