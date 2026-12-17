import { describe, expect, it } from 'vitest';
import { appPath, normaliseBase, parsePath, pathFor, urlFor } from './router';

describe('normaliseBase', () => {
  it('gives a site path with a slash at both ends', () => {
    expect(normaliseBase(undefined)).toBe('/');
    expect(normaliseBase('/')).toBe('/');
    expect(normaliseBase('')).toBe('/');
    expect(normaliseBase('/codespace/app/')).toBe('/codespace/app/');
    expect(normaliseBase('codespace/app')).toBe('/codespace/app/');
    expect(normaliseBase('/codespace/app')).toBe('/codespace/app/');
  });
});

describe('the desktop base', () => {
  it('leaves paths as they are', () => {
    expect(appPath('/chat/abc', '/')).toBe('/chat/abc');
    expect(appPath('/', '/')).toBe('/');
    expect(urlFor('/models', '/')).toBe('/models');
    expect(urlFor(pathFor('chat', 'a b'), '/')).toBe('/chat/a%20b');
  });
});

describe('a sub-path base', () => {
  const base = '/codespace/app/';
  it('strips the base from the address', () => {
    expect(appPath('/codespace/app/', base)).toBe('/');
    expect(appPath('/codespace/app', base)).toBe('/');
    expect(appPath('/codespace/app/chat/abc', base)).toBe('/chat/abc');
    expect(parsePath(appPath('/codespace/app/models', base))).toEqual({ section: 'models', id: null, unknown: false });
  });
  it('adds the base to links', () => {
    expect(urlFor('/chat', base)).toBe('/codespace/app/chat');
    expect(urlFor('/', base)).toBe('/codespace/app/');
    expect(urlFor(pathFor('chat', 'x/y'), base)).toBe('/codespace/app/chat/x%2Fy');
  });
  it('treats an address outside the base as unknown, so the app falls back to chat', () => {
    expect(parsePath(appPath('/elsewhere', base)).unknown).toBe(true);
  });
});
