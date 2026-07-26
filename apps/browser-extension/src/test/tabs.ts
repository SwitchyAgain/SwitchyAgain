import assert from 'node:assert/strict';
import {afterEach, describe, it, vi} from 'vitest';
import ChromeTabs, {tabUrl} from '../module/tabs';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('tabUrl', () => {
  it('prefers a pending URL and falls back to the current URL', () => {
    assert.equal(tabUrl({pendingUrl: 'https://pending.example/', url: 'https://current.example/'}), 'https://pending.example/');
    assert.equal(tabUrl({url: 'https://current.example/'}), 'https://current.example/');
    assert.equal(tabUrl(null), undefined);
  });
});

describe('ChromeTabs.onUpdated', () => {
  it('ignores status-only updates after loading', () => {
    const actionForUrl = vi.fn(async (_tab: ChromeTab, _url: string): Promise<null> => null);
    const tabs = new ChromeTabs(actionForUrl);

    const result = tabs.onUpdated(7, {status: 'complete'}, {id: 7, url: 'https://example.com/'});

    assert.equal(result, undefined);
    assert.equal(actionForUrl.mock.calls.length, 0);
  });

  it('processes loading updates with the pending URL', async () => {
    const actionForUrl = vi.fn(async (_tab: ChromeTab, _url: string): Promise<null> => null);
    const tabs = new ChromeTabs(actionForUrl);
    const tab = {
      id: 7,
      pendingUrl: 'https://pending.example/',
      url: 'https://current.example/'
    };

    await tabs.onUpdated(7, {status: 'loading'}, tab);

    assert.equal(actionForUrl.mock.calls.length, 1);
    assert.strictEqual(actionForUrl.mock.calls[0][0], tab);
    assert.equal(actionForUrl.mock.calls[0][1], 'https://pending.example/');
  });
});

describe('ChromeTabs badge refreshes', () => {
  it('does not clear badges from active windows before replacing them', async () => {
    const setBadgeBackgroundColor = vi.fn();
    const setBadgeText = vi.fn();
    const setBadgeTextColor = vi.fn(() => Promise.resolve());
    const tabsInWindows: ChromeTab[] = [
      {active: true, id: 7, incognito: false, url: 'https://regular.example/'},
      {active: true, id: 8, incognito: true, url: 'https://private.example/'},
      {active: false, id: 9, incognito: false, url: 'https://inactive.example/'}
    ];
    vi.stubGlobal('chrome', {
      action: {
        setBadgeBackgroundColor,
        setBadgeText,
        setBadgeTextColor,
        setIcon: vi.fn(),
        setPopup: vi.fn(),
        setTitle: vi.fn()
      },
      runtime: {lastError: undefined},
      tabs: {
        query: vi.fn((_query: Record<string, unknown>, callback: (tabs: ChromeTab[]) => void) => callback(tabsInWindows))
      }
    });
    const badge = {color: '#8f6ed5', text: 'I', textColor: '#fff'};
    const actionForUrl = vi.fn(async () => ({badge, icon: undefined, title: 'Profile', shortTitle: 'Profile'}));
    const tabs = new ChromeTabs(actionForUrl);

    tabs.resetAll({badge, icon: undefined, title: 'Profile', shortTitle: 'Profile'});
    await Promise.resolve();
    tabs.setTabBadge(tabsInWindows[2], badge);
    setBadgeText.mockClear();

    tabs.refreshAll(badge);
    await Promise.resolve();

    const clearedTabIds = setBadgeText.mock.calls.filter(([details]) => details.text === '').map(([details]) => details.tabId);
    assert.deepEqual(clearedTabIds, [9]);
    assert.equal(
      setBadgeText.mock.calls.some(([details]) => details.tabId === 7 && details.text === 'I'),
      true
    );
    assert.equal(
      setBadgeText.mock.calls.some(([details]) => details.tabId === 8 && details.text === 'I'),
      true
    );

    tabsInWindows[0].active = false;
    tabsInWindows[2].active = true;
    setBadgeText.mockClear();
    tabs.refreshAll(badge);
    await Promise.resolve();

    assert.deepEqual(
      setBadgeText.mock.calls.filter(([details]) => details.text === '').map(([details]) => details.tabId),
      [7]
    );
  });
});
