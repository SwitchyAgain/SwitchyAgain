import type {
  OptionsMap,
  PacRequest,
  Profile,
  ProfileMatchResult,
  ProxyServer,
  ReferenceSet,
  ReferenceSetOptions,
  SwitchRule
} from './types';
import type {AttachedCache as AttachedCacheType} from './utils';
import Conditions from './conditions';
import * as RuleList from './rule_list';
import * as Ast from './pac_ast';
import {AttachedCache, Revision} from './utils';

const hasProp = (obj: object, prop: PropertyKey): boolean => Object.prototype.hasOwnProperty.call(obj, prop);

type PacAstNode = Ast.Node;

type ProfileRecord = Profile & Record<string, unknown>;

type RuleListFormat = {
  detect?: (text: string) => boolean | undefined;
  directReferenceSet?: (profile: ProfileRecord) => ReferenceSet | undefined;
  parse: (text: string, matchProfileName: string, defaultProfileName: string, args?: unknown) => SwitchRule[];
  preprocess?: (text: string) => string;
};

const RuleListFormats = RuleList as Record<string, RuleListFormat>;

function effectiveBypassList(profile: ProfileRecord) {
  const bypassList = (profile.bypassList || []).slice();
  for (const section of profile.bypassSections || []) {
    if (section && section.enabled !== false) {
      bypassList.push(...(section.bypassList || []));
    }
  }
  return bypassList;
}

type ProfileCache = {
  analyzed?: unknown;
  compiled?: PacAstNode;
  directReferenceSet?: ReferenceSet;
};

function analyzedRules(cache: ProfileCache): SwitchRule[] {
  const rules = cache.analyzed;
  if (Array.isArray(rules)) {
    return rules as SwitchRule[];
  }
  return [];
}

function proxyProperty(profile: ProfileRecord, prop: string): ProxyServer | undefined {
  const value = profile[prop];
  return value != null && typeof value === 'object' ? (value as ProxyServer) : undefined;
}

type ProfileHandlerObject = {
  analyze?(this: ProfilesApiType, profile: ProfileRecord): unknown;
  compile?(this: ProfilesApiType, profile: ProfileRecord, cache: ProfileCache): PacAstNode;
  create?(this: ProfilesApiType, profile: ProfileRecord): unknown;
  directReferenceSet?(this: ProfilesApiType, profile: ProfileRecord): ReferenceSet;
  includable?: boolean | ((this: ProfilesApiType, profile: ProfileRecord) => boolean);
  inclusive?: boolean;
  match?(this: ProfilesApiType, profile: ProfileRecord, request: PacRequest, cache: ProfileCache): ProfileMatchResult;
  replaceRef?(this: ProfilesApiType, profile: ProfileRecord, fromName: string, toName: string): boolean;
  update?(this: ProfilesApiType, profile: ProfileRecord, data: string): boolean;
  updateContentTypeHints?(this: ProfilesApiType, profile: ProfileRecord): string[] | undefined;
  updateUrl?(this: ProfilesApiType, profile: ProfileRecord): string | undefined;
};

type ProfileHandler = string | ProfileHandlerObject;

type ProfileScheme = {
  prop: string;
  scheme: string;
};

