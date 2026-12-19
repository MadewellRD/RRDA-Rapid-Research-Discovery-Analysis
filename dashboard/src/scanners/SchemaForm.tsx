import { useId, useState, type JSX } from 'react';
import type { JsonSchema } from './api';

/**
 * UPG-04: renders a scanner kind's config form from the JSON Schema served by
 * GET /api/v1/scanners/kinds, so a new kind needs no dashboard change.
 *
 * Supported shapes (everything the shipped kinds emit):
 *   string, integer, number, boolean, enum, array of strings,
 *   object with properties (nested fieldset),
 *   object with string additionalProperties (key/value editor),
 *   object with open additionalProperties (JSON editor),
 *   oneOf / anyOf of objects discriminated by a const property (variant select).
 * Any other shape falls back to a JSON editor for that field, and the whole
 * config can always be edited as raw JSON.
 */

type Obj = Record<string, unknown>;

const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);

function typeOf(schema: JsonSchema): string | undefined {
  if (Array.isArray(schema.type)) return schema.type.find((t) => t !== 'null');
  return schema.type;
}

function humanize(key: string): string {
  return key.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/^./, (c) => c.toUpperCase());
}

function defaultHint(schema: JsonSchema): string | undefined {
  if (schema.default === undefined) return undefined;
  if (Array.isArray(schema.default)) return schema.default.join(', ');
  if (isObj(schema.default)) return Object.keys(schema.default).length === 0 ? undefined : JSON.stringify(schema.default);
  return String(schema.default);
}

/** Finds the property whose `const` distinguishes the variants of a oneOf/anyOf. */
export function discriminatorOf(variants: JsonSchema[]): string | undefined {
  const first = variants[0]?.properties;
  if (!first) return undefined;
  return Object.keys(first).find((key) =>
    variants.every((v) => v.properties?.[key]?.const !== undefined)
  );
}

/** Removes keys whose value is undefined so optional fields are omitted. */
function setKey(obj: Obj | undefined, key: string, value: unknown): Obj {
  const next: Obj = { ...(obj ?? {}) };
  if (value === undefined) delete next[key];
  else next[key] = value;
  return next;
}

type FieldProps = {
  schema: JsonSchema;
  value: unknown;
  onChange: (value: unknown) => void;
  label: string;
  required: boolean;
  path: string;
};

function JsonField({ value, onChange, label, path, required }: Omit<FieldProps, 'schema'>) {
  const id = useId();
  const [text, setText] = useState(() => (value === undefined ? '' : JSON.stringify(value, null, 2)));
  const [error, setError] = useState('');
  return (
    <div className="sf-field sf-wide">
      <label className="config-label" htmlFor={id}>
        {label}
        {required && <span className="sf-req" aria-hidden="true">*</span>}
        <span className="config-desc">JSON</span>
      </label>
      <textarea
        id={id}
        className="config-input sf-json"
        data-path={path}
        rows={4}
        value={text}
        onChange={(e) => {
          const next = e.target.value;
          setText(next);
          if (next.trim() === '') {
            setError('');
            onChange(undefined);
            return;
          }
          try {
            onChange(JSON.parse(next));
            setError('');
          } catch {
            setError('Not valid JSON yet');
          }
        }}
      />
      {error && <span className="sf-error">{error}</span>}
    </div>
  );
}

function KeyValueField({ value, onChange, label, path, required }: Omit<FieldProps, 'schema'>) {
  const entries = Object.entries(isObj(value) ? value : {}).map(([k, v]) => [k, String(v ?? '')] as [string, string]);
  const [rows, setRows] = useState<[string, string][]>(entries);
  const commit = (next: [string, string][]) => {
    setRows(next);
    const obj: Obj = {};
    for (const [k, v] of next) if (k.trim()) obj[k.trim()] = v;
    onChange(Object.keys(obj).length > 0 ? obj : undefined);
  };
  return (
    <fieldset className="sf-field sf-wide sf-kv" data-path={path}>
      <legend className="config-label">
        {label}
        {required && <span className="sf-req" aria-hidden="true">*</span>}
      </legend>
      {rows.map(([k, v], i) => (
        <div className="sf-kv-row" key={i}>
          <input
            className="config-input"
            aria-label={`${label} key ${i + 1}`}
            placeholder="key"
            value={k}
            onChange={(e) => commit(rows.map((r, j) => (j === i ? [e.target.value, r[1]] : r)))}
          />
          <input
            className="config-input"
            aria-label={`${label} value ${i + 1}`}
            placeholder="value"
            value={v}
            onChange={(e) => commit(rows.map((r, j) => (j === i ? [r[0], e.target.value] : r)))}
          />
          <button type="button" className="btn-ghost btn-sm" aria-label={`Remove ${label} ${i + 1}`} onClick={() => commit(rows.filter((_, j) => j !== i))}>
            <i className="ti ti-x" aria-hidden="true" />
          </button>
        </div>
      ))}
      <button type="button" className="btn-ghost btn-sm" onClick={() => setRows([...rows, ['', '']])}>
        <i className="ti ti-plus" aria-hidden="true" /> Add {label.toLowerCase()} entry
      </button>
    </fieldset>
  );
}

