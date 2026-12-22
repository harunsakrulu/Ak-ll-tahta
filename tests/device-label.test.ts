import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { tabletLabel } from '../src/lib/deviceLabel.ts';

describe('tabletLabel', () => {
  it('names the device that asks to join', () => {
    const mac = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/18.0 Safari/605.1.15';
    assert.equal(tabletLabel(mac, 5), 'iPad');
    assert.equal(tabletLabel(mac, 0), 'Mac bilgisayar');
    assert.equal(tabletLabel('Mozilla/5.0 (Linux; Android 14; SM-X210) Chrome/130 Safari/537.36', 5), 'Android tablet');
    assert.equal(tabletLabel('Mozilla/5.0 (Linux; Android 14) Chrome/130 Mobile Safari/537.36', 5), 'Android telefon');
    assert.equal(tabletLabel('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)', 5), 'iPhone');
    assert.equal(tabletLabel('?', 0), 'Tablet');
  });
});
