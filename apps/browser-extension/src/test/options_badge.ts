import assert from 'node:assert/strict';
import {describe, it, vi} from 'vitest';
import ChromeOptions from '../module/options';

describe('proxy controllability badge state', () => {
  it('does not refresh the badge when controllability is unchanged', () => {
    const options = Object.create(ChromeOptions.prototype) as Record<string, any>;
    options._proxyNotControllable = null;
    options._badge = null;
    options._badgeTitle = null;
    options._state = {
      remove: vi.fn(),
      set: vi.fn()
    };
    options.clearBadge = vi.fn();
    options.setBadge = vi.fn();

    const result = options.setProxyNotControllable(null);

    assert.equal(result, undefined);
    assert.equal(options._state.remove.mock.calls.length, 0);
    assert.equal(options.clearBadge.mock.calls.length, 0);
    assert.equal(options.setBadge.mock.calls.length, 0);
  });

  it('clears an existing special badge even when controllability is unchanged', () => {
    const options = Object.create(ChromeOptions.prototype) as Record<string, any>;
    options._proxyNotControllable = null;
    options._badge = {color: '#49afcd', text: '?'};
    options._badgeTitle = null;
    options._state = {
      remove: vi.fn(),
      set: vi.fn()
    };
    options.clearBadge = vi.fn();
    options.setBadge = vi.fn();

    options.setProxyNotControllable(null);

    assert.equal(options._state.remove.mock.calls.length, 1);
    assert.equal(options.clearBadge.mock.calls.length, 1);
  });
});
