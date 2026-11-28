// Deterministic rubric checks shared by the game (live) and the server (final report).
// Owned by lane R. Signatures are a contract: keep them.
import type { CaseFile, RubricItem, RubricPhase, RubricResult, SessionLog } from './types';

/** True when the item counts for this case and session (entry kind, relatives, bad news, exam). */
export function applies(_item: RubricItem, _c: CaseFile, _log: SessionLog): boolean {
  return true;
}

/** Deterministic results for every rubric item ('llm' items return met: null). Works on partial sessions. */
export function evaluateRubric(_c: CaseFile, _log: SessionLog): RubricResult[] {
  return [];
}

/** Weighted score 0..100 over applicable items with met !== null, plus points per phase. */
export function scoreRubric(
  _c: CaseFile,
  _log: SessionLog,
  _results: RubricResult[],
): { total: number; phaseScores: { phase: RubricPhase; score: number; max: number }[] } {
  return { total: 0, phaseScores: [] };
}

/** Returns the matched phrase when a patient/relative line breaks the role (AI, voice, instructions …), else null. */
export function isOutOfCharacter(_text: string): string | null {
  return null;
}
