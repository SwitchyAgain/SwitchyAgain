import {errorMessage} from './error_message';
import React, {useEffect, useMemo, useRef, useState} from 'react';
import {message} from './i18n_client';
import {explainRequest} from './options_api_client';
import type {Options, RequestExplanation, RequestExplainStep} from './options_client_types';
import {getState} from './state_client';
import {ProfileInline, ProfileSelect, allProfilesFromOptions, profileByName} from './profile_widgets';
import {formatRequestUrl, profileFromExplanation, routeTraceStepCondition, routeTraceSteps} from './route_trace_logic';
import {richMessage} from './rich_message';
import {
  NETWORK_REQUEST_IGNORE_LIST_ENABLED_KEY,
  NETWORK_REQUEST_IGNORE_LIST_KEY,
  networkRequestIgnoreListFromText,
  networkRequestIgnoreText
} from './network_request_ignore';

export type RequestLensProps = {
  currentProfileName?: string;
  embedded?: boolean;
  options?: Options | null;
  onOptionsChange?: (options: Options) => void;
};

function FinalResult({explanation, options}: {explanation: RequestExplanation; options?: Options | null}) {
  const final = explanation.final;
  const profile = profileFromExplanation(options, final.profile || explanation.finalProfile);
  return (
    <span className="route-trace-final">
      {profile && <ProfileInline profile={profile} />}
      {final.kind === 'system' && <span className="text-muted">{message('routeTrace_systemProxy', 'System proxy')}</span>}
      {final.kind === 'pac' && <span className="text-muted">{message('routeTrace_pacScript', 'PAC script')}</span>}
      {final.pacResult && <code>{final.pacResult}</code>}
      {!profile && !final.pacResult && final.kind !== 'system' && final.kind !== 'pac' && (
        <span>{message('routeTrace_unknownResult', 'Unknown')}</span>
      )}
    </span>
  );
}

function StepTarget({options, step}: {options?: Options | null; step: RequestExplainStep}) {
  const profile = profileFromExplanation(options, step.targetProfile);
  if (profile) {
    return <ProfileInline profile={profile} />;
  }
  if (step.pacResult) {
    return <code>{step.pacResult}</code>;
  }
  return <span className="text-muted">{message('routeTrace_stop', 'Stop')}</span>;
}

function StepRow({options, step}: {options?: Options | null; step: RequestExplainStep}) {
  const labels: Record<string, string> = {
    attachedRuleList: message('routeTrace_step_attachedRuleList', 'Rule list rules'),
    bypass: message('routeTrace_step_bypass', 'Bypass'),
    globalBypass: message('routeTrace_step_globalBypass', 'Global Bypass'),
    supplementalBypass: message('routeTrace_step_supplementalBypass', 'Supplemental Bypass'),
    default: message('routeTrace_step_default', 'Default'),
    direct: message('routeTrace_step_direct', 'Direct'),
    profile: message('routeTrace_step_profile', 'Profile'),
    proxy: message('routeTrace_step_proxy', 'Proxy'),
    rule: message('routeTrace_step_rule', 'Rule'),
    temporaryRule: message('routeTrace_step_temporaryRule', 'Temporary rule')
  };
  const condition = routeTraceStepCondition(step);
  return (
    <tr>
      <td className="route-trace-step-kind">{labels[step.kind] || step.kind}</td>
      <td className="route-trace-step-condition">{condition}</td>
      <td>
        <StepTarget options={options} step={step} />
      </td>
    </tr>
  );
}

