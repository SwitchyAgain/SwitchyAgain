type ActionIcon = Record<string | number, ImageData>;

type TabAction = {
  badge?: TabBadge | null;
  icon?: ActionIcon;
  shortTitle?: string;
  title: string;
};

type TabBadge = {
  color: string;
  text: string;
  textColor?: string;
};

type TabChangeInfo = {
  status?: string;
  url?: string;
};

export function tabUrl(tab?: Pick<ChromeTab, 'pendingUrl' | 'url'> | null) {
  return tab?.pendingUrl || tab?.url;
}

class ChromeTabs {
  actionForUrl: (tab: ChromeTab, url: string) => Promise<TabAction | null | undefined>;
  private _badgeTab: Record<number, boolean> | null;
  private _badgeTextColorTab: Record<number, boolean> | null;
  private _defaultAction: TabAction | null;
  private _dirtyTabs: Record<number, number>;

  constructor(actionForUrl: (tab: ChromeTab, url: string) => Promise<TabAction | null | undefined>) {
    this.actionForUrl = actionForUrl;
    this._dirtyTabs = {};
    this._defaultAction = null;
    this._badgeTab = null;
    this._badgeTextColorTab = null;
  }

  ignoreError = () => {
    chrome.runtime.lastError;
  };

  watch() {
    chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => this.handleTabUpdate(tabId, changeInfo, tab));
    chrome.tabs.onActivated.addListener((info: {tabId: number}) => {
      chrome.tabs.get(info.tabId, (tab: ChromeTab) => {
        if (chrome.runtime.lastError) {
          return;
        }
        if (tab.id != null && Object.prototype.hasOwnProperty.call(this._dirtyTabs, info.tabId)) {
          this.handleTabUpdate(tab.id, {}, tab);
        }
      });
    });
  }

  resetAll(action: TabAction) {
    this._defaultAction = action;
    chrome.tabs.query({}, (tabs: ChromeTab[]) => {
      this.clearTabBadges(this.activeTabIds(tabs));
      this._dirtyTabs = {};
      tabs.forEach((tab) => {
        if (tab.id == null) {
          return;
        }
        this._dirtyTabs[tab.id] = tab.id;
        if (tab.active) {
          this.handleTabUpdate(tab.id, {}, tab);
        }
      });
    });
    if (chrome.action.setPopup != null) {
      chrome.action.setTitle(
        {
          title: action.title
        },
        this.ignoreError
      );
    } else {
      chrome.action.setTitle(
        {
          title: action.shortTitle
        },
        this.ignoreError
      );
    }
    return this.setIcon(action.icon);
  }

  onUpdated(_tabId: number | undefined, changeInfo: TabChangeInfo, tab: ChromeTab) {
    if (tab.id != null && Object.prototype.hasOwnProperty.call(this._dirtyTabs, tab.id)) {
      delete this._dirtyTabs[tab.id];
    } else if (changeInfo.url == null && changeInfo.status != null && changeInfo.status !== 'loading') {
      return;
    }
    return this.processTab(tab);
  }

  private handleTabUpdate(tabId: number | undefined, changeInfo: TabChangeInfo, tab: ChromeTab): void {
    Promise.resolve(this.onUpdated(tabId, changeInfo, tab)).catch((error: unknown) => {
      console.error('Failed to update tab action.', error);
    });
  }

  processTab(tab: ChromeTab) {
    const url = tabUrl(tab);
    if (url == null || url.indexOf('chrome') === 0) {
      if (this._defaultAction) {
        this.updateTabBadge(tab, this._defaultAction.badge);
        chrome.action.setTitle(
          {
            title: this._defaultAction.title,
            tabId: tab.id
          },
          this.ignoreError
        );
        this.clearIcon(tab.id);
      }
      return;
    }
    return this.actionForUrl(tab, url).then((action) => {
      if (!action) {
        this.updateTabBadge(tab, this._defaultAction?.badge);
        this.clearIcon(tab.id);
        return;
      }
      this.updateTabBadge(tab, action.badge);
      this.setIcon(action.icon, tab.id);
      if (chrome.action.setPopup != null) {
        return chrome.action.setTitle(
          {
            title: action.title,
            tabId: tab.id
          },
          this.ignoreError
        );
      }
      return chrome.action.setTitle(
        {
          title: action.shortTitle,
          tabId: tab.id
        },
        this.ignoreError
      );
    });
  }

  setTabBadge(tab: ChromeTab, badge: TabBadge) {
    if (tab.id == null) {
      return;
    }
    if (this._badgeTab == null) {
      this._badgeTab = {};
    }
    this._badgeTab[tab.id] = true;
    const api = chrome.action;
    if (typeof api.setBadgeText === 'function') {
      api.setBadgeText(
        {
          text: badge.text,
          tabId: tab.id
        },
        this.ignoreError
      );
    }
    const apiForColor = chrome.action;
    if (typeof apiForColor.setBadgeBackgroundColor === 'function') {
      apiForColor.setBadgeBackgroundColor(
        {
          color: badge.color,
          tabId: tab.id
        },
        this.ignoreError
      );
    }
    this.setTabBadgeTextColor(tab.id, badge.textColor);
  }

  updateTabBadge(tab: ChromeTab, badge?: TabBadge | null) {
    if (tab.id == null || badge === undefined) {
      return;
    }
    if (badge) {
      return this.setTabBadge(tab, badge);
    }
    if (this._badgeTab) {
      delete this._badgeTab[tab.id];
    }
    this.setTabBadgeTextColor(tab.id);
    const api = chrome.action;
    if (typeof api.setBadgeText === 'function') {
      return api.setBadgeText(
        {
          text: '',
          tabId: tab.id
        },
        this.ignoreError
      );
    }
  }

  private activeTabIds(tabs: ChromeTab[]) {
    return new Set(tabs.filter((tab) => tab.active && tab.id != null).map((tab) => tab.id as number));
  }

  clearTabBadges(preservedTabIds: Set<number> = new Set()) {
    const api = chrome.action;
    if (this._badgeTab) {
      const preservedBadges: Record<number, boolean> = {};
      for (const id of Object.keys(this._badgeTab)) {
        if (preservedTabIds.has(Number(id))) {
          preservedBadges[Number(id)] = true;
          continue;
        }
        if (typeof api.setBadgeText === 'function') {
          api.setBadgeText(
            {
              text: '',
              tabId: Number(id)
            },
            this.ignoreError
          );
        }
      }
      this._badgeTab = Object.keys(preservedBadges).length > 0 ? preservedBadges : null;
    }
    if (this._badgeTextColorTab) {
      const preservedTextColors: Record<number, boolean> = {};
      for (const id of Object.keys(this._badgeTextColorTab)) {
        if (preservedTabIds.has(Number(id))) {
          preservedTextColors[Number(id)] = true;
          continue;
        }
        this.setBadgeTextColor({color: null, tabId: Number(id)});
      }
      this._badgeTextColorTab = Object.keys(preservedTextColors).length > 0 ? preservedTextColors : null;
    }
  }

  refreshAll(badge?: TabBadge | null) {
    if (!this._defaultAction) {
      return;
    }
    this._defaultAction = {...this._defaultAction, badge};
    chrome.tabs.query({}, (tabs: ChromeTab[]) => {
      this.clearTabBadges(this.activeTabIds(tabs));
      this._dirtyTabs = {};
      tabs.forEach((tab) => {
        if (tab.id == null) {
          return;
        }
        this._dirtyTabs[tab.id] = tab.id;
        if (tab.active) {
          this.handleTabUpdate(tab.id, {}, tab);
        }
      });
    });
  }

  setTabBadgeTextColor(tabId: number, color?: string) {
    const hasCustomColor = this._badgeTextColorTab?.[tabId] === true;
    if (!color && !hasCustomColor) {
      return;
    }
    if (color) {
      if (!this._badgeTextColorTab) {
        this._badgeTextColorTab = {};
      }
      this._badgeTextColorTab[tabId] = true;
    } else if (this._badgeTextColorTab) {
      delete this._badgeTextColorTab[tabId];
    }
    this.setBadgeTextColor({color: color || null, tabId});
  }

  setBadgeTextColor(details: Record<string, unknown>) {
    const api = chrome.action;
    if (typeof api.setBadgeTextColor !== 'function') {
      return;
    }
    try {
      Promise.resolve(api.setBadgeTextColor(details)).catch(() => undefined);
    } catch (_error) {}
  }

  setIcon(icon?: ActionIcon, tabId?: number) {
    if (icon == null) {
      return;
    }
    const params =
      tabId != null
        ? {
            imageData: icon,
            tabId
          }
        : {
            imageData: icon
          };
    return this._chromeSetIcon(params);
  }

  private _chromeSetIcon(params: {imageData: ActionIcon; tabId?: number}) {
    try {
      const api = chrome.action;
      if (typeof api.setIcon === 'function') {
        return api.setIcon(params, this.ignoreError);
      }
    } catch (error) {
      params.imageData = {
        19: params.imageData[19],
        38: params.imageData[38]
      };
      const api = chrome.action;
      if (typeof api.setIcon === 'function') {
        return api.setIcon(params, this.ignoreError);
      }
    }
  }

  clearIcon(tabId?: number) {
    if (this._defaultAction?.icon == null) {
      return;
    }
    return this._chromeSetIcon({
      imageData: this._defaultAction.icon,
      tabId
    });
  }
}

export default ChromeTabs;
