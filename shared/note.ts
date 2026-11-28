// Live clinical note: what the student has learned so far, written as a structured history.
import type { TranscriptTurn } from './types';

export const NOTE_SECTIONS = ['presenting_complaint', 'hpi', 'past_history', 'medications', 'social', 'family', 'ice'] as const;
export type NoteSection = typeof NOTE_SECTIONS[number];

export const NOTE_LABELS: Record<NoteSection, string> = {
  presenting_complaint: 'Presenting complaint',
  hpi: 'History of presenting complaint',
  past_history: 'Past medical history',
  medications: 'Medications',
  social: 'Social history',
  family: 'Family history',
  ice: 'Ideas, concerns, expectations',
};

export type ClinicalNote = Record<NoteSection, string[]>;

export function emptyNote(): ClinicalNote {
  return Object.fromEntries(NOTE_SECTIONS.map(section => [section, []])) as unknown as ClinicalNote;
}

export function noteItemCount(note: ClinicalNote): number {
  return NOTE_SECTIONS.reduce((sum, section) => sum + (note[section]?.length ?? 0), 0);
}

export interface NoteRequest { caseId: string; transcript: TranscriptTurn[]; revealedFactIds?: string[] }
export interface NoteResponse { note: ClinicalNote; source: 'llm' | 'facts' }

export interface NoteCheck {
  facts: { id: string; text: string; section: NoteSection; captured: boolean; line?: string }[];
  unsupported: { section: NoteSection; line: string }[];
  coverage: number; // 0..100, share of case facts captured in the note
}