function ExplanationResult({explanation, options}: {explanation: RequestExplanation; options?: Options | null}) {
  const currentProfile = profileFromExplanation(options, explanation.currentProfile);
  const startProfile = profileFromExplanation(options, explanation.startProfile);
  const steps = routeTraceSteps(explanation.steps);
  return (
    <section className="settings-group route-trace-result">
      <h4>{message('routeTrace_result', 'Result')}</h4>
      {explanation.tempRulesActive && (
        <p className="help-text text-warning">
          <span className="glyphicon glyphicon-filter" />{' '}
          {message(
            'routeTrace_tempRulesActive',
            'Temporary rules are active; requests are checked against temporary rules before the current profile.'
          )}
        </p>
      )}
      {explanation.errors?.map((error) => (
        <div className="alert alert-danger" role="alert" key={error}>
          <span className="glyphicon glyphicon-remove" /> {error}
        </div>
      ))}
      {explanation.warnings.includes('pacProfileLimited') && (
        <p className="help-text text-warning">
          <span className="glyphicon glyphicon-info-sign" />{' '}
          {message('routeTrace_pacLimited', 'PAC scripts are delegated to the browser and cannot be fully expanded here.')}
        </p>
      )}
      <table className="table table-condensed route-trace-summary">
        <tbody>
          <tr>
            <th>{message('routeTrace_request', 'Request')}</th>
            <td>
              <code>{formatRequestUrl(explanation.request.url)}</code>
            </td>
          </tr>
          <tr>
            <th>{message('routeTrace_currentProfile', 'Current profile')}</th>
            <td>{currentProfile ? <ProfileInline profile={currentProfile} /> : <span className="text-muted">-</span>}</td>
          </tr>
          <tr>
            <th>{message('routeTrace_startProfile', 'Start profile')}</th>
            <td>{startProfile ? <ProfileInline profile={startProfile} /> : <span className="text-muted">-</span>}</td>
          </tr>
          <tr>
            <th>{message('routeTrace_finalResult', 'Final result')}</th>
            <td>
              <FinalResult explanation={explanation} options={options} />
            </td>
          </tr>
        </tbody>
      </table>
      {steps.length > 0 && (
        <>
          <h4>{message('routeTrace_trace', 'Trace')}</h4>
          <table className="table table-condensed route-trace-steps">
            <thead>
              <tr>
                <th>{message('routeTrace_step', 'Step')}</th>
                <th>{message('routeTrace_condition', 'Condition')}</th>
                <th>{message('routeTrace_target', 'Target')}</th>
              </tr>
            </thead>
            <tbody>
              {steps.map((step, index) => (
                <StepRow key={`${step.kind}-${index}`} options={options} step={step} />
              ))}
            </tbody>
          </table>
        </>
      )}
    </section>
  );
}

