'use client';
import { useState, type FormEvent, type ReactNode } from 'react';
import { api, type ApiError } from '@/lib/client';
import type { LeadResult } from '@/lib/leads';

export function EnquiryForm() {
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const [result, setResult] = useState<LeadResult | null>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    setSending(true);
    setError(null);
    try {
      setResult(await api<LeadResult>('/api/leads', Object.fromEntries(new FormData(form))));
    } catch (cause) {
      const failure = cause as ApiError;
      setError(failure);
      const firstWrong = Object.keys(failure.fields)[0];
      if (firstWrong) form.querySelector<HTMLElement>(`[name="${firstWrong}"]`)?.focus();
    } finally {
      setSending(false);
    }
  }

  if (result) return <Receipt result={result} onAgain={() => setResult(null)} />;

  /** Props that connect an input to its hint and its error message. */
  const describe = (name: string, hint = false) => ({
    name,
    'aria-invalid': error?.fields[name] ? true : undefined,
    'aria-describedby': [hint && `${name}-hint`, error?.fields[name] && `${name}-error`].filter(Boolean).join(' ') || undefined,
  });

  return (
    <form className="slip" onSubmit={submit} noValidate>
      <div className="field-row">
        <Field name="customerName" label="Name" error={error}>
          <input id="customerName" autoComplete="name" maxLength={100} {...describe('customerName')} />
        </Field>
        <Field name="city" label="City" error={error}>
          <input id="city" autoComplete="address-level2" maxLength={80} {...describe('city')} />
        </Field>
      </div>
      <Field name="mobile" label="Mobile number" hint="You can send one enquiry per service from each number." error={error}>
        <input id="mobile" type="tel" autoComplete="tel-national" maxLength={20} {...describe('mobile', true)} />
      </Field>
      <fieldset>
        <legend>Service type</legend>
        {[1, 2, 3].map((id) => (
          <label key={id} className="choice">
            <input type="radio" value={id} {...describe('serviceId')} /> Service {id}
          </label>
        ))}
        {error?.fields.serviceId && <p className="field-error" id="serviceId-error">{error.fields.serviceId}</p>}
      </fieldset>
      <Field name="description" label="Describe what you need" error={error}>
        <textarea id="description" rows={4} maxLength={1000} {...describe('description')} />
      </Field>
      {error && Object.keys(error.fields).length === 0 && <p className="field-error" role="alert">{error.message}</p>}
      <button type="submit" disabled={sending}>{sending ? 'Submitting…' : 'Submit enquiry'}</button>
    </form>
  );
}

type FieldProps = { name: string; label: string; hint?: string; error: ApiError | null; children: ReactNode };

function Field({ name, label, hint, error, children }: FieldProps) {
  return (
    <div className="field">
      <label htmlFor={name}>{label}</label>
      {children}
      {hint && <p className="hint" id={`${name}-hint`}>{hint}</p>}
      {error?.fields[name] && <p className="field-error" id={`${name}-error`}>{error.fields[name]}</p>}
    </div>
  );
}

function Receipt({ result, onAgain }: { result: LeadResult; onAgain: () => void }) {
  const names = new Intl.ListFormat('en').format(result.providerIds.map((id) => `Provider ${id}`));
  return (
    <div className="slip" role="status">
      <h2>Enquiry submitted</h2>
      {result.status === 'assigned'
        ? <p>We sent your Service {result.serviceId} enquiry to {names}. They will contact you on your mobile number.</p>
        : <p>We saved your Service {result.serviceId} enquiry, but not enough providers are free right now. We will send it once they are.</p>}
      <p>Your reference number is {result.leadId}.</p>
      <button type="button" className="plain" onClick={onAgain}>Submit another enquiry</button>
    </div>
  );
}
