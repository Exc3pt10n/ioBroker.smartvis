import { t, tn } from '../../../src/shared/i18n';
import { useState } from 'react';
import { anonymizeDiagnosis } from '../../../src/shared/anonymize';
import type { SvDiagnosis } from '../../../src/shared/protocol';
import { connection, useConnection } from '../connection';

const REASONS: Record<string, string> = {
    'no-match': t('no matching roles'),
    filtered: t('device type hidden for this adapter'),
};

/** Datei im Browser speichern */
function download(name: string, content: string): void {
    const url = URL.createObjectURL(new Blob([content], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.append(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Erkennung prüfen: erkannte Geräte je Adapter, Kanäle ohne Kachel mit Grund und Datenpunkten,
 * anonymer Bericht zum Teilen. Wird erst auf Knopfdruck geladen (kann bei großen Anlagen umfangreich sein).
 */
export function DiagnosisCard(): React.JSX.Element {
    const { version, status } = useConnection();
    const [report, setReport] = useState<SvDiagnosis | undefined>();
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<string | undefined>();

    const load = (): void => {
        setLoading(true);
        setError(undefined);
        connection.diagnose().then(
            r => {
                setReport(r);
                setLoading(false);
            },
            (e: Error) => {
                setError(e.message);
                setLoading(false);
            },
        );
    };

    const devices = report?.adapters.reduce((n, a) => n + a.devices, 0) ?? 0;
    // Alle Kanäle ohne Kachel; die Liste hat höchstens 300 davon
    const missing = report?.adapters.reduce((n, a) => n + a.unmatched, 0) ?? 0;
    const listed = report?.unmatched.length ?? 0;

    return (
        <section className="card diag">
            <h2 className="subtitle">🔍 {t('Detection')}</h2>
            {!report ? (
                <p className="detail__note">
                    {t(
                        'Shows which devices SmartVis detected per adapter and which channels got no tile – with the reason and the data points they contain.',
                    )}
                </p>
            ) : (
                <p className={`info__summary${missing ? ' system__summary--warn' : ''}`}>
                    {tn(devices, '{n} device detected', '{n} devices detected')}
                    {missing
                        ? ` · ${tn(missing, '{n} channel without tile', '{n} channels without tile')}`
                        : ` · ${t('everything detected')}`}
                </p>
            )}
            {error && <p className="detail__note diag__error">⚠️ {error}</p>}
            {report && (
                <>
                    <table className="diag__table">
                        <thead>
                            <tr>
                                <th scope="col">Adapter</th>
                                <th scope="col">{t('Devices')}</th>
                                <th scope="col">{t('without tile')}</th>
                            </tr>
                        </thead>
                        <tbody>
                            {report.adapters.map(a => (
                                <tr key={a.adapter}>
                                    <th scope="row">
                                        {a.adapter}
                                        {a.supported && (
                                            <span
                                                className="diag__known"
                                                title={t('SmartVis knows the object structure of this adapter')}
                                            >
                                                {' '}
                                                ✓
                                            </span>
                                        )}
                                    </th>
                                    <td>{a.devices}</td>
                                    <td>{a.unmatched || '–'}</td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                    {listed > 0 && (
                        <details className="info__details">
                            <summary>
                                {listed < missing
                                    ? t('Channels without tile (first {shown} of {total})', {
                                          shown: listed,
                                          total: missing,
                                      })
                                    : `${t('Channels without tile')} (${listed})`}
                            </summary>
                            <ul className="diag__list">
                                {report.unmatched.map(e => (
                                    <li key={e.id}>
                                        <details>
                                            <summary>
                                                <span className="diag__name">{e.name}</span>{' '}
                                                <span className="diag__meta">
                                                    {e.adapter} · {REASONS[e.reason] || e.reason}
                                                </span>
                                            </summary>
                                            <p className="diag__id">{e.id}</p>
                                            <ul className="diag__states">
                                                {e.states.map(s => (
                                                    <li key={s.key}>
                                                        <code>{s.key}</code> {s.role || '–'}
                                                        {s.code ? ` (${s.code})` : ''}
                                                        {s.type ? ` · ${s.type}` : ''}
                                                        {s.unit ? ` · ${s.unit}` : ''}
                                                        {s.write ? ` · ${t('writable')}` : ''}
                                                    </li>
                                                ))}
                                            </ul>
                                        </details>
                                    </li>
                                ))}
                            </ul>
                        </details>
                    )}
                </>
            )}
            <div className="custom__actions">
                <button
                    type="button"
                    className="action"
                    disabled={loading || status !== 'online'}
                    onClick={load}
                >
                    {loading ? t('Checking …') : report ? t('Check again') : t('Check detection')}
                </button>
                {report && (
                    <button
                        type="button"
                        className="action"
                        onClick={() =>
                            download(
                                `smartvis-diagnosis-${new Date().toISOString().slice(0, 10)}.json`,
                                JSON.stringify(anonymizeDiagnosis(report, version || ''), null, 2),
                            )
                        }
                    >
                        {t('Save anonymous report')}
                    </button>
                )}
            </div>
            {report && (
                <p className="detail__note">
                    {t(
                        'The report only contains adapters, data point keys and roles – no names, rooms, IDs or values. Attached to a GitHub issue, it helps to improve the detection for more adapters.',
                    )}
                </p>
            )}
        </section>
    );
}
