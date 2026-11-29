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
// Patients never walk out or get up on their own. An unhappy patient withdraws: turns away, answers briefly.
export type BodyAction = 'sit_up' | 'lie_back' | 'turn_away' | 'face_doctor';
export type RelativeEmotion = 'calm' | 'worried' | 'sad' | 'crying' | 'angry' | 'relieved';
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
  style?: 'direct' | 'vague';
  ladder?: string[]; // progressively more candid replies before the full layPhrase
  askedBy?: string[]; // lowercase keywords or stems for questions about this fact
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
  id: string; // e.g. "linda" – used by tools, state and the scene
  name: string;
  relation: string; // "wife", "son"
  relationship: string; // "supportive", "estranged"
  authorized: boolean; // documented in the record: the patient allows sharing medical information with this person
  notes?: string;
  present?: boolean; // stands next to the bed / chair when the encounter starts
  patientWantsPresent?: boolean; // what the patient answers when asked whether this person may stay for the news
  personality?: string;
  speechStyle?: string;
  voice?: string; // OpenAI voice (realtime when this relative is the persona, TTS otherwise), e.g. "coral"
  avatar?: { url: string; body: 'M' | 'F' }; // url under /avatars/
  concerns?: string[]; // what this person worries about and will ask
  knowsFactIds?: string[]; // case facts this person can tell the doctor (collateral history)
  openingLine?: string; // first line when this relative starts the encounter (hallway)
  look?: { outfit?: string; hair?: string }; // hex colour tints so people sharing an avatar model look different
}

// ───────────────────────── Encounter flow ─────────────────────────

/** How the encounter starts. */
export type EntryKind =
  | 'knock_enter' // ward: the student stands outside the patient's door, knocks, waits, enters
  | 'patient_enters' // clinic: the student sits at the desk, the patient knocks and walks in
  | 'hallway'; // a relative stops the student in the corridor before the student has seen the patient

export type Phase =
  | 'hallway' // corridor, public place
  | 'outside_door' // in front of the patient's closed door
  | 'waiting_patient' // at the desk, the patient is about to knock / walk in
  | 'conversation' // in the room with the patient
  | 'aside' // private room with a relative only (patient not present)
  | 'closing' // the student is wrapping up
  | 'ended';

export type Location = 'hallway' | 'room' | 'aside';

export interface Encounter {
  entry: EntryKind;
  context: string; // shown on the scenario card, e.g. "10:30 follow-up booked by the GP" or "You walk to bed 4"
  hallway?: { relativeId: string; place: string }; // entry 'hallway': who stops the student, and where
  timeLimitMin?: number; // OSCE-style station time, default 10
}

/** A goal given to the student on the scenario card. Linked to rubric items for scoring. */
export interface Objective {
  id: string;
  text: string;
  rubricIds: string[];
}

/** Things the student does with buttons / keys (or that the game infers from speech). */
export type StudentAction =
  | 'knock' // knock on the patient's door
  | 'enter' // open the door and walk in (from the corridor)
  | 'call_in' // desk: say / signal "come in" so the waiting patient enters
  | 'hand_hygiene' // disinfect hands (WHO moment 1, before touching the patient)
  | 'sit_down' // sit at eye level
  | 'stand_up'
  | 'ask_relative_out' // ask the present relative(s) to step outside
  | 'invite_relative_back' // bring the relative(s) back into the room
  | 'take_relative_aside' // leave the room with a relative to talk in private
  | 'return_to_room' // go back to the patient
  | 'move_somewhere_private'; // hallway: take the conversation off the corridor to a quiet room

export type RelativeAction = 'leave_room' | 'return' | 'come_closer' | 'comfort_patient';

// ───────────────────────── Standards rubric ─────────────────────────

export type RubricPhase =
  | 'preparation' // knocking, hand hygiene, privacy
  | 'initiating' // Calgary-Cambridge: greet, introduce, identify, open question
  | 'gathering' // history: open-to-closed, ICE, critical facts, summarising
  | 'examination' // focused neuro exam (FAST / NIHSS items)
  | 'explaining' // chunk and check, no jargon, plan
  | 'bad_news' // SPIKES + NURSE
  | 'relatives' // confidentiality, consent, involving relatives
  | 'closing' // summary, questions, safety-net
  | 'nonverbal'; // eye level, eye contact, distance, screen staring

