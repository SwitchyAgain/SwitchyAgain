import {errorMessage} from './error_message';
import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {createRoot} from 'react-dom/client';
import {About} from './about';
import {clearWindowTimeout, closeWindow, locationHash, setLocationHash, setWindowTimeout} from './browser_env';
import {GeneralSettings} from './general_settings';
import {ProxyExceptionsPage} from './proxy_exceptions';
import {ImportExport} from './import_export';
import {callBackground} from './background_client';
import {message} from './i18n_client';
import {downloadBlob, openShortcutConfig} from './navigation_client';
import {
  loadOptions,
  patchOptions,
  renameProfile as renameProfileFromBackground,
  replaceRef as replaceRefFromBackground,
  resetOptions,
  updateProfile as updateProfileFromBackground
} from './options_api_client';
import type {Options, ProxyFeature} from './options_client_types';
import {getState, lastUrl, lastUrlAsync, setState} from './state_client';
import {OptionsAlert, OptionsShell} from './options_shell';
import {
  attachedProfileDraft,
  attachedProfileOption,
  cloneOptions,
  cloneAuth,
  composeOmegaRuleList,
  createPacExport,
  DEFAULT_PROXY_AUTH_CAPABILITIES,
  DEFAULT_PROXY_DNS_CAPABILITIES,
  deleteAttachedProfileOption,
  deleteProfileOption,
  deleteProfileScopeAssignments,
  duplicatableProfilesFromOptions,
  duplicateProfileOption,
  firstFixedProfileName,
  isPatchEmpty,
  isProfileNameHidden,
  isProfileNameReserved,
  isSwitchProfile,
  numberOption,
  optionsPatch,
  profileDraft,
  profileDownloadErrorMessage,
  profileOption,
  profileUpdating,
  referencedProfiles,
  safeProfileFileName,
  setProfileOption,
  sameValue,
  updateProfileError,
  updateProfileRevision
} from './options_logic';
import {parseRoute, routeHref} from './options_routes';
import {ConfirmModal, OptionsHandoffLockedModal, OptionsHandoffModal} from './confirm_modals';
import {useBeforeUnload, useWindowEvent} from './dom_event_hooks';
import {OPTIONS_GUIDE_STEPS, OptionsGuide, SWITCH_PROFILE_GUIDE_STEPS, type OptionsGuideState} from './options_guide';
import {WelcomeModal} from './options_modals';
import {NewProfileModal, ProxyAuthModal, RenameProfileModal, type NewProfileSpec} from './profile_modals';
import {
  FixedProfileContent,
  PacProfile,
  ProfileShell,
  RuleListProfile,
  SwitchProfileStatefulContent,
  UnsupportedProfile,
  VirtualProfile
} from './profile_content';
import {RequestLens} from './request_lens';
import {
  Profile,
  isBuiltinProfile,
  isFixedProfile,
  isPacProfile,
  isRuleListProfile,
  isVirtualProfile,
  profileByName
} from './profile_widgets';
import {
  DEFAULT_PROFILE_SCOPE_CAPABILITIES,
  ProfileScopeSettingsPage,
  hasVisibleProfileScopes,
  visibleProfileScopes,
  type ProfileScopeCapabilities,
  type ProfileScopeContainerInfo
} from './profile_scope_settings';
import {
  ProfileGroupModal,
  ProfileGroupsPage,
  addProfileGroup,
  profileGroupsEnabled,
  profileGroupsForOptions,
  type ProfileGroupDraft
} from './profile_groups';
import {supplementalListsForOptions} from './supplemental_lists';
import {
  NamedSwitchProfileModel,
  SwitchProfileModel,
  SwitchRuleSourceState,
  addRule,
  applyParsedSource,
  attachNew,
  attachedIdentity,
  cloneRule,
  createAttachedOptions,
  detectAdvancedConditionTypes,
  moveRule,
  parseSource,
  parsedSourceChangesProfile,
  profileKey,
  removeAttached,
  removeRule,
  resetRuleProfiles,
  setAttachedEnabled,
  setDefaultProfile,
  updateConditionField,
  updateConditionType,
  updateIpCondition,
  updateRuleNote,
  updateRuleProfile,
  updateRuleWeekday
} from './switch_profile_runtime';
import {UiSettings} from './ui_settings';
import {
  cancelOptionsHandoff,
  clearOptionsHandoffFromLocation,
  connectOptionsHandoff,
  optionsHandoffIdFromLocation,
  resolveOptionsHandoff,
  type OptionsHandoffAction
} from './options_handoff_client';
import type {
  FixedProfileModel,
  FixedProfileBypassCondition,
  FixedProfileProxyChangeOptions,
  FixedProfileProxyField,
  FixedProfileScheme,
  NamedFixedProfileModel,
  NamedPacProfileModel,
  PacProfileModel,
  Profile as ProfileModel,
  ProfileAuth,
  ProfileAuthMap,
  ProfileAuthKey,
  ProxyAuthCapabilities,
  ProxyDnsCapabilities,
  PacProfileField,
  RuleListProfileAttachedField,
  RuleListProfileField,
  RuleListProfileModel,
  VirtualProfileModel
} from './profile_types';
import type {RouteName} from './options_routes';

type AlertState = {
  i18n?: string;
  message?: string;
  type?: string;
} | null;

type ModalState =
  | {
      kind: 'applyOptions';
    }
  | {
      kind: 'cannotDeleteProfile';
      profile: Profile;
      refs: Profile[];
    }
  | {
      kind: 'deleteProfile';
      profile: Profile;
    }
  | {
      kind: 'newProfile';
    }
  | {
      fromName: string;
      kind: 'renameProfile';
      navigateAfterRename?: boolean;
    }
  | {
      kind: 'resetOptions';
    }
  | {
      kind: 'sourceDraft';
    }
  | {
      auth?: ProfileAuth;
      authKey: ProfileAuthKey;
      kind: 'proxyAuth';
      profileName: string;
    }
  | {
      fromName: string;
      kind: 'replaceProfile';
      toName: string;
    }
  | {
      kind: 'createProfileGroupForProfile';
      profileName: string;
    }
  | {
      kind: 'welcome';
      profileName: string;
      upgrade: boolean;
    }
  | null;

type AppliedOptionsAction = (appliedOptions: Options) => void | Promise<void>;
type PendingDraftAction = (nextOptions?: Options) => unknown;

type PendingSourceEditorState = {
  editSource: boolean;
  profileName: string;
  source?: SwitchRuleSourceState | null;
} | null;

function applySourceToOptions(sourceOptions: Options, profileName: string, source: SwitchRuleSourceState) {
  const nextSource = {
    ...source,
    code: source.code || ''
  };
  const profile = profileOption<NamedSwitchProfileModel>(sourceOptions, profileName, isSwitchProfile);
  if (!profile) {
    nextSource.error = {
      message: message('options_profileNotFound', `Profile ${profileName} does not exist! The options may be corrupted.`, profileName)
    };
    return {
      ok: false,
      source: nextSource
    };
  }
  const identity = attachedIdentity(profile.name);
  const attached = attachedProfileOption(sourceOptions, identity) || null;
  const attachedOptions = createAttachedOptions(profile, attached);
  const result = parseSource(nextSource.code, sourceOptions);
  if (result.error) {
    nextSource.error = result.error;
  } else {
    nextSource.error = undefined;
  }
  if (nextSource.error) {
    return {
      ok: false,
      source: {
        ...nextSource,
        error: {
          message: nextSource.error?.message || 'Unable to parse profile source.'
        }
      }
    };
  }
  const parsedRules = result.rules || [];
  if (!parsedSourceChangesProfile(profile, attached, identity.attachedName, parsedRules)) {
    return {
      ok: true,
      source: null
    };
  }
  if (!applyParsedSource(profile, attached, attachedOptions, identity.attachedName, parsedRules)) {
    return {
      ok: true,
      source: null
    };
  }
  return {
    ok: true,
    source: null
  };
}

const PROFILE_COLORS = ['#9ce', '#9d9', '#fa8', '#fe9', '#d497ee', '#47b', '#5b5', '#d63', '#ca0'];
const FIXED_PROXY_AUTH_KEYS: Record<FixedProfileScheme, FixedProfileProxyField> = {
  '': 'fallbackProxy',
  http: 'proxyForHttp',
  https: 'proxyForHttps',
  ws: 'proxyForWs',
  wss: 'proxyForWss'
};
const OPTIONS_APP_STATE_KEYS = [
  'currentProfileName',
  'isSystemProfile',
  'profileScopeCapabilities',
  'proxyAuthCapabilities',
  'proxyDnsCapabilities',
  'proxyFeatures',
  'profileScopeContainers',
  'firstRun'
];

type OptionsAppInitialState = {
  activeProfileName: string;
  firstRun: string;
  profileScopeCapabilities: ProfileScopeCapabilities;
  profileScopeContainers: ProfileScopeContainerInfo[];
  proxyAuthCapabilities: ProxyAuthCapabilities;
  proxyDnsCapabilities: ProxyDnsCapabilities;
  proxyFeatures: ProxyFeature[];
};

