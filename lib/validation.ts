import { z } from 'zod';
import { HttpError } from './http';

/** Turns "+91 99999-99999" and "099999 99999" into "9999999999". */
export function normaliseMobile(input: string): string {
  const digits = input.replace(/[\s()+-]/g, '');
  if (digits.length === 12 && digits.startsWith('91')) return digits.slice(2);
  if (digits.length === 11 && digits.startsWith('0')) return digits.slice(1);
  return digits;
}

const text = (label: string, min: number, max: number) =>
  z.string({ error: `Enter ${label}.` })
    .trim()
    .min(min, min === 1 ? `Enter ${label}.` : `Enter ${label} (at least ${min} characters).`)
    .max(max, `Keep this under ${max} characters.`)
    .refine((value) => !value.includes('\0'), 'This contains a character that cannot be saved.');

export const enquirySchema = z.object({
  customerName: text('your name', 2, 100),
  mobile: z.string({ error: 'Enter your mobile number.' })
    .transform(normaliseMobile)
    .refine((value) => /^[6-9]\d{9}$/.test(value), 'Enter a 10-digit Indian mobile number.'),
  city: text('your city', 2, 80),
  serviceId: z.coerce.number({ error: 'Choose a service.' }).refine((id) => [1, 2, 3].includes(id), 'Choose a service.'),
  description: text('what you need', 10, 1000),
});

export type Enquiry = z.infer<typeof enquirySchema>;

/** Validates a request body, or throws a 400 that names each wrong field. */
export function parse<T extends z.ZodType>(schema: T, body: unknown): z.infer<T> {
  const result = schema.safeParse(body);
  if (result.success) return result.data;
  const fields: Record<string, string> = {};
  for (const issue of result.error.issues) {
    fields[issue.path.join('.') || 'body'] ??= issue.message;
  }
  throw new HttpError(400, 'validation_error', 'Check the highlighted fields.', fields);
}
