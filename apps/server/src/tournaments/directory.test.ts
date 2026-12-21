import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DEFAULT_TOURNAMENT_SWISS_RULES } from '@tcg-live/core';
import { DirectoryInputError, parseDraft, parseDetails, searchQuery } from './directory.js';

test('live details require an explicit game and title and bound the plain-text description', () => {
  const eventId = '11111111-1111-4111-8111-111111111111';
  const value = { name: '  Autumn Cup ', game: 'pokemon', description: 'Bring a camera.\nCheck in later.' };
  assert.deepEqual(parseDetails(eventId, value), { ...value, name: 'Autumn Cup' });
  for (const invalid of [ { ...value, game: null }, { ...value, name: '' }, { ...value, name: undefined },
    { ...value, description: 'x'.repeat(501) }, { ...value, description: 'hidden\u0000' }, { ...value, rules: 'invented' } ])
    assert.throws(() => parseDetails(eventId, invalid), DirectoryInputError);
  assert.throws(() => parseDetails('../path', value), DirectoryInputError);
});

test('draft inputs use a safe game default and reject paths, controls and unknown fields', () => {
  const draftId = '11111111-1111-4111-8111-111111111111';
  assert.deepEqual(parseDraft({ draftId, game: 'pokemon' }),
    { draftId, game: 'pokemon', name: 'Pokémon Tournament', description: '', matchMinutes: 30, bannerStyle: 'game', signupCapacity: 100,
      isTemplate: false, swissRules: DEFAULT_TOURNAMENT_SWISS_RULES });
  assert.equal(parseDraft({ draftId, game: 'pokemon', bannerStyle: 'compact' }).bannerStyle, 'compact');
  assert.throws(() => parseDraft({ draftId, game: 'pokemon', bannerStyle: 'unknown' }), DirectoryInputError);
  assert.equal(parseDraft({ draftId, game: 'pokemon', matchMinutes: 35 }).matchMinutes, 35);
  assert.equal(parseDraft({ draftId, game: 'pokemon', signupCapacity: 101 }).signupCapacity, 101);
  const startsAtMs = Date.UTC(2099, 10, 21, 15, 30);
  assert.equal(parseDraft({ draftId, game: 'pokemon', startsAtMs }).startsAtMs, startsAtMs);
  const signupOpensAtMs = startsAtMs - 86_400_000;
  assert.equal(parseDraft({ draftId, game: 'pokemon', startsAtMs, signupOpensAtMs }).signupOpensAtMs, signupOpensAtMs);
  assert.throws(() => parseDraft({ draftId, game: 'pokemon', startsAtMs, signupOpensAtMs: startsAtMs }), /Signup must open before/);
  for (const value of ['tomorrow', -1, null, Number.MAX_SAFE_INTEGER])
    assert.throws(() => parseDraft({ draftId, game: 'pokemon', startsAtMs: value }), DirectoryInputError);
  const customRules = parseDraft({ draftId, game: 'pokemon', swissRules: { byePoints: 2.5, matchFormat: 'bo3' } }).swissRules;
  assert.deepEqual(customRules, { ...DEFAULT_TOURNAMENT_SWISS_RULES, byePoints: 2.5, matchFormat: 'bo3' });
  assert.equal(parseDraft({ draftId, game: 'pokemon', swissRules: { topCut: 16 } }).swissRules.topCut, 16);
  for (const swissRules of [null, { byePoints: '3' }, { byePoints: -1 }, { roundCount: 2.5 }, { roundRelease: 'none' }, { unknown: 0 },
    { topCut: 6 }, { topCut: '8' }, { topCut: 32 }])
    assert.throws(() => parseDraft({ draftId, game: 'pokemon', swissRules }), DirectoryInputError);
  for (const signupCapacity of [3, 100.5, 1001, '100', null])
    assert.throws(() => parseDraft({ draftId, game: 'pokemon', signupCapacity }), DirectoryInputError);
  assert.throws(() => parseDraft({ draftId, game: 'pokemon', matchMinutes: 181 }), DirectoryInputError);
  assert.equal(parseDraft({ draftId, game: 'one-piece', name: '  Grand Line  ' }).name, 'Grand Line');
  assert.throws(() => parseDraft({ draftId, game: 'unknown' }), DirectoryInputError);
  assert.throws(() => parseDraft({ draftId, game: 'pokemon', name: '../secret\u0000' }), DirectoryInputError);
  assert.throws(() => parseDraft({ draftId, game: 'pokemon', path: 'C:\\secret' }), DirectoryInputError);
  assert.throws(() => parseDraft({ draftId, game: 'pokemon', name: 'x'.repeat(81) }), DirectoryInputError);
});

test('search makes bounded parameter values with prefix lexemes', () => {
  assert.equal(searchQuery('Pokémon active'), 'pokemon:* & active:*');
  assert.equal(searchQuery('北風 大会'), '北風:* & 大会:*');
  assert.equal(searchQuery('Øresund'), 'øresund:*');
  assert.equal(searchQuery('onepiece'), 'onepiece:*');
  assert.equal(searchQuery('  '), null);
  assert.equal(searchQuery("foo' | !bar"), 'foo:* & bar:*');
  assert.throws(() => searchQuery('!'), DirectoryInputError);
  assert.throws(() => searchQuery('x'.repeat(121)), DirectoryInputError);
  assert.throws(() => searchQuery(Array.from({ length: 13 }, () => 'word').join(' ')), DirectoryInputError);
});
