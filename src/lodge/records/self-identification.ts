import { cleared, isAdmin } from '../core/access'
import type { State } from '../core/state'
import { integer, list, now, oneOf, optionalText, requireThat, text, type Actor, type Data } from '../core/types'
import { languageTag } from '../languages/posts'

export const QUESTION_GROUPS = {
  eeo: { label: 'EEO', slots: 4 },
  'ofccp-disability': { label: 'OFCCP disability', slots: 2 },
  'ofccp-veteran': { label: 'OFCCP veteran', slots: 2 },
} as const

type Group = keyof typeof QUESTION_GROUPS
type Question = { id: string; group: Group; text: string; options: string[] }
export type Questionnaire = {
  language: string; version: number; title: string; notice: string; consentLabel: string;
  declineLabel: string; questions: Question[]; publishedAt: string;
}
type Response = { question: string; status: 'answered'; answer: string } | { question: string; status: 'declined' }
export type SelfIdentification = {
  type: 'self-identification'; application: string; questionnaire: Questionnaire; responses: Response[];
  consent: boolean; noticeVersion: number; cpraNoticeVersion: number | null; at: string;
}
type Settings = { version: number; questionnaire: Questionnaire | null }

const groups = Object.keys(QUESTION_GROUPS) as Group[]
export const canPublishQuestionnaire = (a: Actor, vacancy: Data) =>
  !a.agent && isAdmin(a) && !vacancy.imported && cleared(a, vacancy, 'confidential')

export function questionnaireSettings(s: State, vacancy: string, language: string): Settings {
  return s.find('self-identification-form', vacancy + ':' + language) as Settings | undefined ?? { version: 0, questionnaire: null }
}

export function publishQuestionnaire(s: State, a: Actor, input: Data) {
  const vacancy = s.get('vacancy', input.vacancy, 'Job')
  requireThat(canPublishQuestionnaire(a, vacancy), 'Only a hiring admin with access to this job can publish a questionnaire', 403)
  const language = languageTag(input.language), intent = oneOf(input.intent, ['publish', 'unpublish'] as const, 'Questionnaire action')
  const current = questionnaireSettings(s, vacancy.id, language)
  requireThat(integer(input.version, 'Current version', 0, Number.MAX_SAFE_INTEGER) === current.version, 'The questionnaire changed. Reload before editing it.', 409)
  requireThat(intent !== 'unpublish' || current.questionnaire, 'No questionnaire is published for this language', 409)
  const version = current.version + 1
  let questionnaire: Questionnaire | null = null
  if (intent === 'publish') {
    requireThat(input.reviewed === true, 'Confirm the employer reviewed the questions, applicability and privacy notices', 409)
    const questions = list(input.questions, 'Questions', 8, (item, i): Question => {
      requireThat(item && typeof item === 'object' && !Array.isArray(item), 'Send a question')
      const q = item as Data, group = oneOf(q.group, groups, 'Question group')
      const options = list(q.options, 'Answer choices', 25, option => text(option, 'Answer choice', 240))
      requireThat(options.length >= 2 && new Set(options.map(o => o.toLowerCase())).size === options.length, 'Provide at least two distinct answer choices per question')
      return { id: String(i + 1), group, text: text(q.text, 'Question text', 4000), options }
    })
    requireThat(questions.length > 0 && groups.every(g => questions.filter(q => q.group === g).length <= QUESTION_GROUPS[g].slots), 'Add at least one question and use the available slots for each group')
    const declineLabel = text(input.declineLabel, 'Decline choice label', 240)
    requireThat(questions.every(q => q.options.every(o => o.toLowerCase() !== declineLabel.toLowerCase())), 'Use the separate decline label for the decline choice')
    questionnaire = {
      language, version, questions, declineLabel, title: text(input.title, 'Questionnaire title', 160),
      notice: text(input.notice, 'Voluntary self-identification notice', 8000),
      consentLabel: text(input.consentLabel, 'Consent statement', 500), publishedAt: now(),
    }
  }
  s.put('self-identification-form', vacancy.id + ':' + language, { vacancy: vacancy.id, language, version, questionnaire })
  s.audit(a, intent === 'publish' ? 'self-identification-published' : 'self-identification-unpublished', 'vacancy:' + vacancy.id, { language, version })
  return { version, questionnaire }
}

export function questionnaireResponse(form: Questionnaire | null, version: unknown, consent: unknown, input: unknown) {
  const changed = 'The voluntary questionnaire changed. Reload the application and review it again.'
  requireThat(form ? String(version) === String(form.version) : (version == null || version === '') && input == null && consent == null, changed, 409)
  if (!form) return []
  requireThat(input == null || typeof input === 'object' && !Array.isArray(input), 'Send voluntary choices by question ID')
  const values = input as Data | undefined
  requireThat(Object.keys(values ?? {}).every(id => form.questions.some(q => q.id === id)), changed, 409)
  const responses: Response[] = []
  for (const q of form.questions) {
    const value = optionalText(values?.[q.id], 'Voluntary choice', 240)
    if (value === 'declined') responses.push({ question: q.id, status: 'declined' })
    else if (value) {
      const option = q.options.find((_, i) => value === String(i + 1))
      requireThat(option, 'Choose an answer listed in the voluntary questionnaire')
      requireThat(consent === true || consent === 'yes', 'Confirm consent to submit voluntary answers, or leave those questions blank')
      responses.push({ question: q.id, status: 'answered', answer: option })
    }
  }
  return responses
}

/** The board API and native forms use the same version and choice codes. */
export function questionnaireChoices(form: Questionnaire, question: Question) {
  return [...question.options.map((label, i) => ({ value: String(i + 1), label })), { value: 'declined', label: form.declineLabel }]
}
