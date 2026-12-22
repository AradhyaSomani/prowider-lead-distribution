import type { Metadata } from 'next';
import { EnquiryForm } from './EnquiryForm';

export const metadata: Metadata = { title: 'New enquiry' };

export default function RequestServicePage() {
  return (
    <div className="narrow">
      <h1>Request a service</h1>
      <p>We send your details to three providers. You don&apos;t need an account.</p>
      <EnquiryForm />
    </div>
  );
}
