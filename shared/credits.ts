import { source as hannah } from '../cases/hannah-collins.json';
import { source as claire } from '../cases/claire-donnelly.json';
import { source as gregory } from '../cases/gregory-hale.json';
import { guidelineSources } from '../scripts/data/guideline-sources';

interface Credit {
  name: string;
  author: string;
  license: string;
  url: string;
  changes: string;
  licenseUrl?: string;
}

const avaturn = {
  url: 'https://avaturn.me',
  license: 'Avaturn Terms of Use',
  licenseUrl: 'https://docs.google.com/document/d/e/2PACX-1vT5_TR6-MNs29LqI-LLKHvIKHVE0iluuapOpHODGRVDaqyfuCsEgaiE3ZIliI1-FN_-9rxJZ3iVo_jJ/pub',
};
const talkingHead = 'https://github.com/met4citizen/TalkingHead';

export const educationNotice = 'Practice tool for education. Not a medical device; cases are fictional characters.';
export const credits: { group: string; items: Credit[] }[] = [
  { group: 'Room and characters', items: [
    { name: 'Updated Hospital Room', author: 'The Center for Digital Humanities UArizona', license: 'CC BY 4.0',
      url: 'https://sketchfab.com/3d-models/updated-hospital-room-750ab38d2cba46729bd495820d001325',
      licenseUrl: 'https://creativecommons.org/licenses/by/4.0/', changes: 'Textures resized for the browser.' },
    { name: 'Frank, Linda, Tom and Margaret', author: 'VIP team, using Avaturn', ...avaturn,
      changes: 'Created from synthetic portraits. The team prepared the rigs and added mouth shapes for speech.' },
    { name: 'Hannah Collins and Claire Donnelly · woman30.glb', ...avaturn,
      author: 'Team asset from public/avatars/woman.glb on the essa-feature branch, exported with Avaturn and Blender',
      license: 'Avaturn Terms of Use (no separate asset licence recorded)',
      changes: 'Prepared speech visemes and widened vowels. Hannah has warm auburn hair and a blue outfit tint. Claire has dark brown hair and a rose outfit tint.' },
    { name: 'Gregory Hale · frank.glb', author: 'VIP team’s Avaturn export, also used for Frank Miller', ...avaturn,
      changes: 'Shares Frank’s prepared rig and widened speech vowels. Dark chestnut hair, a muted teal outfit and a warmer skin tint on the face and body.' },
    { name: 'David and Julia · david.glb / julia.glb', author: 'Ready Player Me', url: talkingHead + '#licenses',
      license: 'Individual asset licences undocumented', changes: 'Bundled unchanged. TalkingHead identifies CC BY-NC 4.0 for its Ready Player Me example brunette.glb.' },
    { name: 'Fallback character · mpfb.glb', author: 'TalkingHead example, made with Blender and MPFB', license: 'CC0',
      licenseUrl: 'https://creativecommons.org/publicdomain/zero/1.0/', url: talkingHead, changes: 'Bundled unchanged.' },
  ] },
  { group: 'Clinical cases', items: [
    ...([['Hannah Collins', hannah], ['Claire Donnelly', claire], ['Gregory Hale', gregory]] as const)
      .map(([person, source]) => ({
        name: person + ' · ' + source.id, author: source.dataset, license: source.license, url: source.url,
        licenseUrl: 'https://creativecommons.org/licenses/by-nc-sa/4.0/',
        changes: source.title + '. ' + source.note,
      })),
  ] },
  { group: 'Fonts', items: [
    { name: 'Manrope', author: 'The Manrope Project Authors', changes: 'Interface text.',
      license: 'SIL Open Font License 1.1', url: 'https://fonts.google.com/specimen/Manrope',
      licenseUrl: 'https://github.com/google/fonts/blob/main/ofl/manrope/OFL.txt' },
    { name: 'Unbounded', author: 'The Unbounded Project Authors', changes: 'Headings and display text.',
      license: 'SIL Open Font License 1.1', url: 'https://fonts.google.com/specimen/Unbounded',
      licenseUrl: 'https://github.com/google/fonts/blob/main/ofl/unbounded/OFL.txt' },
    { name: 'JetBrains Mono', author: 'The JetBrains Mono Project Authors', changes: 'Monospaced text.',
      license: 'SIL Open Font License 1.1', url: 'https://fonts.google.com/specimen/JetBrains+Mono',
      licenseUrl: 'https://github.com/google/fonts/blob/main/ofl/jetbrainsmono/OFL.txt' },
  ] },
  { group: 'Software', items: [
    { name: 'TalkingHead', author: 'Mika Suominen', license: 'MIT', url: talkingHead, changes: 'Bundled the TalkingHead module and connected its avatar animation to the patient’s speech and expressions.' },
    { name: 'HeadAudio', author: 'Mika Suominen', license: 'MIT', url: 'https://github.com/met4citizen/HeadAudio', changes: 'Bundled the prebuilt HeadAudio module and connected it to the patient’s audio for lip sync.' },
    { name: 'three.js', author: 'three.js authors', license: 'MIT', url: 'https://github.com/mrdoob/three.js', changes: 'Bundled the npm package with the app’s room, character materials and camera setup.' },
    { name: 'MediaPipe Tasks Vision', author: 'Google', license: 'Apache-2.0', url: 'https://github.com/google-ai-edge/mediapipe', changes: 'Integrated face and pose tracking in the browser and added local loading for the models and WebAssembly runtime.' },
  ] },
  { group: 'Guideline corpus', items: guidelineSources.map(source => ({
    name: source.kind === 'jats-file' ? 'Open RN Nursing Fundamentals 2e · ' + source.title : 'Wikipedia · ' + source.title,
    author: source.publisher, license: source.licence, url: source.url, licenseUrl: source.licenceUrl,
    changes: 'Selected passages indexed for retrieval.',
  })) },
];
