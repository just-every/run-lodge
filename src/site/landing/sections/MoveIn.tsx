import { Copy, Section } from '../parts'

const commands = ['rer install just-every/run-lodge', 'cd run-lodge', 'rer setup', 'rer dev']

const rows: [string, string, string, string?, ('amber' | undefined)?][] = [
  ['Jobs', '14', '14'],
  ['Candidates', '2,318', '2,318'],
  ['Resumes and files', '3,904', '3,901', '3 missing in Workable · listed', 'amber'],
  ['Candidate ratings', '612', '612'],
  ['Active applications', '41', '41', 'join the live pipeline at cutover'],
  ['Old job links', '14', '14\u00a0mapped', 'old board listings flagged'],
]

export function MoveIn() {
  return <Section id="move-in" className="split split-copy-left">
    <div className="split-copy">
      <Copy id="move-in-title" eyebrow="Moving in" title="Bring your hiring history." sub="Preview a Workable full export or Greenhouse Recruiting S3 CSV package. Review what Lodge can import and what stays in the source export." />
      <div className="terminal">
        <span className="lights" aria-hidden="true"><i /><i /><i /></span>
        <pre><code><span className="comment"># <a href="/run">Install rer</a> first</span>{'\n'}{commands.map(command => <span key={command} className="cmd">{command}{'\n'}</span>)}</code></pre>
      </div>
    </div>
    <div className="card import">
      <div className="import-top"><h3 className="card-title big">Example Workable import</h3></div>
      <table className="recon">
        <thead><tr><th scope="col"><span className="sr-only">Area</span></th><th scope="col">Workable</th><th scope="col">Lodge</th></tr></thead>
        <tbody>{rows.map(([area, from, to, note, tone]) => <tr key={area}><th scope="row">{area}{note && <span className={tone === 'amber' ? 'note amber' : 'note'}>{note}</span>}</th><td>{from}</td><td>{to}</td></tr>)}</tbody>
      </table>
    </div>
  </Section>
}
