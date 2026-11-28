// Shared encounter helpers (main session owns this file). Used by game, scene, server and prompt.
import type { CaseFile, Encounter, Location, Phase, Relative } from './types';

export function encounterOf(c: CaseFile): Encounter {
  return c.encounter ?? { entry: c.setting === 'bed' ? 'knock_enter' : 'patient_enters', context: '' };
}

export function relativeById(c: CaseFile, id: string): Relative | undefined {
  return c.record.relatives.find((r) => r.id === id);
}

/** Where the encounter starts and who is with the student at that moment. */
export function startOf(c: CaseFile): { phase: Phase; location: Location; persona: string; relativesPresent: string[] } {
  const e = encounterOf(c);
  if (e.entry === 'hallway' && e.hallway && relativeById(c, e.hallway.relativeId)) {
    return { phase: 'hallway', location: 'hallway', persona: e.hallway.relativeId, relativesPresent: [e.hallway.relativeId] };
  }
  const present = c.record.relatives.filter((r) => r.present).map((r) => r.id);
  return {
    // The conversation is the point: ward and clinic cases start already in the room with the patient
    // (no knocking / calling in). Only the hallway case keeps its corridor opening.
    phase: 'conversation',
    location: 'room',
    persona: 'patient',
    relativesPresent: present,
  };
}
