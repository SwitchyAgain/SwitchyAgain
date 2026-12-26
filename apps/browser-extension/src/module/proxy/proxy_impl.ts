import ExtensionRuntime from '@switchyagain/extension-runtime';
import ProxyAuth from './proxy_auth';
import {profileWithProxyExceptions} from '../proxy_exceptions';
import type {
  ExternalProxyDetails,
  ProxyChangeDetails,
  ProxyChangeWatcher,
  ProxyAuthCapabilities,
  ProxyDnsCapabilities,
  ProxyLog,
  ProxyProfile
} from './proxy_types';

const ProxyEngine = ExtensionRuntime.ProxyEngine;

type PacAstNode = {
  print_to_string(): string;
};

const Profiles = ProxyEngine.Profiles as {
  allReferenceSet(profile: ProxyProfile, options: unknown, args: {profileNotFound: (name: string) => ProxyProfile}): Record<string, string>;
  byName(name: string, options: unknown): ProxyProfile | undefined;
  create(profile: ProxyProfile): ProxyProfile;
};

const PacGenerator = ProxyEngine.PacGenerator;

class ProxyImpl {
  features: string[];
  log: ProxyLog;
  proxyAuthCapabilities: ProxyAuthCapabilities;
  proxyDnsCapabilities: ProxyDnsCapabilities;
  private _proxyAuth?: InstanceType<typeof ProxyAuth>;

  constructor(log: ProxyLog) {
    this.features = [];
    this.proxyAuthCapabilities = {
      http: true,
      https: true,
      socks4: false,
      socks5: false
    };
    this.proxyDnsCapabilities = {
      socks5: false
    };
    this.log = log;
  }

  static isSupported() {
    return false;
  }

  applyProfile(_profile: ProxyProfile, _meta?: ProxyProfile, _options?: unknown): Promise<unknown> {
    return Promise.reject(new Error('Proxy configuration is not supported by this implementation.'));
  }

  watchProxyChange(_callback: ProxyChangeWatcher): void | null {
    return null;
  }

  parseExternalProfile(_details: ExternalProxyDetails | ProxyProfile | ProxyChangeDetails, _options?: unknown): unknown {
    return null;
  }

  private _profileNotFound(name: string) {
    this.log.error(`Profile ${name} not found! Things may go very, very wrong.`);
    return Profiles.create({
      name,
      profileType: 'VirtualProfile',
      defaultProfileName: 'direct'
    });
  }

  setProxyAuth(profile: ProxyProfile, options: unknown, extraProfileNames: string[] = []) {
    return Promise.resolve().then(() => {
      if (this._proxyAuth == null) {
        this._proxyAuth = new ProxyAuth(this.log);
      }
      this._proxyAuth.listen();
      const referencedProfiles: ProxyProfile[] = [];
      const addReferencedProfiles = (rootProfile?: ProxyProfile) => {
        if (!rootProfile) {
          return;
        }
        const refSet = Profiles.allReferenceSet(rootProfile, options, {
          profileNotFound: this._profileNotFound.bind(this)
        });
        for (const key of Object.keys(refSet)) {
          const name = refSet[key];
          const referencedProfile = Profiles.byName(name, options);
          if (referencedProfile && referencedProfiles.indexOf(referencedProfile) < 0) {
            referencedProfiles.push(referencedProfile);
          }
        }
      };
      addReferencedProfiles(profile);
      for (const profileName of extraProfileNames) {
        addReferencedProfiles(Profiles.byName(profileName, options));
      }
      return this._proxyAuth.setProxies(referencedProfiles);
    });
  }

  getProfilePacScript(profile: ProxyProfile, meta: ProxyProfile = profile, options: unknown) {
    let ast = PacGenerator.script(options, profile, {
      profileNotFound: this._profileNotFound.bind(this)
    }) as PacAstNode;
    ast = PacGenerator.compress(ast) as PacAstNode;
    const script = PacGenerator.ascii(ast.print_to_string());
    let profileName = PacGenerator.ascii(JSON.stringify(meta.name));
    profileName = profileName.replace(/\*/g, '\\u002a');
    profileName = profileName.replace(/\\/g, '\\u002f');
    const prefix = `/*OmegaProfile*${profileName}*${meta.revision}*/`;
    return prefix + script;
  }

  withProxyExceptions(profile: ProxyProfile, options?: unknown) {
    return profileWithProxyExceptions(profile, options);
  }
}

export default ProxyImpl;