function VariantField({ schema, value, onChange, label, required, path }: FieldProps) {
  const id = useId();
  const variants = (schema.oneOf ?? schema.anyOf ?? []).filter((v) => typeOf(v) === 'object' || v.properties);
  const disc = discriminatorOf(variants);
  if (!disc) return <JsonField value={value} onChange={onChange} label={label} required={required} path={path} />;
  const current = isObj(value) ? value[disc] : undefined;
  const active = variants.find((v) => v.properties?.[disc]?.const === current);
  return (
    <fieldset className="sf-field sf-wide sf-group" data-path={path}>
      <legend className="config-label">
        {label}
        {required && <span className="sf-req" aria-hidden="true">*</span>}
      </legend>
      <select
        id={id}
        aria-label={`${label} ${disc}`}
        className="config-input"
        value={current === undefined ? '' : String(current)}
        onChange={(e) => {
          const chosen = variants.find((v) => String(v.properties?.[disc]?.const) === e.target.value);
          onChange(chosen ? { [disc]: chosen.properties?.[disc]?.const } : undefined);
        }}
      >
        {!required && <option value="">None</option>}
        {required && current === undefined && <option value="">Select…</option>}
        {variants.map((v) => {
          const c = String(v.properties?.[disc]?.const);
          return (
            <option key={c} value={c}>
              {c}
            </option>
          );
        })}
      </select>
      {active && (
        <ObjectFields
          schema={{ ...active, properties: Object.fromEntries(Object.entries(active.properties ?? {}).filter(([k]) => k !== disc)) }}
          value={value}
          onChange={(next) => onChange({ ...(isObj(next) ? next : {}), [disc]: current })}
          path={path}
        />
      )}
    </fieldset>
  );
}

function ObjectFields({ schema, value, onChange, path }: { schema: JsonSchema; value: unknown; onChange: (v: unknown) => void; path: string }) {
  const obj = isObj(value) ? value : {};
  const required = new Set(schema.required ?? []);
  return (
    <div className="sf-fields">
      {Object.entries(schema.properties ?? {}).map(([key, child]) => (
        <SchemaField
          key={key}
          schema={child}
          value={obj[key]}
          label={child.title ?? humanize(key)}
          required={required.has(key)}
          path={path ? `${path}.${key}` : key}
          onChange={(v) => {
            const next = setKey(obj, key, v);
            onChange(Object.keys(next).length > 0 ? next : undefined);
          }}
        />
      ))}
    </div>
  );
}

