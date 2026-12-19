import { cleanup, render, screen } from '@testing-library/svelte';
import { afterEach, describe, expect, it } from 'vitest';
import TagChip from './TagChip.svelte';

afterEach(cleanup);

const forms = [
  ['span', {}],
  ['button', { onclick: () => {} }],
] as const;

describe('TagChip exemplar', () => {
  for (const [form, extra] of forms) {
    describe(form, () => {
      const find = () =>
        form === 'button' ? screen.getByRole('button') : screen.getByText('sunset');

      it('shows a star for a positive exemplar', () => {
        const { container } = render(TagChip, {
          name: 'sunset',
          tagId: 1,
          exemplar: 'positive',
          ...extra,
        });
        const chip = container.querySelector('.tag-chip')!;
        expect(chip).toHaveAttribute('data-exemplar', 'positive');
        expect(chip).toHaveAttribute('title', 'sunset (exemplar)');
        expect(container.querySelector('.exemplar-badge')).toHaveTextContent('★');
        if (form === 'button') expect(screen.getByRole('button', { name: 'sunset' })).toBe(chip);
      });

      it('shows a mark for a negative exemplar', () => {
        const { container } = render(TagChip, {
          name: 'sunset',
          tagId: 1,
          exemplar: 'negative',
          ...extra,
        });
        const chip = container.querySelector('.tag-chip')!;
        expect(chip).toHaveAttribute('data-exemplar', 'negative');
        expect(chip).toHaveAttribute('title', 'sunset (non-example)');
        expect(container.querySelector('.exemplar-badge')).toHaveTextContent('⊘');
        if (form === 'button') expect(screen.getByRole('button', { name: 'sunset' })).toBe(chip);
      });

      it('has no badge without exemplar', () => {
        const { container } = render(TagChip, { name: 'sunset', tagId: 1, ...extra });
        const chip = container.querySelector('.tag-chip')!;
        expect(chip).not.toHaveAttribute('data-exemplar');
        expect(chip).toHaveAttribute('title', 'sunset');
        expect(container.querySelector('.exemplar-badge')).toBeNull();
        expect(find()).toBe(chip);
      });
    });
  }
});
