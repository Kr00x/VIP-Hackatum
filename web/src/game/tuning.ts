export const tuning = {
  trustMin: 0,
  trustMax: 100,
  trustCooldownMs: 4_000,
  sampleIntervalMs: 200,
  doorDelayMs: 5_000,
  noEyeContactDelayMs: 6_000,
  screenStaringDelayMs: 4_000,
  reactionCooldownMs: 20_000,
  hintCooldownMs: 8_000,
  quizDelayMs: 3_000,
  goodPracticeTrust: 2, // trust for each rubric item done well (live)
  goodPracticeTrustCap: 20, // at most this much trust from good practice per encounter
  mistakeCooldownMs: 10_000, // Training: the same mistake shows its red box at most once per 10 s
  trustDeltas: {
    atDoor: -8,
    standingOver: -5,
    eyeLevel: 6,
    eyeContact: 4,
    noEyeContact: -4,
    armsCrossed: -4,
    turnedAway: -5,
    smile: 2,
    nod: 2,
    empathy: 7,
    introduction: 5,
    interruption: -7,
    screenStaring: -6,
  },
};
