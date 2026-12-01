/** Validate the online journey's custody without changing any archived hiring evidence. */
export function validateOnlineReferences({ rows, get, reference, refuse }) {
  const stamped = value => typeof value === 'string' && Number.isFinite(Date.parse(value));
  const nonempty = value => typeof value === 'string' && value.trim().length > 0;
  const linked = (record, app) => {
    let person = reference('candidate', record.candidate);
    while (person.mergedInto) person = reference('candidate', person.mergedInto);
    refuse(!person.deleted && person.id === app.candidate);
  };
  for (const row of rows.filter(r => r.kind === 'reference-request')) {
    const request = get(row.kind, row.id), app = reference('application', request.application);
    const questionnaire = reference('reference-questionnaire', app.id);
    linked(request, app);
    linked(questionnaire, app);
    refuse(request.id === app.id && questionnaire.application === app.id && Array.isArray(questionnaire.versions));
    const version = questionnaire.versions.find(v => v?.version === request.questionnaireVersion);
    refuse(Array.isArray(version?.questions) && version.questions.length > 0);
    refuse(version.questions.every(question => question && nonempty(question.id) && nonempty(question.text)));
    refuse(Array.isArray(request.referees) && request.referees.length <= 5);
    const nominees = new Set();
    for (const referee of request.referees) {
      refuse(referee && nonempty(referee.id) && nonempty(referee.name) && nonempty(referee.email) && nonempty(referee.relationship));
      refuse(!nominees.has(referee.id) && stamped(referee.consentRecordedAt));
      nominees.add(referee.id);
      if (referee.invite !== undefined) refuse(referee.invite && stamped(referee.invite.expiresAt) && !Object.hasOwn(referee.invite, 'hash'));
    }
  }
  for (const row of rows.filter(r => r.kind === 'reference-record')) {
    const record = get(row.kind, row.id), app = reference('application', record.application);
    linked(record, app);
    if (record.versions?.[0]?.method !== 'online-submission') continue;
    const request = reference('reference-request', app.id);
    const nominee = request.referees.find(referee => referee.id === record.id);
    const [submission] = record.versions;
    refuse(nominee && record.versions.length === 1 && submission.version === 1 && submission.questionnaireVersion === request.questionnaireVersion);
    refuse(['name', 'email', 'relationship'].every(field => submission.referee?.[field] === nominee[field]));
    refuse(submission.nominatedWithConsentAt === nominee.consentRecordedAt && stamped(submission.at));
    if (submission.consentConfirmedAt !== undefined) refuse(submission.consentConfirmedAt === submission.at);
    const { questions } = get('reference-questionnaire', app.id).versions.find(v => v?.version === submission.questionnaireVersion);
    refuse(Array.isArray(submission.answers) && submission.answers.length === questions.length);
    refuse(questions.every((question, i) => {
      const answer = submission.answers[i];
      return answer?.question === question.id && answer.text === question.text && nonempty(answer.answer);
    }));
  }
}
