import { esc } from '../http/public'
import type { Data } from '../core/types'

export function responseFields(survey: Data) {
  const spanish = survey.language === 'es'
  const identity = spanish ? 'Identidad' : 'Response identity'
  const questions = survey.questions.map((question: string, index: number) =>
    `<label>${esc(question)}<select aria-label="${esc(question)}" name="score-${index}" required><option value="">${spanish ? 'Elegir' : 'Choose'}…</option>${[1, 2, 3, 4, 5].map(n => `<option value="${n}">${n}</option>`).join('')}</select></label>`).join('')
  return questions + `<label>${identity}<select aria-label="${identity}" name="mode"><option value="anonymous">${spanish ? 'Anónima' : 'Anonymous'}</option><option value="identified">${spanish ? 'Con mi identidad' : 'Identified'}</option></select></label>
<label><input type="checkbox" name="identify" value="yes"> ${spanish ? 'Si elijo identificarme, acepto vincular mi identidad y los tiempos del proceso a estas respuestas.' : 'If I choose Identified, I agree to attach my identity and process timings to these answers.'}</label>
<label><input type="checkbox" name="consent" value="yes" required> ${spanish ? 'Quiero compartir mi experiencia.' : 'I choose to share my experience.'}</label>`
}

export function surveyNotice(language: string) {
  return language === 'es'
    ? 'Participar es opcional. Las respuestas anónimas no se vinculan a su candidatura. Conservamos las respuestas durante un máximo de 30 días. No se usan para puntuar su idoneidad.'
    : 'Participation is optional. Anonymous answers are not linked to your application. Answers are kept for at most 30 days and never score your suitability.'
}

export function surveySubmitLabel(language: string) {
  return language === 'es' ? 'Enviar respuestas' : 'Share experience'
}

export function portalSurveyLink(path: string, survey: Data) {
  const heading = survey.language === 'es' ? 'Encuesta sobre su experiencia' : 'Candidate experience survey'
  return `<h2>${heading}</h2><p><a href="${esc(path)}">${esc(survey.title)}</a></p>`
}

export function portalSurveyForm(path: string, survey: Data, questionnaire: string, optedIn: boolean, complete: boolean) {
  const spanish = survey.language === 'es'
  const back = `<p><a href="${esc(path)}">${spanish ? 'Su candidatura' : 'Your application'}</a></p>`
  if (complete) return `<h1>${spanish ? 'Gracias' : 'Thank you'}</h1><p role="status">${spanish ? 'Su experiencia se ha registrado.' : 'Your experience was recorded.'}</p>${back}`
  const action = optedIn ? 'share' : 'opt-in'
  const label = optedIn ? surveySubmitLabel(survey.language) : spanish ? 'Participar en esta encuesta' : 'Opt in to this survey'
  return `<h1>${esc(survey.title)}</h1><p>${surveyNotice(survey.language)}</p>
<form method="post">
<input type="hidden" name="questionnaire" value="${esc(questionnaire)}">
${optedIn ? responseFields(survey) : ''}
<button type="submit" name="action" value="${action}">${label}</button>
</form>${back}`
}