type ProfilesApiType = {
  _handler(profileType: string | ProfileRecord): ProfileHandlerObject;
  _profileCache: AttachedCacheType;
  _profileTypes: Record<string, ProfileHandler>;
  allReferenceSet(profile: string | ProfileRecord, options: OptionsMap, opt_args?: ReferenceSetOptions): ReferenceSet;
  analyze(profile: ProfileRecord): ProfileCache;
  builtinProfiles: Record<string, ProfileRecord>;
  byKey(key: string | ProfileRecord, options?: OptionsMap): Profile | undefined;
  byName(profileName: string | ProfileRecord, options?: OptionsMap): Profile | undefined;
  compile(profile: ProfileRecord, opt_profileType?: string): PacAstNode;
  create(profile: string | ProfileRecord, opt_profileType?: string): Profile;
  directReferenceSet(profile: ProfileRecord): ReferenceSet;
  dropCache(profile: ProfileRecord): void;
  each(options: OptionsMap, callback: (key: string, profile: ProfileRecord) => unknown): unknown[];
  formatByType: Record<string, string>;
  isFileUrl(url?: string | null): boolean;
  isIncludable(profile: ProfileRecord): boolean;
  isInclusive(profile: ProfileRecord): boolean;
  match(profile: ProfileRecord, request: PacRequest, opt_profileType?: string): ProfileMatchResult;
  nameAsKey(profileName: string | ProfileRecord): string;
  pacProtocols: Record<string, string>;
  pacResult(proxy?: ProxyServer | null): string;
  parseHostPort(str: string, scheme: string): ProxyServer | undefined;
  profileNotFound(name: string | ProfileRecord, action?: unknown): Profile | null;
  profileResult(profileName: string | ProfileRecord): PacAstNode;
  referencedBySet(profile: string | ProfileRecord, options: OptionsMap, opt_args?: ReferenceSetOptions): ReferenceSet;
  replaceRef(profile: ProfileRecord, fromName: string, toName: string): boolean;
  ruleListFormats: string[];
  schemes: ProfileScheme[];
  tag(profile: ProfileRecord): unknown;
  update(profile: ProfileRecord, data: string): boolean;
  updateContentTypeHints(profile: ProfileRecord): string[] | undefined;
  updateRevision(profile: ProfileRecord, revision?: string): string;
  updateUrl(profile: ProfileRecord): string | undefined;
  validResultProfilesFor(profile: string | ProfileRecord, options: OptionsMap): Profile[];
};

