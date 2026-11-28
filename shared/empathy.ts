// One definition of "empathic sentence" for live trust (web/src/game/trust.ts) and the report (server/report.ts).
// A sentence with an empathy phrase does not count when it dismisses the patient ("You must be exaggerating").

const EMPATHY = /\b(?:i understand|i can see|i hear you|that sounds|must be|sorry|take your time|i(?:['’]m| am) here)\b/i;
const DISMISSIVE = /\b(?:exaggerat\w*|over-?react\w*|calm down|nothing to worry about|(?:it|that)(?:['’]s| is) (?:just|only) (?:stress|nerves|anxiety|in your head)|(?:it|that)(?:['’]s| is) nothing|don['’]?t be (?:silly|dramatic|ridiculous)|you(?:['’]re| are) (?:fine|imagining|being dramatic)|in your head|making (?:it|this|that) up|stop (?:worrying|complaining|whining))\b/i;

export function isDismissive(text: string): boolean {
  return DISMISSIVE.test(text);
}

export function isEmpathic(text: string): boolean {
  return EMPATHY.test(text) && !isDismissive(text);
}
