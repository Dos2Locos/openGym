import { t } from '../lib/i18n.js'
import Declaration from './Declaration.jsx'

// The notice an athlete accepts to share `health` with a professional (X1, design.md D3). Its
// version is the server's (HEALTH_NOTICE_VERSION in api/db/professional.js), served with
// GET /api/me/pro: raising it there makes everyone accept again. The two declarations start empty,
// and being of age is asked once per account, only when it was never declared.
export default function HealthNotice({ name, adult, agree, setAgree, ofAge, setOfAge }) {
  return <div className="card small" style={{ textAlign: 'start', margin: '10px 0' }} role="group" aria-label={t('Sharing health data')}>
    <strong>{t('Sharing health data with {0}', name)}</strong>
    <ul style={{ margin: '8px 0', paddingInlineStart: 18, lineHeight: 1.5 }}>
      <li>{t('What: the health data you record in openGym, such as injuries or limitations you note down.')}</li>
      <li>{t('With whom: only {0}, the professional you are linking with.', name)}</li>
      <li>{t('What for: so they can follow your training and adapt what they prescribe to you.')}</li>
      <li>{t('You can take it back whenever you like. It stops on their very next request, and the rest of the link stays.')}</li>
      <li>{t('openGym runs what your professional prescribes. It does not diagnose and it does not write rehabilitation programmes.')}</li>
      <li>{t('Each reading is recorded, and you can see it under “Who has seen my data”.')}</li>
    </ul>
    <div className="dim">{t('Health data is especially sensitive. Share it only if you want to; saying no changes nothing about the rest of the link.')}</div>
    <Declaration checked={agree} onChange={setAgree}>{t('I have read this and I agree to share my health data with {0}', name)}</Declaration>
    {!adult && <Declaration checked={ofAge} onChange={setOfAge} hint={t('Asked once. Only that you said so is kept, never your date of birth.')}>{t('I declare that I am of legal age')}</Declaration>}
  </div>
}
