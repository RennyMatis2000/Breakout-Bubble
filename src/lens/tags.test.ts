import { describe, expect, it } from 'vitest';
import { parseSeedTag } from './tags';

const tag = {
  scenarioId: 'settings-sync',
  seedKey: 'sync-prd',
  persona: 'alex',
  readers: ['alex', 'sam'],
};

describe('parseSeedTag', () => {
  it('reads a persona tag and the work item tag, whose persona is null', () => {
    expect(parseSeedTag(tag)).toEqual(tag);
    expect(parseSeedTag({ ...tag, persona: null })).toEqual({ ...tag, persona: null });
  });

  it('keeps each reader once', () => {
    expect(parseSeedTag({ ...tag, readers: ['sam', 'sam'] })?.readers).toEqual(['sam']);
  });

  it.each([
    ['an unknown scenario', { ...tag, scenarioId: 'other' }],
    ['a blank seed key', { ...tag, seedKey: ' ' }],
    ['a missing seed key', { ...tag, seedKey: undefined }],
    ['an unknown persona', { ...tag, persona: 'mallory' }],
    ['an unknown reader', { ...tag, readers: ['alex', 'mallory'] }],
    ['readers that are not a list', { ...tag, readers: 'alex' }],
    ['no readers at all', { ...tag, readers: undefined }],
    ['a value that is not an object', 'alex'],
    ['no value', undefined],
  ])('rejects %s, so the object is in no lens', (_, value) => {
    expect(parseSeedTag(value)).toBeNull();
  });
});