export function SchemaField(props: FieldProps) {
  const { schema, value, onChange, label, required, path } = props;
  const id = useId();
  if (schema.oneOf || schema.anyOf) return <VariantField {...props} />;
  const t = typeOf(schema);
  const hint = defaultHint(schema);
  const labelEl = (
    <label className="config-label" htmlFor={id}>
      {label}
      {required && <span className="sf-req" aria-hidden="true">*</span>}
      {schema.description && <span className="config-desc">{schema.description}</span>}
    </label>
  );

  if (t === 'object') {
    if (schema.properties) {
      return (
        <fieldset className="sf-field sf-wide sf-group" data-path={path}>
          <legend className="config-label">
            {label}
            {required && <span className="sf-req" aria-hidden="true">*</span>}
          </legend>
          <ObjectFields schema={schema} value={value} onChange={onChange} path={path} />
        </fieldset>
      );
    }
    const ap = schema.additionalProperties;
    if (ap && typeof ap === 'object' && typeOf(ap) === 'string') {
      return <KeyValueField value={value} onChange={onChange} label={label} required={required} path={path} />;
    }
    return <JsonField value={value} onChange={onChange} label={label} required={required} path={path} />;
  }

  if (schema.enum) {
    return (
      <div className="sf-field">
        {labelEl}
        <select
          id={id}
          className="config-input"
          data-path={path}
          value={value === undefined ? '' : String(value)}
          onChange={(e) => {
            const picked = schema.enum?.find((opt) => String(opt) === e.target.value);
            onChange(e.target.value === '' ? undefined : picked);
          }}
        >
          {(!required || value === undefined) && <option value="">{hint ? `Default (${hint})` : 'Select…'}</option>}
          {schema.enum.map((opt) => (
            <option key={String(opt)} value={String(opt)}>
              {String(opt)}
            </option>
          ))}
        </select>
      </div>
    );
  }

  if (t === 'boolean') {
    const effective = value === undefined ? schema.default === true : value === true;
    return (
      <div className="sf-field sf-check">
        <input
          id={id}
          type="checkbox"
          data-path={path}
          checked={effective}
          onChange={(e) => onChange(e.target.checked)}
        />
        {labelEl}
      </div>
    );
  }

  if (t === 'integer' || t === 'number') {
    return (
      <div className="sf-field">
        {labelEl}
        <input
          id={id}
          type="number"
          className="config-input"
          data-path={path}
          min={schema.minimum}
          max={schema.maximum !== undefined && schema.maximum < Number.MAX_SAFE_INTEGER ? schema.maximum : undefined}
          step={t === 'integer' ? 1 : 'any'}
          placeholder={hint}
          value={typeof value === 'number' ? value : ''}
          onChange={(e) => onChange(e.target.value === '' ? undefined : Number(e.target.value))}
        />
      </div>
    );
  }

  if (t === 'array' && schema.items && typeOf(schema.items) === 'string') {
    const list = Array.isArray(value) ? value.map(String) : [];
    return (
      <ListField
        id={id}
        labelEl={labelEl}
        list={list}
        hint={hint}
        path={path}
        onChange={(items) => onChange(items.length > 0 ? items : undefined)}
      />
    );
  }

  if (t === 'string') {
    return (
      <div className="sf-field">
        {labelEl}
        <input
          id={id}
          type="text"
          className="config-input"
          data-path={path}
          placeholder={hint}
          maxLength={schema.maxLength}
          value={typeof value === 'string' ? value : ''}
          onChange={(e) => onChange(e.target.value === '' ? undefined : e.target.value)}
        />
      </div>
    );
  }

  return <JsonField value={value} onChange={onChange} label={label} required={required} path={path} />;
}

function ListField({
  id,
  labelEl,
  list,
  hint,
  path,
  onChange,
}: {
  id: string;
  labelEl: JSX.Element;
  list: string[];
  hint?: string;
  path: string;
  onChange: (items: string[]) => void;
}) {
  const [text, setText] = useState(list.join('\n'));
  return (
    <div className="sf-field">
      {labelEl}
      <textarea
        id={id}
        className="config-input"
        data-path={path}
        rows={3}
        placeholder={hint ? `One per line (default: ${hint})` : 'One per line'}
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          onChange(
            e.target.value
              .split('\n')
              .map((s) => s.trim())
              .filter(Boolean)
          );
        }}
      />
    </div>
  );
}

/** Full config editor: schema-driven form with a raw JSON mode. */
export function SchemaForm({
  schema,
  value,
  onChange,
}: {
  schema: JsonSchema;
  value: Record<string, unknown>;
  onChange: (value: Record<string, unknown>) => void;
}) {
  const [rawMode, setRawMode] = useState(false);
  const [rawText, setRawText] = useState('');
  const [rawError, setRawError] = useState('');
  // Remount the form fields when switching back from raw mode so local field state reloads.
  const [formKey, setFormKey] = useState(0);

  return (
    <div className="sf">
      <div className="sf-toolbar">
        <button
          type="button"
          className="btn-ghost btn-sm"
          disabled={rawMode && rawError !== ''}
          onClick={() => {
            if (rawMode) setFormKey((k) => k + 1);
            else setRawText(JSON.stringify(value, null, 2));
            setRawMode(!rawMode);
          }}
        >
          <i className={`ti ${rawMode ? 'ti-forms' : 'ti-braces'}`} aria-hidden="true" />
          {rawMode ? 'Edit as form' : 'Edit as JSON'}
        </button>
      </div>
      {rawMode ? (
        <div className="sf-field sf-wide">
          <textarea
            aria-label="Config JSON"
            className="config-input sf-json"
            rows={14}
            value={rawText}
            onChange={(e) => {
              setRawText(e.target.value);
              try {
                const parsed = JSON.parse(e.target.value);
                if (!isObj(parsed)) throw new Error('Config must be a JSON object');
                onChange(parsed);
                setRawError('');
              } catch (err) {
                setRawError(err instanceof Error ? err.message : 'Invalid JSON');
              }
            }}
          />
          {rawError && <span className="sf-error">{rawError}</span>}
        </div>
      ) : (
        <ObjectFields
          key={formKey}
          schema={schema}
          value={value}
          onChange={(v) => onChange(isObj(v) ? v : {})}
          path=""
        />
      )}
    </div>
  );
}