function defaultOptionsAppInitialState(): OptionsAppInitialState {
  return {
    activeProfileName: 'direct',
    firstRun: '',
    profileScopeCapabilities: DEFAULT_PROFILE_SCOPE_CAPABILITIES,
    profileScopeContainers: [],
    proxyAuthCapabilities: DEFAULT_PROXY_AUTH_CAPABILITIES,
    proxyDnsCapabilities: DEFAULT_PROXY_DNS_CAPABILITIES,
    proxyFeatures: []
  };
}

function activeProfileNameFromState(name: unknown, isSystem: unknown) {
  return isSystem === true ? 'system' : typeof name === 'string' && name ? name : 'direct';
}

function loadOptionsAppInitialState(): Promise<OptionsAppInitialState> {
  return getState<
    | ProfileScopeCapabilities
    | ProxyAuthCapabilities
    | ProxyDnsCapabilities
    | ProxyFeature[]
    | ProfileScopeContainerInfo[]
    | string
    | boolean
  >(OPTIONS_APP_STATE_KEYS)
    .then(
      ([currentProfileName, isSystemProfile, capabilities, authCapabilities, dnsCapabilities, proxyFeatures, containers, firstRun]) => ({
        activeProfileName: activeProfileNameFromState(currentProfileName, isSystemProfile),
        firstRun: typeof firstRun === 'string' ? firstRun : '',
        profileScopeCapabilities: (capabilities as ProfileScopeCapabilities | undefined) || DEFAULT_PROFILE_SCOPE_CAPABILITIES,
        profileScopeContainers: Array.isArray(containers) ? (containers as ProfileScopeContainerInfo[]) : [],
        proxyAuthCapabilities: (authCapabilities as ProxyAuthCapabilities | undefined) || DEFAULT_PROXY_AUTH_CAPABILITIES,
        proxyDnsCapabilities: (dnsCapabilities as ProxyDnsCapabilities | undefined) || DEFAULT_PROXY_DNS_CAPABILITIES,
        proxyFeatures: Array.isArray(proxyFeatures) ? (proxyFeatures as ProxyFeature[]) : []
      })
    )
    .catch(() => defaultOptionsAppInitialState());
}

function guideStepCount(guide: OptionsGuideState) {
  return guide.kind === 'switch' ? SWITCH_PROFILE_GUIDE_STEPS.length : OPTIONS_GUIDE_STEPS.length;
}

function ModalFrame({children, onDismiss}: {children: React.ReactNode; onDismiss: () => void}) {
  return (
    <>
      <div className="modal-backdrop fade in" />
      <div
        className="modal fade in options-modal"
        role="dialog"
        style={{display: 'flex'}}
        tabIndex={-1}
        onMouseDown={(event) => {
          if (event.target === event.currentTarget) {
            onDismiss();
          }
        }}
      >
        <div className="modal-dialog">
          <div className="modal-content">{children}</div>
        </div>
      </div>
    </>
  );
}

