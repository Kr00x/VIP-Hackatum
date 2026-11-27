// Shared contracts for VIP – Virtual Interview Patient.
// Every lane builds against these types. Change them only in the main session.

// ───────────────────────── Case file ─────────────────────────

export type Setting = 'desk' | 'bed';
export type AppMode = 'training' | 'test';
export type Mood = 'neutral' | 'happy' | 'angry' | 'sad' | 'fear' | 'disgust' | 'love' | 'sleep';
export type CueType = 'looks_away' | 'hesitates' | 'quiet_voice' | 'rubs_arm' | 'fidgets' | 'tears_up' | 'sighs';
export type ExamTest = 'smile' | 'raise_arms' | 'follow_finger' | 'squeeze_hands' | 'show_teeth' | 'walk';
export type Deficit =
  | 'none'
  | 'left_facial_droop'
  | 'right_facial_droop'
  | 'left_arm_drift'
  | 'right_arm_drift'
  | 'gaze_palsy'
  | 'limp'
  | 'tremor';
export type BodyAction = 'sit_up' | 'lie_back' | 'limp_to_chair' | 'stand_up' | 'leave_room' | 'wave_off';
export type BadNewsReaction = 'shock' | 'denial' | 'anger' | 'silence';

export type DisclosureRule =
  | { type: 'on_ask' } // revealed when the student asks a fitting question
  | { type: 'trust'; min: number } // only when trust (0..100) >= min
  | { type: 'relative_absent' }; // only when no relative is in the room (stretch)

export interface CaseFact {
  id: string; // e.g. "smoking"
  category: 'complaint' | 'history' | 'medication' | 'social' | 'family' | 'concern' | 'exam';
  text: string; // clinical truth, e.g. "Smokes 20 cigarettes/day for 30 years"
  layPhrase: string; // how the patient would say it, e.g. "Twenty a day. Have been for thirty years."
  disclose: DisclosureRule;
  critical?: boolean; // must be uncovered for a good history
}

export interface CaseCue {
  id: string;
  factId: string; // the hidden fact this cue hints at
  triggerTopic: string; // when the cue shows, e.g. "questions about alcohol"
  cue: CueType;
  correctReading: string; // what a good student should infer
}

export interface ExamFinding {
  test: ExamTest;
  finding: string; // e.g. "Left corner of the mouth droops when smiling"
  deficit: Deficit;
}

export interface Relative {
  name: string;
  relation: string; // "wife", "son"
  relationship: string; // "supportive", "estranged"
  authorized: boolean; // may receive medical information
  notes?: string;
}

export interface BadNews {
  severe: boolean; // only severe news triggers the freeze-frame question (max once per session)
  news: string; // what the doctor has to tell
  reaction: BadNewsReaction; // how this patient reacts
  question: string; // freeze-frame question
  options: string[]; // multiple choice
  correctIndex: number;
  explanation: string;
}

export interface CaseFile {
  id: string;
  title: string;
  specialty: 'neurology';
  setting: Setting;
  scenarioCard: string; // shown to the student before the encounter (framing, task, setting)
  studentTask: string; // e.g. "Take a focused history and deliver the diagnosis."
  patient: {
    name: string;
    age: number;
    sex: 'M' | 'F';
    occupation: string;
    personality: string; // e.g. "dry humour, downplays everything"
    speechStyle: string; // e.g. "short sentences, lay language, deflects with jokes"
    avatar: { url: string; body: 'M' | 'F' }; // url under /avatars/
    voice: string; // OpenAI realtime voice, e.g. "marin", "cedar", "ash"
    baselineMood: Mood;
  };
  diagnosis: string; // hidden from the student, used in the report
  openingLine: string; // first thing the patient says
  facts: CaseFact[];
  cues: CaseCue[];
  exam: ExamFinding[];
  symptoms: Deficit[]; // visible body symptoms (limp, tremor, droop …)
  badNews?: BadNews;
  record: {
    summary: string;
    history: string[];
    medications: string[];
    allergies: string[];
    relatives: Relative[];
    notes: string[];
  };
  outcome: { leavesIfTrustBelow?: number; leavesRegardless?: boolean; note?: string };
  trust: { start: number };
}

export interface CaseSummary {
  id: string;
  title: string;
  setting: Setting;
  patientName: string;
  age: number;
}

// ───────────────────────── Nonverbal (webcam) ─────────────────────────

export type TrackingMode = 'near' | 'far' | 'none';
export type Zone = 'door' | 'room' | 'bedside' | 'unknown';
export type Posture = 'standing' | 'low' | 'seated' | 'unknown'; // low = crouching / at eye level