export function RequestLens({currentProfileName: initialCurrentProfileName, embedded = false, options, onOptionsChange}: RequestLensProps) {
  const [url, setUrl] = useState('https://example.com/');
  const [profileName, setProfileName] = useState('');
  const [currentProfileName, setCurrentProfileName] = useState(initialCurrentProfileName || '');
  const [status, setStatus] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle');
  const [error, setError] = useState('');
  const [explanation, setExplanation] = useState<RequestExplanation | null>(null);
  const [networkRequestIgnoreDraft, setNetworkRequestIgnoreDraft] = useState(() => networkRequestIgnoreText(options));
  const optionsRef = useRef<Options | null | undefined>(options);
  const profiles = useMemo(() => allProfilesFromOptions(options), [options]);
  const currentProfile = profileByName(options, currentProfileName);
  const routeInfoEnabled = options?.['-routeInfoEnabled'] !== false;
  const routeInfoRequestDetailsEnabled = options?.['-routeInfoRequestDetailsEnabled'] === true;
  const networkRequestIgnoreListEnabled = options?.[NETWORK_REQUEST_IGNORE_LIST_ENABLED_KEY] === true;

  useEffect(() => {
    if (initialCurrentProfileName) {
      setCurrentProfileName(initialCurrentProfileName);
    }
  }, [initialCurrentProfileName]);

  useEffect(() => {
    if (initialCurrentProfileName) {
      return;
    }
    getState<string>('currentProfileName')
      .then((name) => setCurrentProfileName(name || ''))
      .catch(() => {});
  }, [initialCurrentProfileName]);

  useEffect(() => {
    optionsRef.current = options;
    const nextText = networkRequestIgnoreText(options);
    setNetworkRequestIgnoreDraft((current) =>
      networkRequestIgnoreText(networkRequestIgnoreListFromText(current)) === nextText ? current : nextText
    );
  }, [options]);

  function updateOption(key: string, value: unknown) {
    const currentOptions = optionsRef.current;
    if (!currentOptions || !onOptionsChange) {
      return;
    }
    const nextOptions = {
      ...currentOptions,
      [key]: value
    };
    optionsRef.current = nextOptions;
    onOptionsChange(nextOptions);
  }

  function changeNetworkRequestIgnoreList(value: string) {
    setNetworkRequestIgnoreDraft(value);
    updateOption(NETWORK_REQUEST_IGNORE_LIST_KEY, networkRequestIgnoreListFromText(value));
  }

  function explain(event: React.FormEvent) {
    event.preventDefault();
    setStatus('loading');
    setError('');
    setExplanation(null);
    explainRequest({
      url,
      profileName: profileName || undefined
    })
      .then((result) => {
        setExplanation(result);
        setStatus('ready');
      })
      .catch((err: unknown) => {
        setError(errorMessage(err));
        setStatus('error');
      });
  }

  const content = (
    <>
      <div className="page-header">
        <h2>{message('options_tab_requestLens', 'Request Lens')}</h2>
      </div>
      <section className="settings-group width-limit">
        <h3>{message('options_group_networkRequests', 'Network Requests')}</h3>
        <div className="checkbox">
          <label>
            <input
              type="checkbox"
              checked={routeInfoEnabled}
              onChange={(event) => updateOption('-routeInfoEnabled', event.currentTarget.checked)}
            />
            <span> {message('options_routeInfoEnabled', 'Enable Route Info')}</span>
          </label>
          <p className="help-block">
            {message(
              'options_routeInfoEnabledHelp',
              'Show Route Info in the popup and enable request-related diagnostics. When disabled, failed-request detection, request details, and the ignore list are not used.'
            )}
          </p>
        </div>
        <div className="checkbox">
          <label>
            <input
              id="react-monitor-web-requests"
              type="checkbox"
              checked={options?.['-monitorWebRequests'] !== false}
              onChange={(event) => updateOption('-monitorWebRequests', event.currentTarget.checked)}
            />
            <span> {message('options_monitorWebRequests', 'Show count of failed web requests for resources in the current tab.')}</span>
          </label>
          <p className="help-block">
            {richMessage(
              'options_monitorWebRequestsHelp',
              'A yellow badge will be displayed on the icon if some resources fail to load,<br>and you can set the profile for such resources conveniently via the popup menu.'
            )}
          </p>
        </div>
        <div className="checkbox">
          <label>
            <input
              type="checkbox"
              checked={routeInfoRequestDetailsEnabled}
              onChange={(event) => updateOption('-routeInfoRequestDetailsEnabled', event.currentTarget.checked)}
            />
            <span> {message('options_routeInfoRequestDetailsEnabled', 'Show request details in Route Info')}</span>
          </label>
          <p className="help-block">
            {message(
              'options_routeInfoRequestDetailsEnabledHelp',
              'Load captured requests and routing results in the Requests section. This can be slow on pages with many resources.'
            )}
          </p>
        </div>
      </section>
      <section className="settings-group width-limit">
        <div className="checkbox">
          <label>
            <input
              type="checkbox"
              checked={networkRequestIgnoreListEnabled}
              onChange={(event) => updateOption(NETWORK_REQUEST_IGNORE_LIST_ENABLED_KEY, event.currentTarget.checked)}
            />
            <span> {message('options_networkRequestIgnoreListEnabled', 'Enable Ignore List for Route Info.')}</span>
          </label>
          <p className="help-block">
            {message(
              'options_networkRequestIgnoreListEnabledHelp',
              'When enabled, matching failed requests are shown as ignored in Route Info, and they do not trigger the failed-request badge.'
            )}
          </p>
        </div>
      </section>
      {networkRequestIgnoreListEnabled && (
        <section className="settings-group">
          <h3>{message('options_networkRequestIgnoreList', 'Ignore List')}</h3>
          <p className="help-block">{message('options_networkRequestIgnoreListHelp', 'Use one wildcard pattern per line.')}</p>
          <textarea
            aria-label={message('options_networkRequestIgnoreList', 'Ignore List')}
            id="react-network-request-ignore-list"
            className="monospace form-control width-limit"
            rows={10}
            value={networkRequestIgnoreDraft}
            onChange={(event) => changeNetworkRequestIgnoreList(event.currentTarget.value)}
          />
        </section>
      )}
      <section className="settings-group width-limit route-trace-input">
        <h3>{message('options_group_routeTrace', 'Route Trace')}</h3>
        <form onSubmit={explain}>
          <div className="form-group">
            <label htmlFor="route-trace-url">URL</label>
            <input
              className="form-control"
              id="route-trace-url"
              spellCheck={false}
              type="text"
              value={url}
              onChange={(event) => setUrl(event.currentTarget.value)}
            />
          </div>
          <div className="form-group">
            <label>{message('routeTrace_profile', 'Profile')}</label>
            <div>
              <ProfileSelect
                defaultIcon="glyphicon-random"
                defaultText={message('routeTrace_currentAppliedProfile', 'Current applied profile')}
                inline
                name={profileName}
                options={options}
                profiles={profiles}
                onChange={setProfileName}
              />
              {!profileName && (
                <span className="route-trace-current">
                  {currentProfile ? <ProfileInline profile={currentProfile} /> : <span aria-hidden="true">&nbsp;</span>}
                </span>
              )}
            </div>
          </div>
          <button className="btn btn-primary" type="submit" disabled={status === 'loading' || !url.trim()}>
            <span className="glyphicon glyphicon-search" /> {message('routeTrace_explain', 'Trace')}
          </button>
        </form>
      </section>
      {status === 'error' && (
        <div className="alert alert-danger" role="alert">
          <span className="glyphicon glyphicon-remove" /> {error}
        </div>
      )}
      {status === 'loading' && <p className="text-muted">{message('routeTrace_loading', 'Loading...')}</p>}
      {explanation && <ExplanationResult explanation={explanation} options={options} />}
    </>
  );

  if (embedded) {
    return content;
  }
  return <main className="container-fluid react-options">{content}</main>;
}
