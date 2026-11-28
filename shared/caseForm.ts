// Case form for examiners ("Use template" in the letter tool). The generator treats a filled-in form as its own
// input mode: filled fields are binding, empty fields (or fields still showing only their [hint]) are completed
// by the model, and "Your task" / "Objectives" go onto the scenario card in the examiner's words.

export const CASE_FORM_LABELS = [
  'Patient:',
  'Setting:',
  'Main complaint:',
  'Story so far:',
  'Diagnosis (hidden from the student):',
  'Background:',
  'Social and family:',
  'Personality:',
  'Only tells you once trust is built:',
  'Relatives:',
  'Examination findings:',
  'Bad news to break (optional):',
  'Your task:',
  'Objectives:',
] as const;

export const CASE_FORM_TEMPLATE = [
  'Patient: [name, age, sex]',
  'Setting: [ward bed or clinic desk]',
  'Main complaint:',
  'Story so far: [when it started, what happened since]',
  'Diagnosis (hidden from the student):',
  'Background: [past illnesses, medicines, allergies]',
  'Social and family:',
  'Personality: [how they talk, what they worry about]',
  'Only tells you once trust is built:',
  'Relatives: [who, in the room?, may we share news with them?]',
  'Examination findings: [face, arms, eyes, grip, walking]',
  'Bad news to break (optional):',
  'Your task:',
  'Objectives:',
  '-',
  '-',
].join('\n');

// 4+ form labels at line starts. A real letter may have a "Patient:" or "Background:" heading, but not four of these.
export function isCaseForm(text: string): boolean {
  const lines = text.split(/\r?\n/).map(line => line.trimStart().toLowerCase());
  const found = CASE_FORM_LABELS.filter(label => lines.some(line => line.startsWith(label.toLowerCase())));
  return found.length >= 4;
}