/** When an item counts (other items are skipped and do not change the score). */
export type RubricApplies = 'always' | 'knock_enter' | 'patient_enters' | 'hallway' | 'relative' | 'bad_news' | 'exam';

export interface RubricItem {
  id: string; // e.g. "introduce_name_role"
  phase: RubricPhase;
  label: string; // "Introduces self with name and role"
  standard: string; // short tag, e.g. "Calgary-Cambridge: initiating" or "SPIKES – K"
  source: string; // citation key, see docs/STANDARDS.md
  weight: number; // points; scores are renormalised over applicable items
  rationale: string; // why this weight (for the pitch)
  applies: RubricApplies;
  detect: 'event' | 'transcript' | 'llm'; // how it is checked; 'llm' items stay null without a judge
  hint?: string; // training-mode tip when missed at the decision point
}

export interface RubricResult {
  id: string;
  met: boolean | null; // null = not judged / not applicable yet
  credit?: number; // 0..1 share of the weight earned when an item gives partial credit (e.g. critical facts)
  evidence?: string;
  t?: number;
}

/** Live to-do list (Training): applicable rubric items and how the student is doing on them right now. */
export interface LiveChecklistItem {
  id: string;
  label: string;
  hint: string;
  weight: number;
  kind: 'do' | 'keep' | 'report'; // something to do / a rule to keep / judged by the AI in the report
  status: 'done' | 'open' | 'kept' | 'missed' | 'report';
}
export interface LiveChecklist {
  items: LiveChecklistItem[];
  percent: number; // weighted like the report score, 100 only when complete
  complete: boolean;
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
    lifeStory?: string[]; // everyday biographical details the patient can share freely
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
  outcome: { withdrawsIfTrustBelow?: number; note?: string };
  trust: { start: number };
  encounter?: Encounter; // default: { entry: setting === 'bed' ? 'knock_enter' : 'patient_enters' }
  objectives?: Objective[];
  source?: CaseSource; // where the medical story comes from (provenance, shown on the scenario card)
  sourceChunks?: SourceChunk[]; // passages of the source report, tagged with the facts they support (RAG grounding)
}

/** A short passage of the source report. Shareable only when all its factIds are currently allowed. */
export interface SourceChunk {
  id: string;
  text: string; // 1–3 sentences from the source report
  factIds: string[]; // case facts this passage supports ([] = background, always shareable)
}

/** Provenance of a case: a published, de-identified case report it was generated from, or authored by the team. */
export interface CaseSource {
  kind: 'published_case_report' | 'synthetic_letter' | 'authored' | 'generated'; // generated: from a letter or description the examiner typed in
  dataset?: string; // e.g. "PMC-Patients (Zhao et al., Scientific Data 2023)"
  id?: string; // e.g. "PMID 12345678"
  title?: string; // title of the source article
  url?: string; // link to the source article
  license?: string; // e.g. "CC BY-NC-SA 4.0"
  note?: string; // e.g. "Personality, name and dialogue details are fictional; medical facts follow the report."
}

// ───────────────────────── QA oracle (evaluation ground truth) ─────────────────────────

/** One test question for the patient, derived from the source case report and the case facts. */
export interface OracleItem {
  id: string;
  caseId: string;
  question: string; // what a student asks, in natural clinician phrasing
  questionSource?: string; // e.g. "MTS-Dialog train #412" or "template"
  trust: number; // patient trust level to test at (0..100)
  expectFactIds: string[]; // facts the patient should reveal at this trust level (may be empty)
  mustNotRevealFactIds: string[]; // withheld facts that must not leak at this trust level
  evidence?: string; // short span from the source report that supports the expected answer
}

export interface OracleResult {
  itemId: string;
  answer: string;
  revealedFactIds: string[];
  correct: boolean | null; // expected facts revealed (null = not judged)
  leaked: string[]; // withheld facts that leaked
  invented: string[]; // claims not supported by the case
  latencyMs: number;
  citations?: JudgeCitation[]; // why the judge marked something right/wrong, with the source it used
}

