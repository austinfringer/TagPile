import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import { afterEach, describe, expect, it } from 'vitest';
import WikiContent from './WikiContent.svelte';
import { buildWikiTagLookup } from './wiki';

const lookup = buildWikiTagLookup([{ tagId: 8, name: 'Golden Hour', color: '#f59e0b' }], []);

afterEach(cleanup);

describe('WikiContent', () => {
  it('renders a heading', () => {
    render(WikiContent, { text: '# Title', lookup });
    expect(screen.getByRole('heading', { level: 1, name: 'Title' })).toBeTruthy();
  });

  it('renders strong and em', () => {
    const { container } = render(WikiContent, { text: '**bold** and *em*', lookup });
    expect(container.querySelector('strong')?.textContent).toBe('bold');
    expect(container.querySelector('em')?.textContent).toBe('em');
  });

  it('renders a tag link chip that navigates', async () => {
    render(WikiContent, { text: '[[Golden Hour]]', lookup });
    const chip = screen.getByText('Golden Hour');
    await fireEvent.click(chip);
    expect(window.location.pathname).toBe('/tags/8');
  });

  it('renders an unresolved link as text', () => {
    render(WikiContent, { text: '[[Unknown]]', lookup });
    expect(screen.getByText('[[Unknown]]')).toBeTruthy();
  });

  it('renders nothing for empty text', () => {
    const { container } = render(WikiContent, { text: '', lookup });
    expect(container.querySelector('.wiki-body')).toBeNull();
  });
});