/** Continuous state, emitted ~5x per second. */
export interface NonverbalState {
  t: number;
  mode: TrackingMode;
  source: 'camera' | 'video' | 'keyboard';
  faceVisible: boolean;
  eyeContact: boolean; // head roughly facing the camera
  smile: number; // 0..1
  frown: number; // 0..1
  leaningIn: boolean;
  turnedAway: boolean;
  armsCrossed: boolean;
  zone: Zone;
  posture: Posture;
  /** Head position, normalized: x,y in -1..1 (screen space), z 0 (close) .. 1 (far). */
  head: { x: number; y: number; z: number };
}

export type NonverbalSignal =
  | 'eye_contact'
  | 'smile'
  | 'frown'
  | 'nod'
  | 'leaning_in'
  | 'turned_away'
  | 'arms_crossed'
  | 'at_door'
  | 'at_bedside'
  | 'eye_level'
  | 'standing_over';

/** Debounced discrete change (only after ~2 s of stable reading). `nod` is an instant event with on=true. */
export interface SignalEvent {
  t: number;
  signal: NonverbalSignal;
  on: boolean;
}

// ───────────────────────── Patient tool calls ─────────────────────────

export type PatientToolCall =
  | { name: 'set_mood'; args: { mood: Mood } }
  | { name: 'show_cue'; args: { cue: CueType; factId?: string } }
  | { name: 'perform_exam'; args: { test: ExamTest } }
  | { name: 'body_action'; args: { action: BodyAction } }
  | { name: 'think'; args: { text: string } }
  | { name: 'reveal_fact'; args: { factId: string } }
  | { name: 'bad_news_received'; args: { reaction: BadNewsReaction } };

export type PatientToolName = PatientToolCall['name'];

// ───────────────────────── Conversation + session state ─────────────────────────

export interface TranscriptTurn {
  t: number;
  speaker: 'student' | 'patient' | 'system';
  text: string;
}

/** What the patient brain may currently do. Built by the game layer, fed into the prompt. */
export interface PatientState {
  trust: number; // 0..100
  allowedFactIds: string[]; // facts the patient may reveal now (if asked)
  relativePresent: boolean;
  badNewsDelivered: boolean;
  shouldLeave: boolean; // outcome rule says the patient walks out now
  nonverbalNote?: string; // latest short description of the student's body language
}

export interface ChatRequest {
  caseId: string;
  state: PatientState;
  messages: { role: 'student' | 'patient'; text: string }[];
}

export interface ChatResponse {
  text: string;
  toolCalls: PatientToolCall[];
  source: 'openai' | 'mock';
}

// ───────────────────────── Session log + report ─────────────────────────

export interface SessionLog {
  caseId: string;
  mode: AppMode;
  setting: Setting;
  startedAt: number;
  endedAt: number;
  transcript: TranscriptTurn[];
  tools: { t: number; call: PatientToolCall }[];
  signals: SignalEvent[];
  trust: { t: number; value: number; reason: string }[];
  quiz?: { question: string; options: string[]; answerIndex: number; correctIndex: number };
  recordOpenMs: number;
  screenStaringMs: number; // record open + no eye contact while patient talks
}

export interface Report {
  caseId: string;
  generatedBy: 'llm' | 'heuristic';
  score: { total: number; history: number; nonverbal: number; cues: number; empathy: number }; // 0..100 each
  facts: { id: string; text: string; critical: boolean; uncovered: boolean; evidence?: string }[];
  cues: { id: string; cue: CueType; noticed: boolean; evidence?: string }[];
  nonverbal: { label: string; verdict: 'good' | 'bad' | 'neutral'; detail: string }[];
  quiz?: { question: string; chosen: string; correct: string; isCorrect: boolean; explanation: string };
  trustCurve: { t: number; value: number }[];
  strengths: string[];
  improvements: string[];
  diagnosis: string;
}

export interface Health {
  openai: boolean; // OPENAI_API_KEY present
  realtimeModel: string;
  textModel: string;
}

// ───────────────────────── App event bus ─────────────────────────

export interface AppEvents {
  'session:start': { caseFile: CaseFile; mode: AppMode; setting: Setting; voice: boolean };
  'session:end': { reason: 'user' | 'patient_left' | 'error' };
  'transcript': TranscriptTurn;
  'patient:tool': PatientToolCall;
  'patient:speaking': { speaking: boolean };
  'student:speaking': { speaking: boolean };
  'nonverbal:state': NonverbalState;
  'nonverbal:signal': SignalEvent;
  'trust:change': { value: number; delta: number; reason: string };
  'patient:state': PatientState;
  'hint': { text: string; kind: 'good' | 'warn' | 'info' };
  'quiz:open': { question: string; options: string[] };
  'quiz:answer': { answerIndex: number; correct: boolean };
  'record:toggle': { open: boolean };
  'report:ready': Report;
  'error': { message: string };
}