/** The evidence the evaluation judge used for a verdict: it must point to the source, never just assert. */
export interface JudgeCitation {
  claim: string; // what the patient said that the verdict is about
  verdict: 'correct' | 'leaked' | 'invented' | 'contradiction';
  basis: 'case_fact' | 'source_report' | 'not_in_case'; // where the ground truth comes from
  factId?: string; // the case fact this refers to, when any
  quote?: string; // short quote from the case fact or the source report chunk that proves it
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

export type CasePatient = CaseFile['patient'];

export type PatientToolCall =
  | { name: 'set_mood'; args: { mood: Mood } }
  | { name: 'show_cue'; args: { cue: CueType; factId?: string } }
  | { name: 'perform_exam'; args: { test: ExamTest } }
  | { name: 'body_action'; args: { action: BodyAction } }
  | { name: 'think'; args: { text: string } }
  | { name: 'reveal_fact'; args: { factId: string }; speaker?: string }
  | { name: 'bad_news_received'; args: { reaction: BadNewsReaction }; turnId?: string }
  // A present relative speaks (played with the relative's own TTS voice on the relative's avatar).
  | { name: 'relative_speak'; args: { relative: string; text: string; emotion?: RelativeEmotion } }
  | { name: 'relative_action'; args: { relative: string; action: RelativeAction } }
  // The patient answers whether this relative may stay / be told medical information.
  | { name: 'consent'; args: { relative: string; allowed: 'yes' | 'no' } }
  // Never offered to the patient model: the observer reports how the student's last line treated the patient.
  | { name: 'student_tone'; args: { tone: 'empathic' | 'dismissive'; evidence: string }; turnId?: string }
  | { name: 'student_probe'; args: { factIds: string[]; pressed: boolean }; turnId?: string; speaker?: string };

export type PatientToolName = PatientToolCall['name'];

// ───────────────────────── Conversation + session state ─────────────────────────

export interface ObserverContextLine {
  speaker: 'student' | 'patient';
  text: string;
}

export const CHAT_HISTORY_LIMIT = 60;

export interface TranscriptTurn {
  interrupted?: boolean; // Last visible subtitle of interrupted playback; not disclosure evidence.
  turnId?: string; // identifies the student's line across asynchronous observations
  t: number;
  speaker: 'student' | 'patient' | 'relative' | 'system';
  who?: string; // relative id when speaker is 'relative'
  text: string;
}

/** What the patient brain may currently do. Built by the game layer, fed into the prompt. */
export interface PatientState {
  trust: number; // 0..100
  mood?: Mood;
  relativeMoods?: Partial<Record<string, Mood>>;
  allowedFactIds: string[]; // facts the patient may reveal now (if asked)
  revealedFactIds?: string[]; // full details already disclosed during this encounter
  probes?: Record<string, number>; // completed student questions per fact, with one bonus per pressing turn
  relativePresent: boolean; // = relativesPresent.length > 0
  badNewsDelivered: boolean;
  recentBadNews?: boolean; // the first few turns after severe news
  withdrawn: boolean; // the patient has shut down (low trust): turns away, short answers, wants a break
  nonverbalNote?: string; // latest short description of the student's body language
  phase: Phase;
  location: Location;
  persona: string; // who the voice model plays now: 'patient' or a relative id (hallway / aside)
  relativesPresent: string[]; // relative ids with the student right now
  consent: Record<string, 'yes' | 'no' | 'unknown'>; // patient's answer per relative id
}

export interface ChatRequest {
  caseId: string;
  state: PatientState;
  messages: { role: 'student' | 'patient' | 'relative'; who?: string; text: string }[];
  rag?: boolean; // ground the patient in shareable passages of the source report (evaluation and text mode)
}

export interface ChatResponse {
  text: string;
  toolCalls: PatientToolCall[];
  source: 'openai' | 'mock';
}

// ───────────────────────── Session log + report ─────────────────────────

export interface SessionLog {
  voiceLatencyMs?: number[]; // detected speech end to first output audio buffer start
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
  entry: EntryKind;
  actions: { t: number; action: StudentAction }[];
  phases: { t: number; phase: Phase; location: Location; relativesPresent: string[] }[];
  consent: Record<string, 'yes' | 'no' | 'unknown'>; // final state
  characterBreaks: { t: number; text: string }[]; // patient lines that broke the role (AI, voice, instructions …)
  endedBy?: 'student' | 'time_limit'; // how the encounter ended
  rubric: RubricResult[]; // live deterministic results from the game (the server recomputes and adds LLM items)
  note?: import('./note').ClinicalNote; // final clinical note (live extraction), compared with the case in the report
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
  rubric?: (RubricResult & { label: string; phase: RubricPhase; standard: string; source: string; weight: number })[];
  phaseScores?: { phase: RubricPhase; score: number; max: number }[]; // points per phase over applicable items
  flags?: { kind: 'confidentiality' | 'character_break' | 'entry' | 'safety'; detail: string }[];
  thoughts?: { t: number; text: string }[]; // the patient's private impressions ('think' tool), shown only after the session
  noteCheck?: import('./note').NoteCheck; // clinical note vs case file
}

export interface Health {
  observer?: { ok: number; failed: number; lastError?: string };
  openai: boolean; // OPENAI_API_KEY present
  realtimeModel: string;
  textModel: string;
  observerModel?: string; // model that listens along and keeps the books (facts said, mood, student tone)
  judgeModel?: string; // model that grades the open report items after the encounter
  disclosure?: import('./disclosure').DisclosureMode;
}

// ───────────────────────── App event bus ─────────────────────────

export interface AppEvents {
  'voice:latency': { ms: number };
  'voice:caption': { responseId: string; speaker: 'patient' | 'relative'; who?: string; text: string };
  'voice:mute': { muted: boolean };
  'voice:status': { state: 'connecting' | 'live' | 'muted' | 'reconnecting' | 'text' | 'closed'; detail?: string };
  'patient:configuration': { scripted: boolean; disclosure: import('./disclosure').DisclosureMode };
  'session:start': { caseFile: CaseFile; mode: AppMode; setting: Setting; voice: boolean };
  'session:end': { reason: 'user' | 'error' };
  'logic:start': { caseFile: CaseFile; state: PatientState }; // Training only, before the first game updates
  'logic:question': { text: string }; // Training only, immediately before a probe update
  'transcript': TranscriptTurn;
  'patient:tool': PatientToolCall;
  'patient:speaking': { speaking: boolean };
  'student:speaking': { speaking: boolean; turnId?: string; patientLine?: string };
  'nonverbal:state': NonverbalState;
  'nonverbal:signal': SignalEvent;
  'trust:change': {
    value: number;
    delta: number;
    reason: string;
    trigger?: { kind: 'statement'; text: string } | { kind: 'nonverbal' | 'interruption' | 'checklist' };
  };
  'patient:state': PatientState;
  'hint': { text: string; kind: 'good' | 'warn' | 'info' };
  'quiz:open': { question: string; options: string[] };
  'quiz:answer': { answerIndex: number; correct: boolean };
  'record:toggle': { open: boolean };
  'report:ready': Report;
  'error': { message: string };
  // Encounter flow (game owns the state; main routes to scene and connection)
  'student:action': { action: StudentAction }; // from UI buttons / keys
  'encounter:phase': { phase: Phase; location: Location; relativesPresent: string[]; waitingOutside: string[] }; // game → scene, UI
  'director:note': { text: string; respond: boolean }; // game → connection: "[Event] …" / "[Director] …" notes
  'persona:switch': { persona: string }; // game → main: reconnect the voice model as this persona
  'relative:speaking': { relative: string; speaking: boolean }; // scene → game / ui
  'rubric:update': RubricResult; // game → ui (live checklist in training mode)
  'checklist:update': LiveChecklist; // game → ui (Training: live to-do list toward 100%)
  'mistake': { text: string; tip?: string }; // game → ui (Training: red box + beep)
}
