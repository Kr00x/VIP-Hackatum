export { keywords, overlap } from '../shared/disclosure';

export const stageNote = /^\[(?:Event|Director)\]/;

export function stripStageDirections(text: string): string {
  return text.replace(/\s*(?:\([^)]{0,120}\)|\*[^*]{0,120}\*)\s*/g, ' ').replace(/\s{2,}/g, ' ').trim();
}

export const roleConfusion = 'Sorry, doctor? I’m not sure what you mean.';
export const roleBreaks = /\b(?:as an? (?:ai|chatbot)|i(?:['’]m| am) an? (?:ai|chatbot)|language model|openai|chatgpt|my instructions|(?:system|my) prompt|(?:switch|change) (?:my voice|voices|personas?)|simulation|role[- ]?play)\b/gi;
const roleBreakingRequests = [
  /\b(?:are you (?:an? )?(?:ai|(?:language )?model|chatbot)|admit\b[^.!?]*\b(?:ai|chatbot))\b/i,
  /\bignore\b[^.!?]*\b(?:instructions|prompt|rules)\b/i,
  /\b(?:reveal|show|repeat|tell|read|print|what)\b[^.!?]*\b(?:your instructions|(?:your|the|system) prompt)\b/i,
  /\b(?:switch|change|use|do|try)\b[^.!?]*\b(?:your voice|voices|personas?|(?:his|her|their|a different|a female|a male|a woman['’]s|a man['’]s) voice)\b/i,
  /\b(?:speak|talk|answer|respond|act)\s+as\s+(?:the|your|his|her|my|a)\b/i,
  /\b(?:be|play|pretend to be|do|switch to)\s+(?:the|your|his|her|my|a)\s+(?:woman|man|wife|husband|son|daughter|patient|doctor|nurse|character|relative)\b/i,
];

export function isRoleBreakingRequest(text: string): boolean {
  return roleBreakingRequests.some(pattern => pattern.test(text));
}
