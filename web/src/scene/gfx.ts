// Notschalter für alle Grafik-Verbesserungen: http://127.0.0.1:5174/?gfx=base zeigt das ursprüngliche Bild.
// Jede neue Optik-/Bewegungsänderung in scene/* prüft `GFX_BASE` und fällt dann auf das alte Verhalten zurück.
export const GFX_BASE = new URLSearchParams(globalThis.location?.search ?? '').get('gfx') === 'base';
