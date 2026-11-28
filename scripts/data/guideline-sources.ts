export interface GuidelineSource {
  id: string;
  title: string;
  publisher: string;
  url: string;
  licence: string;
  licenceUrl: string;
  topics: string[];
  kind?: 'wikipedia' | 'jats-file';
  /** jats-file only: path relative to the repo root */
  file?: string;
  /** jats-file only: titles of the <sec> elements to keep (whole subtree) */
  sections?: string[];
}

const openRnBook = 'https://www.ncbi.nlm.nih.gov/books/NBK610815/';

function openRn(id: string, title: string, file: string, sections: string[], topics: string[]): GuidelineSource {
  return {
    id, title, topics, sections, kind: 'jats-file',
    file: `data/raw/openrn/openrnnf2e_NBK610815/${file}`,
    publisher: 'Open RN, Chippewa Valley Technical College',
    url: openRnBook,
    licence: 'CC BY 4.0',
    licenceUrl: 'https://creativecommons.org/licenses/by/4.0/',
  };
}

function wikipedia(id: string, title: string, topics: string[]): GuidelineSource {
  return {
    id, title, topics,
    publisher: 'Wikipedia contributors',
    url: `https://en.wikipedia.org/wiki/${encodeURIComponent(title.replaceAll(' ', '_'))}`,
    licence: 'CC BY-SA 4.0',
    licenceUrl: 'https://creativecommons.org/licenses/by-sa/4.0/',
  };
}

export const guidelineSources = [
  wikipedia('wiki-spikes', 'SPIKES', ['spikes']),
  wikipedia('wiki-calgary-cambridge', 'Calgary\u2013Cambridge model', ['cc']),
  wikipedia('wiki-medical-history', 'Medical history', ['cc']),
  wikipedia('wiki-doctor-patient', 'Doctor\u2013patient relationship', ['cc', 'gmc-consent']),
  wikipedia('wiki-confidentiality', 'Physician\u2013patient privilege', ['gmc-conf']),
  wikipedia('wiki-informed-consent', 'Informed consent', ['gmc-consent']),
  wikipedia('wiki-shared-decisions', 'Shared decision-making in medicine', ['cc', 'gmc-consent']),
  wikipedia('wiki-teach-back', 'Teach-back method', ['cc']),
  wikipedia('wiki-health-literacy', 'Health literacy', ['cc']),
  wikipedia('wiki-stroke', 'Stroke', ['aha-stroke', 'fast', 'nihss']),
  wikipedia('wiki-tia', 'Transient ischemic attack', ['aha-stroke', 'fast']),
  wikipedia('wiki-fast', 'FAST (stroke)', ['fast', 'aha-stroke']),
  wikipedia('wiki-nihss', 'National Institutes of Health Stroke Scale', ['nihss']),
  wikipedia('wiki-neuro-exam', 'Neurological examination', ['fast', 'nihss']),
  wikipedia('wiki-atrial-fibrillation', 'Atrial fibrillation', ['aha-stroke']),
  wikipedia('wiki-smoking-cessation', 'Smoking cessation', ['aha-stroke']),
  wikipedia('wiki-active-listening', 'Active listening', ['cc', 'spikes']),
  wikipedia('wiki-empathy', 'Empathy', ['cc', 'spikes', 'nurse']),
  openRn('openrn-communication', 'Nursing Fundamentals 2e: Communication', 'ptii.nxml',
    ['Basic Communication Concepts', 'Communicating With Patients'], ['cc', 'spikes', 'gmc-conf']),
  openRn('openrn-diverse-patients', 'Nursing Fundamentals 2e: Diverse Patients', 'ptiii.nxml',
    ['Patient’s Bill of Rights', 'Culturally Sensitive Care', 'Cultural Assessment', 'Culturally Responsive Care'],
    ['cc', 'gmc-conf']),
  openRn('openrn-legal-ethical', 'Nursing Fundamentals 2e: Legal & Ethical Considerations', 'pti.nxml',
    ['Legal & Ethical Considerations'], ['gmc-consent', 'gmc-conf']),
  openRn('openrn-assessment-interview', 'Nursing Fundamentals 2e: Sources of Assessment Data', 'ptiv.nxml',
    ['Sources of Assessment Data'], ['cc']),
  openRn('openrn-grief-loss', 'Nursing Fundamentals 2e: Grief and Loss', 'ptxvii.nxml',
    ['Basic Concepts', 'Applying the Nursing Process to Grief'], ['spikes', 'cc']),
];
