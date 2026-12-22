import type { Metadata } from 'next';
import { TestTools } from './TestTools';

export const metadata: Metadata = { title: 'Test tools', robots: { index: false } };

export default function TestToolsPage() {
  return <TestTools />;
}