function useHashRoute() {
  const [route, setRoute] = useState(() => parseRoute(locationHash()));
  const updateRoute = useCallback((nextRoute = parseRoute(locationHash()), opts?: {remember?: boolean}) => {
    setRoute(nextRoute);
    if (opts?.remember !== false) {
      lastUrl(routeHref(nextRoute.name, nextRoute.profileName ? {name: nextRoute.profileName} : undefined).replace(/^#/, ''));
    }
  }, []);
  const syncRoute = useCallback(() => {
    updateRoute();
  }, [updateRoute]);
  const navigateRoute = useCallback(
    (name: RouteName, params?: Record<string, string>) => {
      const href = routeHref(name, params);
      setLocationHash(href);
      updateRoute(parseRoute(href));
    },
    [updateRoute]
  );
  useWindowEvent('hashchange', syncRoute);

  useEffect(() => {
    let cancelled = false;
    if (locationHash()) {
      syncRoute();
      return;
    }
    lastUrlAsync()
      .then((storedUrl) => {
        if (cancelled) {
          return;
        }
        const href = storedUrl ? `#${storedUrl.replace(/^#/, '')}` : routeHref('about');
        setLocationHash(href);
        updateRoute(parseRoute(href), {
          remember: Boolean(storedUrl)
        });
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          console.error('Failed to restore the last options page.', error);
          const href = routeHref('about');
          setLocationHash(href);
          updateRoute(parseRoute(href), {remember: false});
        }
      });
    return () => {
      cancelled = true;
    };
  }, [syncRoute, updateRoute]);
  return {navigateRoute, route};
}

function SwitchProfilePreview({
  onDownload,
  onOptionsReplaceDraft,
  onSourceEditorStateChange,
  options,
  profile,
  proxyFeatures,
  sourceEditor,
  showConditionHelp = false,
  updatingProfiles,
  updateOptionsDraft,
  updateProfile
}: {
  onDownload: (name: string) => void;
  onOptionsReplaceDraft?: (nextOptions: Options) => void;
  onSourceEditorStateChange?: (state: {editSource: boolean; source?: SwitchRuleSourceState | null}) => void;
  options: Options;
  profile: NamedSwitchProfileModel;
  sourceEditor?: {editSource: boolean; source?: SwitchRuleSourceState | null} | null;
  showConditionHelp?: boolean;
  updatingProfiles: Record<string, boolean>;
  updateOptionsDraft: (updater: (options: Options) => void | false) => void;
  updateProfile: <TProfile extends ProfileModel = ProfileModel>(profileName: string, updater: (profile: TProfile) => void) => void;
  proxyFeatures?: ProxyFeature[];
}) {
  const identity = attachedIdentity(profile.name);
  const attached = attachedProfileOption(options, identity) || null;
  const attachedOptions = createAttachedOptions(profile, attached);
  const showConditionTypes = numberOption(options['-showConditionTypes'], detectAdvancedConditionTypes(profile));

  function mutateProfile(updater: (nextProfile: SwitchProfileModel) => void) {
    updateProfile<SwitchProfileModel>(profile.name, updater);
  }

  function mutateAttached(updater: (nextAttached: RuleListProfileModel) => void) {
    updateOptionsDraft((nextOptions) => {
      const nextAttached = attachedProfileDraft(nextOptions, identity);
      updater(nextAttached);
      updateProfileRevision(nextAttached);
      nextOptions[identity.attachedKey] = nextAttached;
    });
  }

  function updateAttachedField<TField extends RuleListProfileAttachedField>(field: TField, value: RuleListProfileModel[TField]) {
    mutateAttached((nextAttached) => {
      nextAttached[field] = value;
    });
  }

  function applySource(source: SwitchRuleSourceState) {
    const nextOptions = cloneOptions(options);
    const result = applySourceToOptions(nextOptions, profile.name, source);
    if (result.ok === false) {
      return result;
    }
    onSourceEditorStateChange?.({
      editSource: false,
      source: null
    });
    onOptionsReplaceDraft?.(nextOptions);
    return {
      ok: true
    };
  }

  return (
    <SwitchProfileStatefulContent
      attached={attached}
      attachedOptions={attachedOptions}
      confirmDeletion={!!options['-confirmDeletion']}
      editSource={!!sourceEditor?.editSource}
      loadRules
      onApplySource={applySource}
      onAddRule={() => mutateProfile((nextProfile) => addRule(nextProfile, attachedOptions.defaultProfileName))}
      onAttachNew={() =>
        updateOptionsDraft((nextOptions) => {
          const nextProfile = profileOption<SwitchProfileModel>(nextOptions, profile.name);
          if (!nextProfile) {
            return;
          }
          attachNew(nextOptions, identity.attachedKey, nextProfile, identity.attachedName, attachedOptions);
          updateProfileRevision(nextProfile);
        })
      }
      onAttachedChange={updateAttachedField}
      onAttachedEnabledChange={(enabled) =>
        mutateProfile((nextProfile) => {
          setAttachedEnabled(nextProfile, attached, identity.attachedName, attachedOptions, enabled, attachedOptions.enabled);
        })
      }
      onAttachedMatchProfileChange={(name) =>
        mutateAttached((nextAttached) => {
          nextAttached.matchProfileName = name;
        })
      }
      onCloneRule={(index) => mutateProfile((nextProfile) => cloneRule(nextProfile, index))}
      onConditionFieldChange={(index, field, value) =>
        mutateProfile((nextProfile) => {
          updateConditionField(nextProfile.rules?.[index], field, value);
        })
      }
      onConditionTypeChange={(index, type) =>
        mutateProfile((nextProfile) => {
          updateConditionType(nextProfile.rules?.[index], type);
        })
      }
      onDefaultProfileChange={(name) =>
        updateOptionsDraft((nextOptions) => {
          const nextProfile = profileOption<SwitchProfileModel>(nextOptions, profile.name);
          if (!nextProfile) {
            return;
          }
          const nextAttached = attachedProfileOption(nextOptions, identity) || null;
          setDefaultProfile(nextProfile, nextAttached, attachedOptions, name);
          if (nextAttached) {
            updateProfileRevision(nextAttached);
          }
          updateProfileRevision(nextProfile);
        })
      }
      onDownload={onDownload}
      onEditorStateChange={onSourceEditorStateChange}
      onIpConditionInputChange={(index, value) =>
        mutateProfile((nextProfile) => {
          updateIpCondition(nextProfile.rules?.[index], value);
        })
      }
      onMoveRule={(fromIndex, toIndex) =>
        mutateProfile((nextProfile) => {
          moveRule(nextProfile.rules || [], fromIndex, toIndex);
        })
      }
      onNoteChange={(index, note) =>
        mutateProfile((nextProfile) => {
          updateRuleNote(nextProfile.rules?.[index], note);
        })
      }
      onProfileChange={(index, name) =>
        mutateProfile((nextProfile) => {
          updateRuleProfile(nextProfile.rules?.[index], name);
        })
      }
      onRemoveAttached={() =>
        updateOptionsDraft((nextOptions) => {
          const nextProfile = profileOption<SwitchProfileModel>(nextOptions, profile.name);
          const nextAttached = attachedProfileOption(nextOptions, identity);
          if (nextProfile && nextAttached) {
            removeAttached(nextOptions, identity.attachedKey, nextProfile, nextAttached);
            updateProfileRevision(nextProfile);
          }
        })
      }
      onRemoveRule={(index) => mutateProfile((nextProfile) => removeRule(nextProfile, index))}
      onResetRules={() => mutateProfile((nextProfile) => resetRuleProfiles(nextProfile, attachedOptions.defaultProfileName))}
      onWeekdayChange={(index, dayIndex, selected) =>
        mutateProfile((nextProfile) => {
          updateRuleWeekday(nextProfile.rules?.[index], dayIndex, selected);
        })
      }
      options={options}
      profile={profile}
      proxyFeatures={proxyFeatures}
      rules={profile.rules || []}
      show={showConditionHelp}
      showConditionTypes={showConditionTypes}
      source={sourceEditor?.source || null}
      updating={attached ? profileUpdating(updatingProfiles, attached.name) : false}
    />
  );
}

export function OptionsApp() {
  const {navigateRoute, route} = useHashRoute();
  const [savedOptions, setSavedOptions] = useState<Options | null>(null);
  const [options, setOptions] = useState<Options | null>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'saving' | 'error'>('loading');
  const [updatingProfiles, setUpdatingProfiles] = useState<Record<string, boolean>>({});
  const [modal, setModal] = useState<ModalState>(null);
  const [guide, setGuide] = useState<OptionsGuideState | null>(null);
  const [pendingOptionsGuideProfileName, setPendingOptionsGuideProfileName] = useState('');
  const [pendingApplyAction, setPendingApplyAction] = useState<AppliedOptionsAction | null>(null);
  const [pendingSourceDraftAction, setPendingSourceDraftAction] = useState<PendingDraftAction | null>(null);
  const [pendingSourceEditor, setPendingSourceEditor] = useState<PendingSourceEditorState>(null);
  const [optionsHandoffModal, setOptionsHandoffModal] = useState<{
    busy?: boolean;
    error?: string;
    handoffId: string;
  } | null>(() => {
    const handoffId = optionsHandoffIdFromLocation();
    return handoffId ? {handoffId} : null;
  });
  const [optionsHandoffLock, setOptionsHandoffLock] = useState<{handoffId: string} | null>(null);
  const [alert, setAlert] = useState<AlertState>(null);
  const [alertShown, setAlertShown] = useState(false);
  const [profileScopeCapabilities, setProfileScopeCapabilities] = useState<ProfileScopeCapabilities>(DEFAULT_PROFILE_SCOPE_CAPABILITIES);
  const [proxyAuthCapabilities, setProxyAuthCapabilities] = useState<ProxyAuthCapabilities>(DEFAULT_PROXY_AUTH_CAPABILITIES);
  const [proxyDnsCapabilities, setProxyDnsCapabilities] = useState<ProxyDnsCapabilities>(DEFAULT_PROXY_DNS_CAPABILITIES);
  const [proxyFeatures, setProxyFeatures] = useState<ProxyFeature[]>([]);
  const [profileScopeContainers, setProfileScopeContainers] = useState<ProfileScopeContainerInfo[]>([]);
  const [activeProfileName, setActiveProfileName] = useState('direct');
  const optionsHandoffConnectionRef = useRef<ReturnType<typeof connectOptionsHandoff> | null>(null);
  const applyOptionsRef = useRef<((opts?: {silent?: boolean}) => Promise<Options | void>) | null>(null);
  const discardOptionsRef = useRef<(() => void) | null>(null);
  const allowHandoffCloseRef = useRef(false);

  useEffect(() => {
    document.title = message('options_title', 'SwitchyAgain Options');
  });

  useEffect(() => {
    Promise.all([loadOptions(), loadOptionsAppInitialState()])
      .then(([loadedOptions, initialState]) => {
        const cloned = cloneOptions(loadedOptions);
        setSavedOptions(cloned);
        setOptions(cloneOptions(cloned));
        setProfileScopeCapabilities(initialState.profileScopeCapabilities);
        setProxyAuthCapabilities(initialState.proxyAuthCapabilities);
        setProxyDnsCapabilities(initialState.proxyDnsCapabilities);
        setProxyFeatures(initialState.proxyFeatures);
        setProfileScopeContainers(initialState.profileScopeContainers);
        setActiveProfileName(initialState.activeProfileName);
        setStatus('ready');
        showFirstRun(cloned, initialState.firstRun);
      })
      .catch((err: unknown) => {
        setAlert({
          type: 'error',
          message: errorMessage(err)
        });
        setAlertShown(true);
        setStatus('error');
      });
  }, []);

  const dirty = useMemo(() => {
    if (!savedOptions || !options) {
      return false;
    }
    return !sameValue(savedOptions, options);
  }, [options, savedOptions]);
  const pendingSourceDraftDirty = Boolean(pendingSourceEditor?.editSource && pendingSourceEditor.source?.touched);
  const optionsHandoffDirty = dirty || pendingSourceDraftDirty || status === 'saving';
  const showProfileScope = useMemo(
    () => hasVisibleProfileScopes(savedOptions, profileScopeCapabilities),
    [savedOptions, profileScopeCapabilities]
  );
  const showRequestLens = savedOptions?.['-showRequestLens'] !== false;
  const showProfilesCollapseToggle = savedOptions?.['-showProfilesCollapseToggle'] === true;
  const showProfileGroups = profileGroupsEnabled(savedOptions);
  const showProxyExceptions = Boolean(savedOptions?.['-proxyExceptionsEnabled']);
  const appliedVisibleProfileScopes = useMemo(
    () => visibleProfileScopes(savedOptions, profileScopeCapabilities),
    [savedOptions, profileScopeCapabilities]
  );
  const navigate = useCallback(
    (name: string, params?: Record<string, string>) => {
      navigateRoute(name as RouteName, params);
    },
    [navigateRoute]
  );

  useEffect(() => {
    if (status !== 'ready' || route.name !== 'profileScope' || showProfileScope) {
      return;
    }
    navigate('ui');
  }, [navigate, route.name, showProfileScope, status]);

  useEffect(() => {
    if (status !== 'ready' || route.name !== 'requestLens' || showRequestLens) {
      return;
    }
    navigate('ui');
  }, [navigate, route.name, showRequestLens, status]);

  useEffect(() => {
    if (status !== 'ready' || route.name !== 'profileGroups' || showProfileGroups) {
      return;
    }
    navigate('ui');
  }, [navigate, route.name, showProfileGroups, status]);

  useEffect(() => {
    if (status !== 'ready' || route.name !== 'proxyExceptions' || showProxyExceptions) {
      return;
    }
    navigate('ui');
  }, [navigate, route.name, showProxyExceptions, status]);

  useEffect(() => {
    if (status !== 'ready' || !appliedVisibleProfileScopes.container) {
      return;
    }
    loadProfileScopeContainerNames();
  }, [appliedVisibleProfileScopes.container, status]);

  useEffect(() => {
    if (
      status !== 'ready' ||
      !pendingOptionsGuideProfileName ||
      route.name !== 'profile' ||
      route.profileName !== pendingOptionsGuideProfileName ||
      modal
    ) {
      return;
    }

    let cancelled = false;
    let timeout: ReturnType<typeof setWindowTimeout> | undefined;

    function startWhenReady(attempt = 0) {
      const target = document.querySelector('.fixed-servers');
      if (!target && attempt < 30) {
        timeout = setWindowTimeout(() => startWhenReady(attempt + 1), 100);
        return;
      }
      if (cancelled) {
        return;
      }
      setPendingOptionsGuideProfileName('');
      if (target) {
        setGuide({
          kind: 'options',
          stepIndex: 0
        });
      }
    }

    timeout = setWindowTimeout(startWhenReady, 0);
    return () => {
      cancelled = true;
      clearWindowTimeout(timeout);
    };
  }, [modal, pendingOptionsGuideProfileName, route.name, route.profileName, status]);

  useEffect(() => {
    const connection = connectOptionsHandoff((handoffMessage) => {
      if (handoffMessage.type === 'optionsHandoffLock') {
        setOptionsHandoffLock({handoffId: handoffMessage.handoffId});
        return;
      }
      if (handoffMessage.type === 'optionsHandoffUnlock') {
        allowHandoffCloseRef.current = false;
        setOptionsHandoffLock((current) => {
          if (!handoffMessage.handoffId || current?.handoffId === handoffMessage.handoffId) {
            return null;
          }
          return current;
        });
        return;
      }
      if (handoffMessage.type === 'optionsHandoffResolve') {
        const {action, handoffId} = handoffMessage;
        setOptionsHandoffLock({handoffId});
        Promise.resolve()
          .then(() => {
            if (action === 'apply') {
              return applyOptionsRef.current?.({silent: true});
            }
            discardOptionsRef.current?.();
            return undefined;
          })
          .then(() => {
            allowHandoffCloseRef.current = true;
            optionsHandoffConnectionRef.current?.resolved(handoffId, action, true);
          })
          .catch((err: unknown) => {
            allowHandoffCloseRef.current = false;
            optionsHandoffConnectionRef.current?.resolved(handoffId, action, false, errorMessage(err));
          });
      }
    });
    optionsHandoffConnectionRef.current = connection;
    return () => {
      optionsHandoffConnectionRef.current = null;
      connection?.dispose();
    };
  }, []);

  useEffect(() => {
    optionsHandoffConnectionRef.current?.updateState(optionsHandoffDirty);
  }, [optionsHandoffDirty]);

  useEffect(() => {
    if (optionsHandoffModal?.handoffId) {
      optionsHandoffConnectionRef.current?.claim(optionsHandoffModal.handoffId);
    }
  }, [optionsHandoffModal?.handoffId]);

  useBeforeUnload(
    dirty || pendingSourceDraftDirty
      ? () => {
          if (allowHandoffCloseRef.current) {
            return;
          }
          return message(
            'options_optionsNotSaved',
            'Your modifications to the options have not been saved and will be lost if you proceed!'
          );
        }
      : null
  );

  function showFirstRun(loadedOptions: Options, firstRun: string) {
    if (!firstRun) {
      return;
    }
    void setState('firstRun', '').catch((error: unknown) => {
      console.error('Failed to clear the first-run marker.', error);
    });
    const profileName = firstFixedProfileName(loadedOptions);
    if (!profileName) {
      return;
    }
    setModal({
      kind: 'welcome',
      profileName,
      upgrade: firstRun === 'upgrade'
    });
  }

  function showAlert(nextAlert: AlertState) {
    setAlert(nextAlert);
    setAlertShown(Boolean(nextAlert));
    if (nextAlert) {
      setWindowTimeout(() => setAlertShown(false), 3000);
    }
  }

  function runUiAction(action: () => unknown) {
    try {
      void Promise.resolve(action()).catch((error: unknown) => {
        showAlert({
          type: 'error',
          message: error instanceof Error ? error.message : String(error)
        });
      });
    } catch (error) {
      showAlert({
        type: 'error',
        message: error instanceof Error ? error.message : String(error)
      });
    }
  }

  function showProfileNotFound(profileName: string) {
    showAlert({
      type: 'error',
      message: message('options_profileNotFound', `Profile ${profileName} does not exist! The options may be corrupted.`, profileName)
    });
  }

  function replaceOptions(nextOptions: Options, opts?: {dirty?: boolean}) {
    const cloned = cloneOptions(nextOptions);
    setOptions(cloneOptions(cloned));
    setPendingSourceEditor(null);
    if (!opts?.dirty) {
      setSavedOptions(cloned);
    }
  }

  function updateOptions(nextOptions: Options) {
    setOptions(cloneOptions(nextOptions));
  }

  function loadProfileScopeContainerNames() {
    callBackground('refreshProfileScopeContainerNames')
      .then((containers) => {
        if (Array.isArray(containers)) {
          setProfileScopeContainers(containers);
        }
      })
      .catch(() => {});
  }

  function updateOptionsDraft(updater: (nextOptions: Options) => void | false) {
    setOptions((current) => {
      if (!current) {
        return current;
      }
      const nextOptions = cloneOptions(current);
      if (updater(nextOptions) === false) {
        return current;
      }
      return nextOptions;
    });
  }

  function flushPendingSourceEditor(sourceOptions: Options) {
    const pending = pendingSourceEditor;
    if (!pending?.editSource || !pending.source?.touched) {
      return {
        ok: true,
        options: sourceOptions
      };
    }
    const nextOptions = cloneOptions(sourceOptions);
    const result = applySourceToOptions(nextOptions, pending.profileName, pending.source);
    if (result.ok === false) {
      setPendingSourceEditor({
        editSource: true,
        profileName: pending.profileName,
        source: result.source || pending.source
      });
      return {
        ok: false,
        options: sourceOptions
      };
    }
    setPendingSourceEditor(null);
    return {
      ok: true,
      options: nextOptions
    };
  }

  function updateProfile<TProfile extends ProfileModel = ProfileModel>(
    profileName: string,
    updater: (profile: TProfile) => void,
    defaults?: Partial<TProfile>
  ) {
    setOptions((current) => {
      if (!current) {
        return current;
      }
      const nextOptions = cloneOptions(current);
      const profile = profileDraft<TProfile>(nextOptions, profileName, defaults);
      updater(profile);
      updateProfileRevision(profile);
      setProfileOption(nextOptions, profileName, profile);
      return nextOptions;
    });
  }

  function createProfileGroupForProfile(profileName: string, groupDraft: ProfileGroupDraft) {
    updateOptionsDraft((nextOptions) => {
      const group = addProfileGroup(nextOptions, groupDraft);
      const profile = profileDraft<ProfileModel>(nextOptions, profileName);
      profile.profileGroupId = group.id;
      profile.profileGroupEnabled = true;
      updateProfileRevision(profile);
      setProfileOption(nextOptions, profileName, profile);
    });
    setModal(null);
  }

  function updateProfileField<TProfile extends ProfileModel, TField extends keyof TProfile>(
    profileName: string,
    field: TField,
    value: TProfile[TField]
  ) {
    updateProfile<TProfile>(profileName, (nextProfile) => {
      nextProfile[field] = value;
    });
  }

  function updateFixedProfileBypassList(profileName: string, value: FixedProfileBypassCondition[]) {
    updateProfileField<FixedProfileModel, 'bypassList'>(profileName, 'bypassList', value);
  }

  function updateFixedProfileBypassSections(profileName: string, value: FixedProfileModel['bypassSections']) {
    updateProfile<FixedProfileModel>(profileName, (nextProfile) => {
      if (!value || !value.length) {
        delete nextProfile.bypassSections;
        return;
      }
      nextProfile.bypassSections = value;
    });
  }

  function updatePacProfileField(profileName: string, field: PacProfileField, value: string) {
    updateProfileField<PacProfileModel, PacProfileField>(profileName, field, value);
  }

  function updateRuleListProfileField(profileName: string, field: RuleListProfileField, value: RuleListProfileModel[RuleListProfileField]) {
    updateProfileField<RuleListProfileModel, RuleListProfileField>(profileName, field, value);
  }

  function updateVirtualProfileTarget(profileName: string, name: string) {
    updateProfileField<VirtualProfileModel, 'defaultProfileName'>(profileName, 'defaultProfileName', name);
  }

  function updateFixedProfileProxy(
    profileName: string,
    field: FixedProfileProxyField,
    value?: FixedProfileModel[FixedProfileProxyField],
    changeOptions?: FixedProfileProxyChangeOptions
  ) {
    updateProfile<FixedProfileModel>(profileName, (nextProfile) => {
      if (changeOptions?.clearAuth && nextProfile.auth) {
        nextProfile.auth[field] = void 0;
      }
      if (typeof value === 'undefined') {
        delete nextProfile[field];
        return;
      }
      nextProfile[field] = value;
    });
  }

  function updateProfileAuth(profileName: string, authKey: ProfileAuthKey, auth: ProfileAuth) {
    updateProfile<ProfileModel & {auth?: ProfileAuthMap}>(profileName, (nextProfile) => {
      if (!auth?.username) {
        if (nextProfile.auth) {
          delete nextProfile.auth[authKey];
        }
        return;
      }
      if (!nextProfile.auth) {
        nextProfile.auth = {};
      }
      nextProfile.auth[authKey] = auth;
    });
  }

  function applyOptions(opts?: {silent?: boolean}) {
    if (!savedOptions || !options) {
      return Promise.resolve();
    }
    const flushed = flushPendingSourceEditor(options);
    if (!flushed.ok) {
      return Promise.reject(new Error('source parse error'));
    }
    const nextOptions = flushed.options;
    if (nextOptions !== options) {
      setOptions(cloneOptions(nextOptions));
    }
    const patch = optionsPatch(savedOptions, nextOptions);
    if (isPatchEmpty(patch)) {
      setSavedOptions(cloneOptions(nextOptions));
      if (!opts?.silent) {
        showAlert({type: 'success', i18n: 'options_saveSuccess'});
      }
      return Promise.resolve(nextOptions);
    }
    setStatus('saving');
    return patchOptions(patch)
      .then((loadedOptions) => {
        replaceOptions(loadedOptions);
        setStatus('ready');
        if (!opts?.silent) {
          showAlert({type: 'success', i18n: 'options_saveSuccess'});
        }
        return loadedOptions;
      })
      .catch((err: unknown) => {
        setStatus('ready');
        showAlert({
          type: 'error',
          message: errorMessage(err)
        });
        throw err;
      });
  }

  function discardOptions() {
    if (!savedOptions) {
      return;
    }
    const nextOptions = cloneOptions(savedOptions);
    setOptions(nextOptions);
    setPendingSourceEditor(null);
    showAlert(null);
    if (route.name === 'profile' && route.profileName && !profileByName(nextOptions, route.profileName)) {
      navigate('ui');
    }
  }

  applyOptionsRef.current = applyOptions;
  discardOptionsRef.current = discardOptions;

  function updateOptionsHandoffModal(
    updater: (current: NonNullable<typeof optionsHandoffModal>) => NonNullable<typeof optionsHandoffModal>
  ) {
    setOptionsHandoffModal((current) => (current ? updater(current) : current));
  }

  function completeOptionsHandoff(action: OptionsHandoffAction) {
    if (!optionsHandoffModal?.handoffId) {
      return;
    }
    const handoffId = optionsHandoffModal.handoffId;
    updateOptionsHandoffModal((current) => ({
      handoffId: current.handoffId,
      busy: true
    }));
    resolveOptionsHandoff(handoffId, action)
      .then(() => loadOptions())
      .then((loadedOptions) => {
        replaceOptions(loadedOptions);
        clearOptionsHandoffFromLocation();
        setOptionsHandoffModal(null);
      })
      .catch((err: unknown) => {
        updateOptionsHandoffModal((current) => ({
          handoffId: current.handoffId,
          error: errorMessage(err)
        }));
      });
  }

  function cancelOptionsHandoffModal() {
    if (!optionsHandoffModal?.handoffId) {
      closeWindow();
      return;
    }
    const handoffId = optionsHandoffModal.handoffId;
    updateOptionsHandoffModal((current) => ({
      handoffId: current.handoffId,
      busy: true
    }));
    cancelOptionsHandoff(handoffId).catch(() => {
      updateOptionsHandoffModal((current) => ({
        handoffId: current.handoffId,
        error: message(
          'options_optionsHandoffCloseFailed',
          'Could not close this settings page. Close this tab manually to continue in the other settings page, or apply/discard the changes here.'
        )
      }));
    });
  }

  function requireAppliedOptions(action: AppliedOptionsAction) {
    if (!options) {
      return Promise.resolve();
    }
    if (pendingSourceDraftDirty) {
      setPendingSourceDraftAction(() => (nextOptions?: Options) => requireAppliedOptionsForOptions(action, nextOptions || options));
      setModal({
        kind: 'sourceDraft'
      });
      return Promise.resolve();
    }
    return requireAppliedOptionsForOptions(action, options);
  }

  function requireAppliedOptionsForOptions(action: AppliedOptionsAction, sourceOptions: Options) {
    if (savedOptions && sameValue(savedOptions, sourceOptions)) {
      return Promise.resolve(action(sourceOptions));
    }
    setPendingApplyAction(() => action);
    setModal({
      kind: 'applyOptions'
    });
    return Promise.resolve();
  }

  function requireCleanSourceDraft(action: PendingDraftAction) {
    if (!pendingSourceDraftDirty || !options) {
      return Promise.resolve(action(options || undefined));
    }
    setPendingSourceDraftAction(() => action);
    setModal({
      kind: 'sourceDraft'
    });
    return Promise.resolve();
  }

  function confirmApplyOptions() {
    const action = pendingApplyAction;
    setModal(null);
    setPendingApplyAction(null);
    return applyOptions({silent: true})
      .then((loadedOptions) => {
        const appliedOptions = loadedOptions || options;
        if (!appliedOptions || !action) {
          return;
        }
        return Promise.resolve(action(appliedOptions));
      })
      .catch(() => undefined);
  }

  function applyPendingSourceDraft() {
    if (!options) {
      return null;
    }
    const flushed = flushPendingSourceEditor(options);
    if (!flushed.ok) {
      return null;
    }
    if (flushed.options !== options) {
      setOptions(cloneOptions(flushed.options));
    }
    return flushed.options;
  }

  function confirmSourceDraft(actionType: 'applySource' | 'discardSource') {
    const action = pendingSourceDraftAction;
    setPendingSourceDraftAction(null);
    let nextOptions = options || undefined;
    if (actionType === 'applySource') {
      const flushedOptions = applyPendingSourceDraft();
      if (!flushedOptions) {
        setModal(null);
        return Promise.resolve();
      }
      nextOptions = flushedOptions;
    }
    if (actionType === 'discardSource') {
      setPendingSourceEditor(null);
    }
    setModal(null);
    return Promise.resolve(action?.(nextOptions)).catch(() => undefined);
  }

  function setProfileUpdating(profileName: string, updating: boolean) {
    const key = profileKey(profileName);
    setUpdatingProfiles((current) => {
      const next = {...current};
      if (updating) {
        next[key] = true;
      } else {
        delete next[key];
      }
      return next;
    });
  }

  function downloadProfile(profileName: string) {
    return requireAppliedOptions(() => downloadProfileNow(profileName));
  }

  function downloadProfileNow(profileName: string) {
    if (!profileName) {
      return Promise.resolve();
    }
    setProfileUpdating(profileName, true);
    return Promise.resolve()
      .then(() => updateProfileFromBackground(profileName, 'bypass_cache'))
      .then(({options: loadedOptions, results}) => {
        replaceOptions(loadedOptions);
        const error = updateProfileError(results, profileName);
        if (error) {
          throw error;
        }
        showAlert({type: 'success', i18n: 'options_profileDownloadSuccess'});
      })
      .catch((err: unknown) => {
        showAlert({
          type: 'error',
          message: profileDownloadErrorMessage(err)
        });
      })
      .finally(() => setProfileUpdating(profileName, false));
  }

  function requestNewProfile() {
    return requireAppliedOptions(() => {
      setModal({kind: 'newProfile'});
    });
  }

  function createProfile(profileSpec: NewProfileSpec) {
    if ('duplicateProfileName' in profileSpec) {
      updateOptionsDraft((nextOptions) => {
        const profile = duplicateProfileOption(nextOptions, profileSpec.duplicateProfileName, profileSpec.name);
        if (profile && profileSpec.color) {
          profile.color = profileSpec.color;
          updateProfileRevision(profile);
          setProfileOption(nextOptions, profileSpec.name, profile);
        }
      });
      setModal(null);
      navigate('profile', {
        name: profileSpec.name
      });
      return;
    }

    updateOptionsDraft((nextOptions) => {
      const profile = ProxyEngine.Profiles.create(profileSpec);
      if (profileSpec.color) {
        profile.color = profileSpec.color;
      }
      const choice = Math.floor(Math.random() * PROFILE_COLORS.length);
      if (profile.color == null) {
        profile.color = PROFILE_COLORS[choice];
      }
      updateProfileRevision(profile);
      setProfileOption(nextOptions, profileSpec.name, profile);
    });
    setModal(null);
    navigate('profile', {
      name: profileSpec.name
    });
  }

  function requestRenameProfile(profile: Profile | null | undefined, options?: {navigateAfterRename?: boolean}) {
    if (!profile) {
      return;
    }
    const fromName = profile.name;
    return requireAppliedOptions(() =>
      setModal({
        fromName,
        kind: 'renameProfile',
        navigateAfterRename: options?.navigateAfterRename
      })
    );
  }

  function renameProfile(fromName: string, toName: string, navigateAfterRename = true) {
    setModal(null);
    if (!fromName || !toName || fromName === toName) {
      return Promise.resolve();
    }
    const sourceOptions = options ? cloneOptions(options) : {};
    const identity = attachedIdentity(fromName);
    const targetIdentity = attachedIdentity(toName);
    const attachedName = identity.attachedName;
    const toAttachedName = targetIdentity.attachedName;
    const hadAttached = Boolean(attachedProfileOption(sourceOptions, identity));
    const targetAttachedExists = Boolean(attachedProfileOption(sourceOptions, targetIdentity));
    const originalDefaultProfileName = targetAttachedExists
      ? profileOption<NamedSwitchProfileModel>(sourceOptions, fromName, isSwitchProfile)?.defaultProfileName
      : undefined;
    const restoredDefaultProfileName = originalDefaultProfileName === attachedName ? toAttachedName : originalDefaultProfileName;

    return Promise.resolve()
      .then(() => renameProfileFromBackground(fromName, toName))
      .then((loadedOptions) => {
        if (!hadAttached) {
          return loadedOptions;
        }
        let chain = Promise.resolve(loadedOptions);
        if (targetAttachedExists) {
          chain = chain.then((currentOptions) => {
            const nextOptions = cloneOptions(currentOptions);
            const nextProfile = profileOption<SwitchProfileModel>(nextOptions, toName);
            if (nextProfile) {
              nextProfile.defaultProfileName = 'direct';
              updateProfileRevision(nextProfile);
            }
            deleteProfileOption(nextOptions, toAttachedName);
            const patch = optionsPatch(currentOptions, nextOptions);
            return isPatchEmpty(patch) ? currentOptions : patchOptions(patch);
          });
        }
        chain = chain.then(() => renameProfileFromBackground(attachedName, toAttachedName));
        if (restoredDefaultProfileName) {
          chain = chain.then((currentOptions) => {
            const nextOptions = cloneOptions(currentOptions);
            const nextProfile = profileOption<SwitchProfileModel>(nextOptions, toName);
            if (nextProfile) {
              nextProfile.defaultProfileName = restoredDefaultProfileName;
              updateProfileRevision(nextProfile);
            }
            const patch = optionsPatch(currentOptions, nextOptions);
            return isPatchEmpty(patch) ? currentOptions : patchOptions(patch);
          });
        }
        return chain;
      })
      .then((loadedOptions) => {
        replaceOptions(loadedOptions);
        if (navigateAfterRename || route.profileName === fromName) {
          navigate('profile', {
            name: toName
          });
        }
      })
      .catch((err: unknown) => {
        showAlert({
          type: 'error',
          message: errorMessage(err)
        });
      });
  }

  function requestDeleteProfile(profile: Profile | null | undefined) {
    if (!profile) {
      return;
    }
    const profileName = profile.name;
    return requireAppliedOptions((appliedOptions) => showDeleteProfile(appliedOptions, profileName));
  }

  function showDeleteProfile(sourceOptions: Options, profileName: string) {
    const profile = profileByName(sourceOptions, profileName);
    if (!profile) {
      showProfileNotFound(profileName);
      return;
    }
    const refs = referencedProfiles(profile.name, sourceOptions);
    if (refs.length > 0) {
      setModal({
        kind: 'cannotDeleteProfile',
        profile,
        refs
      });
      return;
    }
    setModal({
      kind: 'deleteProfile',
      profile
    });
  }

  function deleteProfile(profile: Profile | null | undefined) {
    if (!profile) {
      setModal(null);
      return;
    }
    const profileName = profile.name;
    updateOptionsDraft((nextOptions) => {
      deleteAttachedProfileOption(nextOptions, profileName);
      deleteProfileOption(nextOptions, profileName);
      deleteProfileScopeAssignments(nextOptions, profileName);
      if (nextOptions['-startupProfileName'] === profileName) {
        nextOptions['-startupProfileName'] = '';
      }
      const quickSwitch = nextOptions['-quickSwitchProfiles'];
      if (Array.isArray(quickSwitch)) {
        const index = quickSwitch.indexOf(profileName);
        if (index >= 0) {
          quickSwitch.splice(index, 1);
        }
      }
    });
    setModal(null);
    navigate('ui');
  }

  function exportRuleList(profileName: string) {
    if (!profileName) {
      return Promise.resolve();
    }
    return requireAppliedOptions((appliedOptions) => exportRuleListNow(appliedOptions, profileName));
  }

  function exportRuleListNow(sourceOptions: Options, profileName: string) {
    const profile = profileByName(sourceOptions, profileName);
    if (!isSwitchProfile(profile)) {
      showProfileNotFound(profileName);
      return;
    }
    const identity = attachedIdentity(profile.name);
    const attached = attachedProfileOption(sourceOptions, identity) || null;
    if (profile.defaultProfileName === identity.attachedName && !attached) {
      showProfileNotFound(identity.attachedName);
      return;
    }
    const attachedOptions = createAttachedOptions(profile, attached);
    const defaultProfileName = attachedOptions.defaultProfileName || 'direct';
    if (!profileByName(sourceOptions, defaultProfileName)) {
      showProfileNotFound(defaultProfileName);
      return;
    }
    const text = composeOmegaRuleList(profile.rules || [], defaultProfileName);
    const fileName = safeProfileFileName(profile.name);
    downloadBlob(new Blob([text], {type: 'text/plain;charset=utf-8'}), `OmegaRules_${fileName}.sorl`);
  }

  function exportScript(profileName: string) {
    if (!profileName) {
      return Promise.resolve();
    }
    return requireAppliedOptions((appliedOptions) => exportScriptNow(appliedOptions, profileName));
  }

  function exportScriptNow(sourceOptions: Options, profileName: string) {
    const profile = profileByName(sourceOptions, profileName);
    if (!profile) {
      showProfileNotFound(profileName);
      return;
    }
    if (isBuiltinProfile(profile)) {
      return;
    }
    const exported = createPacExport(sourceOptions, profileName);
    downloadBlob(exported.blob, exported.fileName);
    if (exported.missingProfile) {
      showProfileNotFound(exported.missingProfile);
    }
  }

  function requestPacProxyAuth(profile: NamedPacProfileModel | null | undefined) {
    if (!profile) {
      return;
    }
    const profileName = profile.name;
    setModal({
      auth: cloneAuth(profile.auth?.all),
      authKey: 'all',
      kind: 'proxyAuth',
      profileName
    });
  }

  function requestFixedProxyAuth(profile: NamedFixedProfileModel | null | undefined, scheme: FixedProfileScheme) {
    if (!profile) {
      return;
    }
    const authKey = FIXED_PROXY_AUTH_KEYS[scheme];
    const proxy = profile[authKey];
    if (!proxy?.scheme) {
      return;
    }
    const profileName = profile.name;
    setModal({
      auth: cloneAuth(profile.auth?.[authKey]),
      authKey,
      kind: 'proxyAuth',
      profileName
    });
  }

  function saveProxyAuth(auth: ProfileAuth, authModal: Extract<ModalState, {kind: 'proxyAuth'}>) {
    updateProfileAuth(authModal.profileName, authModal.authKey, auth);
    setModal(null);
  }

  function requestReplaceProfile(fromName: string, toName: string) {
    if (!fromName || !toName) {
      return;
    }
    return requireAppliedOptions(() =>
      setModal({
        fromName,
        kind: 'replaceProfile',
        toName
      })
    );
  }

  function replaceProfileRefs(fromName: string, toName: string) {
    setModal(null);
    return Promise.resolve()
      .then(() => replaceRefFromBackground(fromName, toName))
      .then((loadedOptions) => {
        replaceOptions(loadedOptions);
        showAlert({
          type: 'success',
          i18n: 'options_replaceProfileSuccess'
        });
      })
      .catch((err: unknown) => {
        showAlert({
          type: 'error',
          message: errorMessage(err)
        });
      });
  }

  function resetAllOptions() {
    setModal(null);
    return resetOptions()
      .then((loadedOptions) => {
        replaceOptions(loadedOptions);
        navigate('about');
        showAlert({
          type: 'success',
          i18n: 'options_resetSuccess'
        });
      })
      .catch((err: unknown) => {
        showAlert({
          type: 'error',
          message: errorMessage(err)
        });
      });
  }

  async function downloadLog() {
    const pageLog = window.localStorage.getItem('log') || '';
    const backgroundLog = await callBackground('getLog').catch(() => '');
    const content = [backgroundLog, pageLog].filter(Boolean).join('\n');
    const blob = new Blob([content], {
      type: 'text/plain;charset=utf-8'
    });
    downloadBlob(blob, `OmegaLog_${Date.now()}.txt`);
  }

  function closeWelcome(result: string, profileName: string) {
    setModal(null);
    if (result === 'show') {
      setPendingOptionsGuideProfileName(profileName);
      navigate('profile', {
        name: profileName
      });
    }
  }

  function skipGuide() {
    setGuide(null);
  }

  function nextGuide() {
    setGuide((current) => {
      if (!current) {
        return null;
      }
      if (current.stepIndex >= guideStepCount(current) - 1) {
        return null;
      }
      return {
        ...current,
        stepIndex: current.stepIndex + 1
      };
    });
  }

  function requestNavigate(name: string, params?: Record<string, string>) {
    return requireCleanSourceDraft(() => navigate(name, params));
  }

  function requestApplyOptions() {
    return requireCleanSourceDraft((sourceOptions) => {
      if (sourceOptions && sourceOptions !== options) {
        const patch = savedOptions ? optionsPatch(savedOptions, sourceOptions) : {};
        if (savedOptions && isPatchEmpty(patch)) {
          setSavedOptions(cloneOptions(sourceOptions));
          showAlert({type: 'success', i18n: 'options_saveSuccess'});
          return Promise.resolve(sourceOptions);
        }
        if (savedOptions) {
          setStatus('saving');
          return patchOptions(patch)
            .then((loadedOptions) => {
              replaceOptions(loadedOptions);
              setStatus('ready');
              showAlert({type: 'success', i18n: 'options_saveSuccess'});
              return loadedOptions;
            })
            .catch((err: unknown) => {
              setStatus('ready');
              showAlert({
                type: 'error',
                message: errorMessage(err)
              });
              throw err;
            });
        }
      }
      return applyOptions();
    });
  }

  function renderContent() {
    if (status === 'loading' || !options) {
      return (
        <div className="react-options">
          <div className="page-header">
            <h2>{message('options_loading', 'Loading...')}</h2>
          </div>
        </div>
      );
    }
    if (route.name === 'ui') {
      return (
        <div className="react-settings-host-ui">
          <UiSettings
            embedded
            options={options}
            profileScopeCapabilities={profileScopeCapabilities}
            proxyDnsCapabilities={proxyDnsCapabilities}
            onOpenShortcutConfig={openShortcutConfig}
            onOptionsChange={updateOptions}
          />
        </div>
      );
    }
    if (route.name === 'general') {
      return (
        <div className="react-settings-host-general">
          <GeneralSettings
            activeProfileName={activeProfileName}
            embedded
            options={options}
            onActiveProfileNameChange={setActiveProfileName}
            onOptionsChange={updateOptions}
          />
        </div>
      );
    }
    if (route.name === 'io') {
      return (
        <div className="react-settings-host-import-export">
          <ImportExport
            embedded
            options={options}
            optionsDirty={dirty || pendingSourceDraftDirty}
            onApplyOptions={applyOptions}
            onImportSuccess={() => showAlert({type: 'success', i18n: 'options_importSuccess'})}
            onOptionsChange={updateOptions}
            onOptionsReplace={replaceOptions}
          />
        </div>
      );
    }
    if (route.name === 'requestLens') {
      return (
        <div className="react-settings-host-request-lens">
          <RequestLens currentProfileName={activeProfileName} embedded options={options} onOptionsChange={updateOptions} />
        </div>
      );
    }
    if (route.name === 'proxyExceptions') {
      return <ProxyExceptionsPage options={options} onOptionsChange={updateOptions} />;
    }
    if (route.name === 'profileScope') {
      const visibleScopes = appliedVisibleProfileScopes;
      if (!visibleScopes.tab && !visibleScopes.group && !visibleScopes.container && !visibleScopes.site && !visibleScopes.window) {
        return (
          <div className="react-settings-host-profile-scope">
            <div className="page-header">
              <h2>{message('options_tab_profileScope', 'Profile Scope')}</h2>
            </div>
          </div>
        );
      }
      return (
        <div className="react-settings-host-profile-scope">
          <ProfileScopeSettingsPage
            appliedOptions={savedOptions}
            capabilities={profileScopeCapabilities}
            containers={profileScopeContainers}
            onOptionsChange={updateOptions}
            onRefreshContainers={loadProfileScopeContainerNames}
            options={options}
            visibleScopes={visibleScopes}
          />
        </div>
      );
    }
    if (route.name === 'profileGroups') {
      return (
        <div className="react-settings-host-profile-groups">
          <ProfileGroupsPage options={options} onOptionsChange={updateOptions} />
        </div>
      );
    }
    if (route.name === 'profile') {
      const profile = route.profileName ? profileByName(options, route.profileName) : null;
      if (!profile) {
        return (
          <div className="react-options">
            <div className="page-header">
              <h2>
                {message(
                  'options_profileNotFound',
                  `Profile ${route.profileName || ''} does not exist! The options may be corrupted.`,
                  route.profileName || ''
                )}
              </h2>
            </div>
          </div>
        );
      }
      const referenced = () => {
        if (typeof ProxyEngine === 'undefined' || !ProxyEngine?.Profiles?.referencedBySet) {
          return false;
        }
        return Object.keys(ProxyEngine.Profiles.referencedBySet(profile.name, options)).length > 0;
      };
      const content = (() => {
        if (isFixedProfile(profile)) {
          const supplementalLists = Boolean(options['-proxyExceptionsEnabled']) ? supplementalListsForOptions(options) : undefined;
          const profileGroup =
            profileGroupsEnabled(options) && profile.profileGroupEnabled === true && typeof profile.profileGroupId === 'string'
              ? profileGroupsForOptions(options).find((group) => group.id === profile.profileGroupId)
              : undefined;
          const inheritedSupplementalLists =
            supplementalLists?.filter((list) => profileGroup?.supplementalListIds?.includes(list.id)) || [];
          return (
            <FixedProfileContent
              inheritedSupplementalLists={inheritedSupplementalLists}
              profile={profile}
              proxyAuthCapabilities={proxyAuthCapabilities}
              showBypassListSections={options['-showBypassListSections'] === true}
              showHttpProxyOverrideRows={options['-showHttpProxyOverrideRows'] !== false}
              showSocks5LocalDnsOption={proxyDnsCapabilities.socks5 === true && options['-showSocks5LocalDnsOption'] === true}
              showWebSocketProxyOverrideRows={options['-showWebSocketProxyOverrideRows'] === true}
              supplementalLists={supplementalLists}
              supplementalListGroupName={profileGroup?.name}
              onBypassSectionsChange={(value) => updateFixedProfileBypassSections(profile.name, value)}
              onBypassListChange={(value) => updateFixedProfileBypassList(profile.name, value)}
              onEditProxyAuth={(scheme) => requestFixedProxyAuth(profile, scheme)}
              onProxyChange={(field, value, changeOptions) => updateFixedProfileProxy(profile.name, field, value, changeOptions)}
            />
          );
        }
        if (isPacProfile(profile)) {
          return (
            <PacProfile
              profile={profile}
              referenced={referenced()}
              onDownload={(profileName) => runUiAction(() => downloadProfile(profileName))}
              onEditProxyAuth={() => requestPacProxyAuth(profile)}
              onProfileChange={(field, value) => updatePacProfileField(profile.name, field, value)}
              updating={profileUpdating(updatingProfiles, profile.name)}
            />
          );
        }
        if (isRuleListProfile(profile)) {
          return (
            <RuleListProfile
              options={options}
              profile={profile}
              onDownload={(profileName) => runUiAction(() => downloadProfile(profileName))}
              onProfileChange={(field, value) => updateRuleListProfileField(profile.name, field, value)}
              updating={profileUpdating(updatingProfiles, profile.name)}
            />
          );
        }
        if (isVirtualProfile(profile)) {
          return (
            <VirtualProfile
              options={options}
              profile={profile}
              onReplaceProfile={(fromName, toName) => runUiAction(() => requestReplaceProfile(fromName, toName))}
              onTargetChange={(name) => updateVirtualProfileTarget(profile.name, name)}
            />
          );
        }
        if (isSwitchProfile(profile)) {
          const sourceEditor = pendingSourceEditor?.profileName === profile.name ? pendingSourceEditor : null;
          return (
            <SwitchProfilePreview
              onDownload={(profileName) => runUiAction(() => downloadProfile(profileName))}
              onOptionsReplaceDraft={(nextOptions) => setOptions(cloneOptions(nextOptions))}
              onSourceEditorStateChange={(state) =>
                setPendingSourceEditor(
                  state.editSource || state.source
                    ? {
                        editSource: state.editSource,
                        profileName: profile.name,
                        source: state.source || null
                      }
                    : null
                )
              }
              options={options}
              profile={profile}
              proxyFeatures={proxyFeatures}
              sourceEditor={sourceEditor}
              updatingProfiles={updatingProfiles}
              updateOptionsDraft={updateOptionsDraft}
              updateProfile={updateProfile}
              showConditionHelp={route.params?.help === 'condition'}
            />
          );
        }
        return <UnsupportedProfile profile={profile} />;
      })();
      const switchProfile = isSwitchProfile(profile) ? profile : null;
      return (
        <>
          <div className="react-profile-shell-host">
            <ProfileShell
              exportRuleListAvailable={!!switchProfile}
              profile={profile}
              profileColor={profile.color}
              profileGroups={profileGroupsForOptions(options)}
              profileGroupsEnabled={profileGroupsEnabled(options)}
              scriptable={!isBuiltinProfile(profile)}
              showProfileOptions={options['-showProfileOptions'] === true}
              onColorChange={(color) =>
                updateProfile(profile.name, (nextProfile) => {
                  nextProfile.color = color;
                })
              }
              onDelete={() => runUiAction(() => requestDeleteProfile(profile))}
              onExportRuleList={() => runUiAction(() => switchProfile && exportRuleList(switchProfile.name))}
              onExportScript={() => runUiAction(() => exportScript(profile.name))}
              onContextMenuHiddenChange={(hidden) =>
                updateProfile(profile.name, (nextProfile) => {
                  if (hidden) {
                    nextProfile.hiddenInContextMenu = true;
                  } else {
                    delete nextProfile.hiddenInContextMenu;
                  }
                })
              }
              onCreateProfileGroup={() =>
                setModal({
                  kind: 'createProfileGroupForProfile',
                  profileName: profile.name
                })
              }
              onOptionsSidebarHiddenChange={(hidden) =>
                updateProfile(profile.name, (nextProfile) => {
                  if (hidden) {
                    nextProfile.hiddenInOptions = true;
                  } else {
                    delete nextProfile.hiddenInOptions;
                  }
                })
              }
              onPopupHiddenChange={(hidden) =>
                updateProfile(profile.name, (nextProfile) => {
                  if (hidden) {
                    nextProfile.hiddenInPopup = true;
                  } else {
                    delete nextProfile.hiddenInPopup;
                  }
                })
              }
              onProfileGroupChange={(groupId) =>
                updateProfile(profile.name, (nextProfile) => {
                  nextProfile.profileGroupId = groupId || nextProfile.profileGroupId;
                })
              }
              onProfileGroupEnabledChange={(enabled) =>
                updateProfile(profile.name, (nextProfile) => {
                  nextProfile.profileGroupEnabled = enabled;
                })
              }
              onRename={() => runUiAction(() => requestRenameProfile(profile))}
            />
          </div>
          {content}
        </>
      );
    }
    return <About embedded onDownloadLog={() => runUiAction(downloadLog)} onResetOptions={() => setModal({kind: 'resetOptions'})} />;
  }

  return (
    <>
      <div className="container-fluid">
        <header className="col-lg-2 col-sm-3 side-nav">
          <OptionsShell
            appliedOptions={savedOptions}
            currentProfileName={route.profileName || ''}
            currentState={route.name}
            generalHref={routeHref('general')}
            proxyExceptionsHref={routeHref('proxyExceptions')}
            importExportHref={routeHref('io')}
            keepSettingsExpanded={options ? options['-keepSettingsExpanded'] !== false : undefined}
            onApply={requestApplyOptions}
            onDeleteProfile={(profile) => runUiAction(() => requestDeleteProfile(profile))}
            onDiscard={discardOptions}
            onExportPacProfile={(profile) => runUiAction(() => exportScript(profile.name))}
            onExportRuleListProfile={(profile) => runUiAction(() => isSwitchProfile(profile) && exportRuleList(profile.name))}
            onNavigate={(name, params) => runUiAction(() => requestNavigate(name, params))}
            onNewProfile={() => runUiAction(requestNewProfile)}
            onProfileColorChange={(profile, color) =>
              updateProfile(profile.name, (nextProfile) => {
                nextProfile.color = color;
              })
            }
            onRenameProfile={(profile) => runUiAction(() => requestRenameProfile(profile, {navigateAfterRename: false}))}
            options={options}
            optionsDirty={dirty || pendingSourceDraftDirty || status === 'saving'}
            profileActionMenuOptions={options?.['-profileActionMenuOptions'] || null}
            profileHref={(profile) => routeHref('profile', {name: profile.name})}
            profileGroupsHref={routeHref('profileGroups')}
            profileScopeHref={routeHref('profileScope')}
            requestLensHref={routeHref('requestLens')}
            showProfileGroups={showProfileGroups}
            showProxyExceptions={showProxyExceptions}
            showProfilesCollapseToggle={showProfilesCollapseToggle}
            showProfileScope={showProfileScope}
            showRequestLens={showRequestLens}
            uiHref={routeHref('ui')}
          />
        </header>
        <main className="col-lg-10 col-sm-9 col-lg-offset-2 col-sm-offset-3">{renderContent()}</main>
      </div>
      <OptionsAlert alert={alert} shown={alertShown} onClose={() => setAlertShown(false)} />
      {modal?.kind === 'applyOptions' && options && (
        <ModalFrame
          onDismiss={() => {
            setPendingApplyAction(null);
            setModal(null);
          }}
        >
          <ConfirmModal
            kind="apply"
            onClose={() => runUiAction(confirmApplyOptions)}
            onDismiss={() => {
              setPendingApplyAction(null);
              setModal(null);
            }}
            options={options}
          />
        </ModalFrame>
      )}
      {modal?.kind === 'sourceDraft' && options && (
        <ModalFrame
          onDismiss={() => {
            setPendingSourceDraftAction(null);
            setModal(null);
          }}
        >
          <ConfirmModal
            kind="sourceDraft"
            onClose={(value) => {
              if (value === 'discardSource') {
                void confirmSourceDraft('discardSource');
                return;
              }
              void confirmSourceDraft('applySource');
            }}
            onDismiss={() => {
              setPendingSourceDraftAction(null);
              setModal(null);
            }}
            options={options}
          />
        </ModalFrame>
      )}
      {modal?.kind === 'newProfile' && options && (
        <ModalFrame onDismiss={() => setModal(null)}>
          <NewProfileModal
            duplicatableProfiles={duplicatableProfilesFromOptions(options)}
            isProfileNameHidden={isProfileNameHidden}
            isProfileNameReserved={isProfileNameReserved}
            onClose={createProfile}
            onDismiss={() => setModal(null)}
            profileByName={(name) => profileByName(options, name)}
          />
        </ModalFrame>
      )}
      {modal?.kind === 'renameProfile' && options && (
        <ModalFrame onDismiss={() => setModal(null)}>
          <RenameProfileModal
            fromName={modal.fromName}
            isProfileNameHidden={isProfileNameHidden}
            isProfileNameReserved={isProfileNameReserved}
            onClose={(toName) => runUiAction(() => renameProfile(modal.fromName, toName, modal.navigateAfterRename))}
            onDismiss={() => setModal(null)}
            profileByName={(name) => profileByName(options, name)}
          />
        </ModalFrame>
      )}
      {modal?.kind === 'cannotDeleteProfile' && options && (
        <ModalFrame onDismiss={() => setModal(null)}>
          <ConfirmModal
            kind="cannotDeleteProfile"
            onDismiss={() => setModal(null)}
            options={options}
            profile={modal.profile}
            refs={modal.refs}
          />
        </ModalFrame>
      )}
      {modal?.kind === 'deleteProfile' && options && (
        <ModalFrame onDismiss={() => setModal(null)}>
          <ConfirmModal
            kind="deleteProfile"
            onClose={() => deleteProfile(modal.profile)}
            onDismiss={() => setModal(null)}
            options={options}
            profile={modal.profile}
          />
        </ModalFrame>
      )}
      {modal?.kind === 'createProfileGroupForProfile' && (
        <ProfileGroupModal
          action={message('dialog_create', 'Create')}
          groups={profileGroupsForOptions(options)}
          title={message('options_profileGroupCreateTitle', 'New Profile Group')}
          onCancel={() => setModal(null)}
          onSubmit={(groupDraft) => createProfileGroupForProfile(modal.profileName, groupDraft)}
        />
      )}
      {modal?.kind === 'resetOptions' && options && (
        <ModalFrame onDismiss={() => setModal(null)}>
          <ConfirmModal kind="reset" onClose={() => runUiAction(resetAllOptions)} onDismiss={() => setModal(null)} options={options} />
        </ModalFrame>
      )}
      {modal?.kind === 'proxyAuth' && (
        <ModalFrame onDismiss={() => setModal(null)}>
          <ProxyAuthModal auth={modal.auth} onClose={(auth) => saveProxyAuth(auth, modal)} onDismiss={() => setModal(null)} />
        </ModalFrame>
      )}
      {modal?.kind === 'replaceProfile' && options && (
        <ModalFrame onDismiss={() => setModal(null)}>
          <ConfirmModal
            fromName={modal.fromName}
            kind="replaceProfile"
            onClose={(value) =>
              runUiAction(() =>
                replaceProfileRefs(
                  typeof value === 'object' ? value.fromName : modal.fromName,
                  typeof value === 'object' ? value.toName : modal.toName
                )
              )
            }
            onDismiss={() => setModal(null)}
            options={options}
            toName={modal.toName}
          />
        </ModalFrame>
      )}
      {modal?.kind === 'welcome' && (
        <ModalFrame onDismiss={() => setModal(null)}>
          <WelcomeModal
            onClose={(result) => closeWelcome(result, modal.profileName)}
            onDismiss={() => setModal(null)}
            upgrade={modal.upgrade}
          />
        </ModalFrame>
      )}
      {optionsHandoffModal && (
        <ModalFrame onDismiss={cancelOptionsHandoffModal}>
          <OptionsHandoffModal
            busy={optionsHandoffModal.busy}
            error={optionsHandoffModal.error}
            onApply={() => completeOptionsHandoff('apply')}
            onDiscard={() => completeOptionsHandoff('discard')}
            onDismiss={cancelOptionsHandoffModal}
          />
        </ModalFrame>
      )}
      {optionsHandoffLock && (
        <ModalFrame onDismiss={() => undefined}>
          <OptionsHandoffLockedModal />
        </ModalFrame>
      )}
      {guide && <OptionsGuide guide={guide} onDone={skipGuide} onNext={nextGuide} onSkip={skipGuide} />}
    </>
  );
}

export function mountOptionsApp(element: Element) {
  const root = createRoot(element);
  root.render(<OptionsApp />);
  return {
    render() {
      root.render(<OptionsApp />);
    },
    unmount() {
      root.unmount();
    }
  };
}