const ProfilesApi: ProfilesApiType = {
  builtinProfiles: {
    '+direct': {
      name: 'direct',
      profileType: 'DirectProfile',
      color: '#aaaaaa',
      builtin: true
    },
    '+system': {
      name: 'system',
      profileType: 'SystemProfile',
      color: '#000000',
      builtin: true
    }
  },
  schemes: [
    {
      scheme: 'http',
      prop: 'proxyForHttp'
    },
    {
      scheme: 'https',
      prop: 'proxyForHttps'
    },
    {
      scheme: 'ws',
      prop: 'proxyForWs'
    },
    {
      scheme: 'wss',
      prop: 'proxyForWss'
    },
    {
      scheme: '',
      prop: 'fallbackProxy'
    }
  ],
  pacProtocols: {
    http: 'PROXY',
    https: 'HTTPS',
    socks4: 'SOCKS',
    socks5: 'SOCKS5',
    'socks5-local': 'SOCKS5'
  },
  formatByType: {
    SwitchyRuleListProfile: 'Switchy',
    AutoProxyRuleListProfile: 'AutoProxy'
  },
  ruleListFormats: ['Switchy', 'AutoProxy'],
  parseHostPort(str: string, scheme: string): ProxyServer | undefined {
    const sep = str.lastIndexOf(':');
    if (sep < 0) {
      return;
    }
    const port = parseInt(str.slice(sep + 1)) || 80;
    const host = str.slice(0, sep);
    if (!host) {
      return;
    }
    return {
      scheme: scheme,
      host: host,
      port: port
    };
  },
  pacResult(proxy?: ProxyServer | null): string {
    if (proxy) {
      if (proxy.scheme === 'direct') {
        return 'DIRECT';
      }
      if (proxy.scheme === 'socks5' || proxy.scheme === 'socks5-local') {
        return 'SOCKS5 ' + proxy.host + ':' + proxy.port + '; SOCKS ' + proxy.host + ':' + proxy.port;
      } else {
        return ProfilesApi.pacProtocols[proxy.scheme as string] + ' ' + proxy.host + ':' + proxy.port;
      }
    } else {
      return 'DIRECT';
    }
  },
  isFileUrl(url?: string | null): boolean {
    return !!((url != null ? url.slice(0, 5).toUpperCase() : void 0) === 'FILE:');
  },
  nameAsKey(profileName: string | Profile): string {
    if (typeof profileName !== 'string') {
      profileName = profileName.name as string;
    }
    return '+' + profileName;
  },
  byName(profileName: string | Profile, options?: OptionsMap): Profile | undefined {
    if (typeof profileName === 'string') {
      const key = ProfilesApi.nameAsKey(profileName);
      return (ProfilesApi.builtinProfiles[key] != null ? ProfilesApi.builtinProfiles[key] : options != null ? options[key] : void 0) as
        Profile | undefined;
    }
    return profileName;
  },
  byKey(key: string | Profile, options?: OptionsMap): Profile | undefined {
    if (typeof key === 'string') {
      return (ProfilesApi.builtinProfiles[key] != null ? ProfilesApi.builtinProfiles[key] : options != null ? options[key] : void 0) as
        Profile | undefined;
    }
    return key;
  },
  each(options: OptionsMap, callback: (key: string, profile: Profile) => unknown) {
    const charCodePlus = '+'.charCodeAt(0);
    for (const key in options) {
      const profile = options[key] as Profile;
      if (key.charCodeAt(0) === charCodePlus) {
        callback(key, profile);
      }
    }
    const results = [];
    for (const key in ProfilesApi.builtinProfiles) {
      const profile = ProfilesApi.builtinProfiles[key];
      if (key.charCodeAt(0) === charCodePlus) {
        results.push(callback(key, profile));
      } else {
        results.push(void 0);
      }
    }
    return results;
  },
  profileResult(profileName: string | Profile) {
    let key = ProfilesApi.nameAsKey(profileName);
    if (key === '+direct') {
      key = ProfilesApi.pacResult();
    }
    return Ast.str(key);
  },
  isIncludable(profile: Profile): boolean {
    let includable = ProfilesApi._handler(profile).includable;
    if (typeof includable === 'function') {
      includable = includable.call(ProfilesApi, profile);
    }
    return !!includable;
  },
  isInclusive(profile: Profile): boolean {
    return !!ProfilesApi._handler(profile).inclusive;
  },
  updateUrl(profile: Profile) {
    const handler = ProfilesApi._handler(profile);
    return handler.updateUrl != null ? handler.updateUrl.call(ProfilesApi, profile) : void 0;
  },
  updateContentTypeHints(profile: Profile) {
    const handler = ProfilesApi._handler(profile);
    return handler.updateContentTypeHints != null ? handler.updateContentTypeHints.call(ProfilesApi, profile) : void 0;
  },
  update(profile: Profile, data: string): boolean {
    const handler = ProfilesApi._handler(profile);
    return handler.update != null ? handler.update.call(ProfilesApi, profile, data) : false;
  },
  tag(profile: Profile) {
    return ProfilesApi._profileCache.tag(profile);
  },
  create(profile: string | Profile, opt_profileType?: string): Profile {
    if (typeof profile === 'string') {
      profile = {
        name: profile,
        profileType: opt_profileType
      };
    } else if (opt_profileType) {
      profile.profileType = opt_profileType;
    }
    const handler = ProfilesApi._handler(profile);
    if (!handler.create) {
      return profile;
    }
    handler.create.call(ProfilesApi, profile);
    return profile;
  },
  updateRevision(profile: Profile, revision?: string): string {
    if (revision == null) {
      revision = Revision.fromTime();
    }
    return (profile.revision = revision);
  },
  replaceRef(profile: Profile, fromName: string, toName: string): boolean {
    if (!ProfilesApi.isInclusive(profile)) {
      return false;
    }
    const handler = ProfilesApi._handler(profile);
    return handler.replaceRef != null ? handler.replaceRef.call(ProfilesApi, profile, fromName, toName) : false;
  },
  analyze(profile: Profile) {
    const cache = ProfilesApi._profileCache.get(profile, {}) as ProfileCache;
    if (!Object.prototype.hasOwnProperty.call(cache, 'analyzed')) {
      const handler = ProfilesApi._handler(profile);
      const result = handler.analyze != null ? handler.analyze.call(ProfilesApi, profile) : void 0;
      cache.analyzed = result;
    }
    return cache;
  },
  dropCache(profile) {
    return ProfilesApi._profileCache.drop(profile);
  },
  directReferenceSet(profile: Profile): ReferenceSet {
    if (!ProfilesApi.isInclusive(profile)) {
      return {};
    }
    const cache = ProfilesApi._profileCache.get(profile, {}) as ProfileCache;
    if (cache.directReferenceSet) {
      return cache.directReferenceSet;
    }
    const handler = ProfilesApi._handler(profile);
    return (cache.directReferenceSet = handler.directReferenceSet != null ? handler.directReferenceSet.call(ProfilesApi, profile) : {});
  },
  profileNotFound(name, action) {
    if (action == null) {
      const profileName = typeof name === 'string' ? name : name.name || 'unknown';
      throw new Error(`Profile ${profileName} does not exist!`);
    }
    if (typeof action === 'function') {
      action = (action as (profileName: string | ProfileRecord) => unknown)(name);
    }
    if (action != null && typeof action === 'object' && 'profileType' in action && typeof action.profileType === 'string') {
      return action as Profile;
    }
    switch (action) {
      case 'ignore':
        return null;
      case 'dumb':
        return ProfilesApi.create({
          name: name as string,
          profileType: 'VirtualProfile',
          defaultProfileName: 'direct'
        });
    }
    throw action;
  },
  allReferenceSet(profile: string | Profile, options: OptionsMap, opt_args?: ReferenceSetOptions): ReferenceSet {
    const o_profile = profile;
    if (opt_args == null) {
      opt_args = {};
    }
    let resolvedProfile = ProfilesApi.byName(profile, options);
    if (resolvedProfile == null) {
      resolvedProfile = ProfilesApi.profileNotFound(o_profile, opt_args.profileNotFound) || undefined;
    }
    const has_out = opt_args.out != null;
    const result = opt_args.out != null ? opt_args.out : (opt_args.out = {});
    if (resolvedProfile) {
      const resolvedName = resolvedProfile.name;
      if (!resolvedName) {
        return result;
      }
      result[ProfilesApi.nameAsKey(resolvedName)] = resolvedName;
      const ref2 = ProfilesApi.directReferenceSet(resolvedProfile);
      for (const key in ref2) {
        const name = ref2[key];
        if (typeof name === 'string') {
          ProfilesApi.allReferenceSet(name, options, opt_args);
        }
      }
    }
    if (!has_out) {
      delete opt_args.out;
    }
    return result;
  },
  referencedBySet(profile: string | Profile, options: OptionsMap, opt_args?: ReferenceSetOptions): ReferenceSet {
    const profileKey = ProfilesApi.nameAsKey(profile);
    if (opt_args == null) {
      opt_args = {};
    }
    const has_out = opt_args.out != null;
    const result = opt_args.out != null ? opt_args.out : (opt_args.out = {});
    ProfilesApi.each(options, (key, prof) => {
      if (ProfilesApi.directReferenceSet(prof)[profileKey]) {
        if (typeof prof.name === 'string') {
          result[key] = prof.name;
        }
        return ProfilesApi.referencedBySet(prof, options, opt_args);
      }
    });
    if (!has_out) {
      delete opt_args.out;
    }
    return result;
  },
  validResultProfilesFor(profile: string | Profile, options: OptionsMap): Profile[] {
    const resolvedProfile = ProfilesApi.byName(profile, options);
    if (!resolvedProfile) {
      return [];
    }
    profile = resolvedProfile;
    if (!ProfilesApi.isInclusive(profile)) {
      return [];
    }
    const profileKey = ProfilesApi.nameAsKey(profile);
    const ref = ProfilesApi.referencedBySet(profile, options);
    ref[profileKey] = profileKey;
    const result: Profile[] = [];
    ProfilesApi.each(options, (key, prof) => {
      if (!ref[key] && ProfilesApi.isIncludable(prof)) {
        return result.push(prof);
      }
    });
    return result;
  },
  match(profile: Profile, request: PacRequest, opt_profileType?: string): ProfileMatchResult {
    if (opt_profileType == null) {
      opt_profileType = profile.profileType || '';
    }
    const cache = ProfilesApi.analyze(profile);
    const handler = ProfilesApi._handler(opt_profileType);
    return handler.match != null ? handler.match.call(ProfilesApi, profile, request, cache) : void 0;
  },
  compile(profile: Profile, opt_profileType?: string) {
    if (opt_profileType == null) {
      opt_profileType = profile.profileType || '';
    }
    const cache = ProfilesApi.analyze(profile);
    if (cache.compiled) {
      return cache.compiled;
    }
    const handler = ProfilesApi._handler(opt_profileType);
    if (handler.compile == null) {
      throw new Error('Profile type ' + opt_profileType + ' cannot be compiled.');
    }
    return (cache.compiled = handler.compile.call(ProfilesApi, profile, cache));
  },
  _profileCache: new AttachedCache((profile) => {
    return profile.revision;
  }),
  _handler(profileType) {
    const profileTypeName = typeof profileType === 'string' ? profileType : profileType.profileType || '';
    let handler: ProfileHandler = profileTypeName;
    while (typeof handler === 'string') {
      handler = ProfilesApi._profileTypes[handler];
    }
    if (handler == null) {
      throw new Error('Unknown profile type: ' + profileTypeName);
    }
    return handler;
  },
  _profileTypes: {
    SystemProfile: {
      compile(profile) {
        throw new Error('SystemProfile cannot be used in PAC scripts');
      }
    },
    DirectProfile: {
      includable: true,
      compile(profile) {
        return Ast.str(this.pacResult());
      }
    },
    FixedProfile: {
      includable: true,
      create(profile) {
        return profile.bypassList != null
          ? profile.bypassList
          : (profile.bypassList = [
              {
                conditionType: 'BypassCondition',
                pattern: '127.0.0.1'
              },
              {
                conditionType: 'BypassCondition',
                pattern: '[::1]'
              },
              {
                conditionType: 'BypassCondition',
                pattern: 'localhost'
              }
            ]);
      },
      match(profile, request): ProfileMatchResult {
        const bypassList = effectiveBypassList(profile);
        if (bypassList.length) {
          for (const cond of bypassList) {
            if (Conditions.match(cond, request)) {
              return [
                this.pacResult(),
                cond,
                {
                  scheme: 'direct'
                },
                void 0
              ];
            }
          }
        }
        for (const s of this.schemes) {
          const proxy = proxyProperty(profile, s.prop);
          if (s.scheme === request.scheme && proxy) {
            const authMap = profile.auth;
            const auth =
              proxy?.scheme === 'direct'
                ? void 0
                : authMap != null && authMap[s.prop] != null
                  ? authMap[s.prop]
                  : authMap != null
                    ? authMap['all']
                    : void 0;
            return [this.pacResult(proxy), s.scheme, proxy, auth];
          }
        }
        const authMap = profile.auth;
        const auth =
          profile.fallbackProxy?.scheme === 'direct'
            ? void 0
            : authMap != null && authMap.fallbackProxy != null
              ? authMap.fallbackProxy
              : authMap != null
                ? authMap['all']
                : void 0;
        return [this.pacResult(profile.fallbackProxy), '', profile.fallbackProxy, auth];
      },
      compile(profile) {
        const hasProtocolProxy = this.schemes.some((scheme) => !!scheme.scheme && !!proxyProperty(profile, scheme.prop));
        const bypassList = effectiveBypassList(profile);
        if ((!bypassList.length || !profile.fallbackProxy) && !hasProtocolProxy) {
          return Ast.str(this.pacResult(profile.fallbackProxy));
        }
        const body = [Ast.directive('use strict')];
        if (bypassList.length) {
          let conditions = null;
          for (const cond of bypassList) {
            const condition = Conditions.compile(cond);
            if (condition == null) {
              continue;
            }
            if (conditions != null) {
              conditions = Ast.binary(conditions, '||', condition);
            } else {
              conditions = condition;
            }
          }
          if (conditions != null) {
            body.push(Ast.ifStmt(conditions, Ast.returnStmt(Ast.str(this.pacResult()))));
          }
        }
        if (!hasProtocolProxy) {
          body.push(Ast.returnStmt(Ast.str(this.pacResult(profile.fallbackProxy))));
        } else {
          body.push(
            Ast.switchStmt(
              Ast.symbol('scheme'),
              (() => {
                const results = [];
                for (const s of this.schemes) {
                  const proxy = proxyProperty(profile, s.prop);
                  if (!(!s.scheme || proxy)) {
                    continue;
                  }
                  const ret = [Ast.returnStmt(Ast.str(this.pacResult(proxy)))];
                  if (s.scheme) {
                    results.push(Ast.caseStmt(Ast.str(s.scheme), ret));
                  } else {
                    results.push(Ast.defaultStmt(ret));
                  }
                }
                return results;
              })()
            )
          );
        }
        return Ast.fn(['url', 'host', 'port', 'scheme'], body);
      }
    },
    PacProfile: {
      includable(profile) {
        return !this.isFileUrl(profile.pacUrl);
      },
      create(profile) {
        return profile.pacScript != null
          ? profile.pacScript
          : (profile.pacScript = 'function FindProxyForURL(url, host) {\n  return "DIRECT";\n}');
      },
      compile(profile) {
        return Ast.call(
          Ast.dot(
            Ast.fn(
              [],
              [Ast.rawStatement(';\n' + profile.pacScript + '\n\n/* End of PAC */;'), Ast.returnStmt(Ast.symbol('FindProxyForURL'))]
            ),
            'call'
          ),
          [Ast.thisNode()]
        );
      },
      updateUrl(profile) {
        if (this.isFileUrl(profile.pacUrl)) {
          return void 0;
        } else {
          return profile.pacUrl;
        }
      },
      updateContentTypeHints() {
        return ['!text/html', '!application/xhtml+xml', 'application/x-ns-proxy-autoconfig', 'application/x-javascript-config'];
      },
      update(profile, data) {
        if (profile.pacScript === data) {
          return false;
        }
        profile.pacScript = data;
        return true;
      }
    },
    AutoDetectProfile: 'PacProfile',
    SwitchProfile: {
      includable: true,
      inclusive: true,
      create(profile) {
        if (profile.defaultProfileName == null) {
          profile.defaultProfileName = 'direct';
        }
        return profile.rules != null ? profile.rules : (profile.rules = []);
      },
      directReferenceSet(profile) {
        const refs: ReferenceSet = {};
        const defaultProfileName = profile.defaultProfileName || 'direct';
        refs[ProfilesApi.nameAsKey(defaultProfileName)] = defaultProfileName;
        for (const rule of profile.rules || []) {
          if (typeof rule.profileName === 'string') {
            refs[ProfilesApi.nameAsKey(rule.profileName)] = rule.profileName;
          }
        }
        return refs;
      },
      analyze(profile): SwitchRule[] {
        return profile.rules || [];
      },
      replaceRef(profile, fromName, toName) {
        let changed = false;
        if (profile.defaultProfileName === fromName) {
          profile.defaultProfileName = toName;
          changed = true;
        }
        for (const rule of profile.rules || []) {
          if (rule.profileName === fromName) {
            rule.profileName = toName;
            changed = true;
          }
        }
        return changed;
      },
      match(profile, request, cache) {
        for (const rule of analyzedRules(cache)) {
          if (Conditions.match(rule.condition, request)) {
            return rule;
          }
        }
        return [ProfilesApi.nameAsKey(profile.defaultProfileName || 'direct'), null];
      },
      compile(profile, cache) {
        const rules = analyzedRules(cache);
        if (rules.length === 0) {
          return this.profileResult(profile.defaultProfileName || 'direct');
        }
        const body = [Ast.directive('use strict')];
        for (const rule of rules) {
          const condition = Conditions.compile(rule.condition);
          if (condition == null || typeof rule.profileName !== 'string') {
            continue;
          }
          body.push(Ast.ifStmt(condition, Ast.returnStmt(this.profileResult(rule.profileName))));
        }
        body.push(Ast.returnStmt(this.profileResult(profile.defaultProfileName || 'direct')));
        return Ast.fn(['url', 'host', 'port', 'scheme'], body);
      }
    },
    VirtualProfile: 'SwitchProfile',
    RuleListProfile: {
      includable: true,
      inclusive: true,
      create(profile) {
        if (profile.profileType == null) {
          profile.profileType = 'RuleListProfile';
        }
        if (profile.format == null) {
          profile.format =
            ProfilesApi.formatByType[profile.profileType] != null ? ProfilesApi.formatByType[profile.profileType] : 'Switchy';
        }
        if (profile.defaultProfileName == null) {
          profile.defaultProfileName = 'direct';
        }
        if (profile.matchProfileName == null) {
          profile.matchProfileName = 'direct';
        }
        return profile.ruleList != null ? profile.ruleList : (profile.ruleList = '');
      },
      directReferenceSet(profile) {
        let refs;
        if (profile.ruleList != null) {
          const formatHandler = RuleListFormats[profile.format || ''];
          refs =
            formatHandler != null && typeof formatHandler.directReferenceSet === 'function'
              ? formatHandler.directReferenceSet(profile)
              : void 0;
          if (refs) {
            return refs;
          }
        }
        refs = {} as ReferenceSet;
        for (const name of [profile.matchProfileName, profile.defaultProfileName]) {
          if (typeof name === 'string') {
            refs[ProfilesApi.nameAsKey(name)] = name;
          }
        }
        return refs;
      },
      replaceRef(profile, fromName, toName) {
        let changed = false;
        if (profile.defaultProfileName === fromName) {
          profile.defaultProfileName = toName;
          changed = true;
        }
        if (profile.matchProfileName === fromName) {
          profile.matchProfileName = toName;
          changed = true;
        }
        return changed;
      },
      analyze(profile) {
        const format = profile.format != null ? profile.format : ProfilesApi.formatByType[profile.profileType || ''];
        const formatHandler = RuleListFormats[format];
        if (!formatHandler) {
          throw new Error('Unsupported rule list format ' + format + '!');
        }
        let ruleList = (profile.ruleList != null ? profile.ruleList.trim() : void 0) || '';
        if (formatHandler.preprocess != null) {
          ruleList = formatHandler.preprocess(ruleList);
        }
        return formatHandler.parse(ruleList, profile.matchProfileName || 'direct', profile.defaultProfileName || 'direct');
      },
      match(profile, request) {
        return ProfilesApi.match(profile, request, 'SwitchProfile');
      },
      compile(profile) {
        return ProfilesApi.compile(profile, 'SwitchProfile');
      },
      updateUrl(profile) {
        return profile.sourceUrl;
      },
      updateContentTypeHints() {
        return ['!text/html', '!application/xhtml+xml', 'text/plain', '*'];
      },
      update(profile, data) {
        data = data.trim();
        const original = profile.format != null ? profile.format : ProfilesApi.formatByType[profile.profileType || ''];
        profile.profileType = 'RuleListProfile';
        let format: string | null | undefined = original;
        let formatHandler = RuleListFormats[format];
        if (formatHandler != null && (typeof formatHandler.detect === 'function' ? formatHandler.detect(data) : void 0) === false) {
          format = null;
        }
        for (const formatName in RuleListFormats) {
          if (!hasProp(RuleListFormats, formatName)) continue;
          const candidate = RuleListFormats[formatName];
          if (!candidate) continue;
          const result = typeof candidate.detect === 'function' ? candidate.detect(data) : void 0;
          if (result === true || (result !== false && format == null)) {
            profile.format = format = formatName;
          }
        }
        if (format == null) {
          format = original;
        }
        formatHandler = RuleListFormats[format];
        if (formatHandler != null && formatHandler.preprocess != null) {
          data = formatHandler.preprocess(data);
        }
        if (profile.ruleList === data) {
          return false;
        }
        profile.ruleList = data;
        return true;
      }
    },
    SwitchyRuleListProfile: 'RuleListProfile',
    AutoProxyRuleListProfile: 'RuleListProfile'
  }
};

export default ProfilesApi;
