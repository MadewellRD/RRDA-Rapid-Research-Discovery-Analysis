import { describe, it, expect } from 'vitest';
import { useState } from 'react';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { SchemaForm, discriminatorOf } from '../scanners/SchemaForm';
import { KINDS } from './fixtures/scannerKinds';

const apiSchema = KINDS.find((k) => k.kind === 'api')!.configSchema;
const hnSchema = KINDS.find((k) => k.kind === 'hackernews')!.configSchema;

function Harness({ schema, initial = {} }: { schema: typeof apiSchema; initial?: Record<string, unknown> }) {
  const [value, setValue] = useState<Record<string, unknown>>(initial);
  return (
    <>
      <SchemaForm schema={schema} value={value} onChange={setValue} />
      <pre data-testid="value">{JSON.stringify(value)}</pre>
    </>
  );
}

const byPath = (path: string) => document.querySelector(`[data-path="${path}"]`) as HTMLElement;
const current = () => JSON.parse(screen.getByTestId('value').textContent ?? '{}');

describe('SchemaForm (UPG-04 dynamic per-type config)', () => {
  it('finds the const discriminator of a oneOf', () => {
    expect(discriminatorOf(apiSchema.properties!.pagination.oneOf!)).toBe('type');
  });

  it('renders primitives, nested objects, key/value maps and variants for the generic API kind', async () => {
    const user = userEvent.setup();
    render(<Harness schema={apiSchema} />);

    await user.type(byPath('url'), 'https://api.example.com/items');
    await user.selectOptions(screen.getByLabelText(/^Method/), 'POST');
    await user.type(screen.getByLabelText(/^Response Path/), '$.items');

    const mapping = screen.getByRole('group', { name: /Field Mapping/ });
    await user.type(within(mapping).getByLabelText(/^Title/), '$.name');
    await user.type(within(mapping).getByLabelText(/^Url/), '$.link');

    await user.click(screen.getByRole('button', { name: /add headers entry/i }));
    await user.type(screen.getByLabelText('Headers key 1'), 'Authorization');
    await user.type(screen.getByLabelText('Headers value 1'), 'Bearer ${{env:TOKEN}');

    const pagination = screen.getByRole('group', { name: /Pagination/ });
    expect(within(pagination).queryByLabelText(/Cursor Path/)).toBeNull();
    await user.selectOptions(within(pagination).getByLabelText('Pagination type'), 'cursor');
    await user.type(within(pagination).getByLabelText(/Param Name/), 'after');
    await user.type(within(pagination).getByLabelText(/Page Size/), '50');
    await user.type(within(pagination).getByLabelText(/Cursor Path/), '$.next');

    expect(current()).toEqual({
      url: 'https://api.example.com/items',
      method: 'POST',
      responsePath: '$.items',
      fieldMapping: { title: '$.name', url: '$.link' },
      headers: { Authorization: 'Bearer ${env:TOKEN}' },
      pagination: { type: 'cursor', paramName: 'after', pageSize: 50, cursorPath: '$.next' },
    });

    await user.selectOptions(within(pagination).getByLabelText('Pagination type'), '');
    expect(current().pagination).toBeUndefined();
  });

  it('marks required fields and shows defaults as hints', () => {
    render(<Harness schema={apiSchema} />);
    expect(screen.getByLabelText(/^Max Items/)).toHaveAttribute('placeholder', '100');
    const urlLabel = document.querySelector(`label[for="${byPath('url').id}"]`);
    expect(urlLabel?.querySelector('.sf-req')).not.toBeNull();
    const descLabel = document.querySelector(`label[for="${byPath('fieldMapping.description').id}"]`);
    expect(descLabel?.querySelector('.sf-req')).toBeNull();
  });

  it('handles booleans, integers and string lists (built-in kind)', async () => {
    const user = userEvent.setup();
    render(<Harness schema={hnSchema} />);
    const showHN = screen.getByLabelText(/Include Show HN/);
    expect(showHN).toBeChecked();
    await user.click(showHN);
    await user.type(screen.getByLabelText(/Front Page Min Score/), '50');
    await user.type(screen.getByLabelText(/^Keywords/), 'mcp{enter}agents');
    expect(current()).toEqual({ includeShowHN: false, frontPageMinScore: 50, keywords: ['mcp', 'agents'] });
  });

  it('edits the whole config as JSON and back', async () => {
    const user = userEvent.setup();
    render(<Harness schema={hnSchema} initial={{ frontPageMinScore: 10 }} />);
    await user.click(screen.getByRole('button', { name: /edit as json/i }));
    const raw = screen.getByLabelText('Config JSON');
    expect(raw).toHaveValue(JSON.stringify({ frontPageMinScore: 10 }, null, 2));
    await user.clear(raw);
    await user.type(raw, '{{"frontPageMinScore": 7}');
    expect(current()).toEqual({ frontPageMinScore: 7 });
    await user.clear(raw);
    await user.type(raw, '[[1]');
    expect(screen.getByText('Config must be a JSON object')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /edit as form/i })).toBeDisabled();
    await user.clear(raw);
    await user.type(raw, '{{"frontPageMinScore": 9}');
    await user.click(screen.getByRole('button', { name: /edit as form/i }));
    expect(screen.getByLabelText(/Front Page Min Score/)).toHaveValue(9);
  });
});
