import { describe, expect, it, vi } from 'vitest';
import { currentPath, goBack, navigate, queryParam, setQueryParam } from './router.svelte';

describe('router', () => {
  it('navigate updates the current path and history', () => {
    navigate('/jobs');

    expect(currentPath()).toBe('/jobs');
    expect(window.location.pathname).toBe('/jobs');
  });

  it('navigating to the current path is a no-op', () => {
    navigate('/jobs');
    const entriesBefore = window.history.length;

    navigate('/jobs');

    expect(window.history.length).toBe(entriesBefore);
  });

  it('popstate re-syncs the current path', () => {
    navigate('/jobs');
    window.history.replaceState(null, '', '/tag');

    window.dispatchEvent(new PopStateEvent('popstate'));

    expect(currentPath()).toBe('/tag');
    navigate('/');
  });

  it('goBack returns to the page the user came from', async () => {
    navigate('/tag');
    navigate('/tags/5');

    goBack('/tags');

    await vi.waitFor(() => expect(currentPath()).toBe('/tag'));
  });

  it('goBack goes to the fallback on the first page of the session', () => {
    window.history.replaceState(null, '', '/tags/5');
    window.dispatchEvent(new PopStateEvent('popstate'));

    goBack('/tags');

    expect(currentPath()).toBe('/tags');
    navigate('/');
  });

  it('navigate accepts a query string and keeps the path apart from it', () => {
    navigate('/tag?path=a%2Fb');

    expect(currentPath()).toBe('/tag');
    expect(queryParam('path')).toBe('a/b');
    expect(window.location.search).toBe('?path=a%2Fb');
    navigate('/');
    expect(queryParam('path')).toBeNull();
  });

  it('navigate accepts a bare query on the current path', () => {
    navigate('/tag');
    navigate('?path=x');

    expect(currentPath()).toBe('/tag');
    expect(queryParam('path')).toBe('x');
    navigate('/');
  });

  it('setQueryParam pushes, replaces and removes', () => {
    navigate('/');
    const before = window.history.length;

    setQueryParam('path', 'a');
    expect(queryParam('path')).toBe('a');
    expect(window.history.length).toBe(before + 1);

    setQueryParam('path', 'b', { replace: true });
    expect(queryParam('path')).toBe('b');
    expect(window.history.length).toBe(before + 1);

    setQueryParam('path', '');
    expect(window.location.search).toBe('?path=');
    expect(queryParam('path')).toBe('');

    setQueryParam('path', null);
    expect(queryParam('path')).toBeNull();
    expect(window.location.search).toBe('');
  });

  it('popstate re-syncs the query string', () => {
    navigate('/');
    window.history.replaceState(null, '', '/?path=z');

    window.dispatchEvent(new PopStateEvent('popstate'));

    expect(queryParam('path')).toBe('z');
    setQueryParam('path', null);
  });
});
