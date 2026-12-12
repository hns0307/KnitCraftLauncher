import { useState } from 'react';
import { isIntegrityReport } from '../shared/contracts/instance-integrity.js';
import type { IntegrityFinding, IntegrityQuery, IntegrityReport, IntegrityStatus } from '../shared/contracts/instance-integrity.js';
import { MESSAGES as m } from '../shared/locales/messages.js';

const areaName: Record<IntegrityFinding['area'], string> = {
  manifest: m.integrityManifest, versionJson: m.integrityVersion, dependencyJson: m.integrityDependency,
  object: m.integrityObject, version: m.integrityClient, libraries: m.integrityLibrary,
  assets: m.integrityAsset, resources: m.integrityResource,
};
const statusName: Record<IntegrityStatus, string> = {
  missing: m.integrityMissing, corrupt: m.integrityCorrupt, unknown: m.integrityUnknown,
};

function Findings({ report }: { report: IntegrityReport }) {
  const problems = report.missing + report.corrupt + report.unknown;
  return <>
    <p role="status" data-integrity-result={problems ? 'issues' : 'complete'}>
      {m.integrityChecked} {report.checked} · {problems
        ? <>{m.integrityMissing} {report.missing} · {m.integrityCorrupt} {report.corrupt} · {m.integrityUnknown} {report.unknown}</>
        : m.integrityComplete}
    </p>
    {problems > 0 && <details>
      <summary>{m.integrityDetails} ({report.findings.length}/{problems})</summary>
      <ul>{report.findings.map(item => <li key={item.ordinal}>
        #{item.ordinal} · {areaName[item.area]} · {statusName[item.status]}
        {'artifactId' in item && <code>{item.artifactId}</code>}
      </li>)}</ul>
      <p className="storage-note">{m.integrityGuidance}</p>
    </details>}
  </>;
}

/** The parent keys this read-only panel by root, instance and revision so old replies cannot follow a selection. */
export function InstanceIntegrity({ query }: { query: IntegrityQuery }) {
  const [result, setResult] = useState<IntegrityReport | 'checking' | { error: string }>();
  const read = window.oucl?.checkInstanceIntegrity;
  if (typeof read !== 'function') return null;
  const inspect = async () => {
    setResult('checking');
    try {
      const response = await read(query);
      if (response.ok && isIntegrityReport(response.data, query)) { setResult(response.data); return; }
      const error = response.ok ? m.integrityUnavailable : response.error.code === 'INSTANCE_BUSY' ? m.integrityBusy
        : response.error.code === 'NEEDS_RECOVERY' ? m.integrityEvidenceMissing : m[response.error.messageKey];
      setResult({ error });
    } catch { setResult({ error: m.integrityUnavailable }); }
  };
  return <section className="instance-integrity" aria-label={m.integrityCheck}>
    <button className="secondary" disabled={result === 'checking'} onClick={() => { void inspect(); }}>
      {result === 'checking' ? m.integrityChecking : m.integrityCheck}
    </button>
    <p className="storage-note">{m.integrityScope}</p>
    {result && result !== 'checking' && ('error' in result
      ? <p className="form-error" role="alert">{result.error}</p> : <Findings report={result} />)}
  </section>;
}
