const object = value => !!value && typeof value === 'object' && !Array.isArray(value);
const duration = value => {
 const match = typeof value === 'string' && /^(?:(\d{2}):)?([0-5]\d):([0-5]\d)$/.exec(value);
 return match && match[0] === value ? Number(match[1] ?? 0) * 3600 + Number(match[2]) * 60 + Number(match[3]) : -1;
};
const version = value => Number.isSafeInteger(value) && value > 0;
const dated = entry => typeof entry.by === 'string' && entry.by.length > 0 &&
 typeof entry.at === 'string' && Number.isFinite(Date.parse(entry.at));
const decision = entry => object(entry) && dated(entry) && ['agreed', 'declined'].includes(entry.decision) &&
 (entry.version === undefined || version(entry.version));
const passageText = value => typeof value === 'string' && value.length > 0 && value === value.trim() && !/[\r\n\u2028\u2029]/.test(value);

export function validateTranscript(value, reference, refuse) {
 const interview = reference('interview', value.interview);
 refuse(value.id === interview.id && value.application === interview.application);
 const panellists = interview.participants;
 refuse(Array.isArray(panellists) && panellists.length > 0 && panellists.every(person => typeof person === 'string'));
 if (value.candidate !== undefined) {
  refuse(decision(value.candidate) && value.candidate.policyConfirmed === (value.candidate.decision === 'agreed'));
 }
 if (value.panel !== undefined) {
  refuse(object(value.panel));
  for (const [person, entry] of Object.entries(value.panel)) {
   refuse(panellists.includes(person) && decision(entry) && entry.by === person);
  }
 }
 if (value.transcript === undefined) return;
 const transcript = value.transcript;
 refuse(object(transcript) && version(transcript.version) && dated(transcript) && panellists.includes(transcript.by));
 // A withdrawn decision can coexist with custody of the original recording evidence.
 refuse(value.candidate && panellists.every(person => value.panel?.[person]));
 refuse(Array.isArray(transcript.passages) && transcript.passages.length > 0 && transcript.passages.length <= 3000);
 let previous = 0, length = 0;
 for (const passage of transcript.passages) {
  refuse(object(passage) && passageText(passage.text));
  const offset = duration(passage.timestamp);
  refuse(offset >= previous);
  previous = offset;
  length += passage.timestamp.length + passage.text.length + 2;
 }
 refuse(length - 1 <= 160_000);
}

export function validateTranscriptCitation(note, reference, refuse) {
 const record = reference('interview-transcript', note.interview);
 const interview = reference('interview', record.interview);
 const app = reference('application', note.application);
 const job = reference('vacancy', app.vacancy);
 const citation = note.citation;
 refuse(note.application === record.application && Array.isArray(interview.participants) && interview.participants.includes(note.author));
 refuse(object(citation) && version(citation.rubricVersion) && version(citation.transcriptVersion) && version(record.transcript?.version));
 const rubric = Array.isArray(job.rubrics) && job.rubrics.find(r => r?.version === citation.rubricVersion);
 refuse(typeof citation.criterion === 'string' && typeof citation.criterionName === 'string' &&
  Array.isArray(rubric?.criteria) && rubric.criteria.some(c => c?.id === citation.criterion && c.name === citation.criterionName));
 refuse(Number.isSafeInteger(citation.passage) && citation.passage >= 0 && citation.passage < 3000 &&
  duration(citation.timestamp) >= 0 && passageText(citation.quote) && citation.quote.length <= 160_000);
 refuse(citation.transcriptVersion <= record.transcript.version);
 // Older citations are snapshots. Citations of the current revision must match the original passage.
 if (citation.transcriptVersion === record.transcript.version) {
  const passage = record.transcript.passages?.[citation.passage];
  refuse(passage?.timestamp === citation.timestamp && passage.text === citation.quote);
 }
}
