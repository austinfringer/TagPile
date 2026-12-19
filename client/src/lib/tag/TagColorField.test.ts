import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_TAG_COLOR } from '../tagColors';
import TagColorField from './TagColorField.svelte';

afterEach(() => cleanup());

describe('TagColorField', () => {
  it('shows the default color for an inheriting tag with no parent color', () => {
    render(TagColorField, { props: { color: null, onchange: vi.fn() } });
    expect(screen.getByLabelText('Inherit color')).toBeChecked();
    expect(screen.getByLabelText('Tag color')).toHaveValue(DEFAULT_TAG_COLOR);
  });

  it('shows the inherited color when the parent chain has one', () => {
    render(TagColorField, { props: { color: null, effectiveColor: '#ff8800', onchange: vi.fn() } });
    expect(screen.getByLabelText('Tag color')).toHaveValue('#ff8800');
    expect(screen.getByText('Inherited (#ff8800)')).toBeInTheDocument();
  });

  it('sends null when the user turns on Inherit', async () => {
    const onchange = vi.fn();
    render(TagColorField, { props: { color: '#10b981', onchange } });
    await fireEvent.click(screen.getByLabelText('Inherit color'));
    expect(onchange).toHaveBeenCalledWith(null);
  });

  it('sends the shown color when the user turns off Inherit', async () => {
    const onchange = vi.fn();
    render(TagColorField, { props: { color: null, effectiveColor: '#ff8800', onchange } });
    await fireEvent.click(screen.getByLabelText('Inherit color'));
    expect(onchange).toHaveBeenCalledWith('#ff8800');
  });

  it('sends a picked color', async () => {
    const onchange = vi.fn();
    render(TagColorField, { props: { color: null, onchange } });
    const input = screen.getByLabelText('Tag color');
    await fireEvent.input(input, { target: { value: '#123456' } });
    await fireEvent.change(input, { target: { value: '#123456' } });
    expect(onchange).toHaveBeenLastCalledWith('#123456');
  });
});
