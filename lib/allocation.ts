export const PROVIDERS_PER_LEAD = 3;

export type Candidate = {
  id: number;
  name: string;
  isActive: boolean;
  remaining: number;
  kind: 'mandatory' | 'rotating';
  position: number;
};

export type Selection =
  | { ok: true; providerIds: number[]; cursor: number }
  | { ok: false; reason: string };

/**
 * Chooses the three providers for one lead. No database access, so it is easy to test.
 *
 * Mandatory providers always come first. The remaining places go to the next
 * available providers after `cursor`, wrapping round at the end of the list.
 */
export function selectProviders(candidates: Candidate[], cursor: number): Selection {
  const unavailable = (c: Candidate) =>
    !c.isActive ? `${c.name} is inactive` : c.remaining <= 0 ? `${c.name} has used its monthly quota` : null;

  const mandatory = candidates.filter((c) => c.kind === 'mandatory');
  const blocked = mandatory.map(unavailable).filter((reason) => reason !== null);
  if (blocked.length > 0) {
    return { ok: false, reason: `Mandatory provider unavailable: ${blocked.join(', ')}` };
  }

  const pool = candidates.filter((c) => c.kind === 'rotating').sort((a, b) => a.position - b.position);
  const inTurn = [...pool.filter((c) => c.position > cursor), ...pool.filter((c) => c.position <= cursor)];
  const available = inTurn.filter((c) => unavailable(c) === null);
  const needed = PROVIDERS_PER_LEAD - mandatory.length;

  if (available.length < needed) {
    const reasons = pool.map(unavailable).filter((reason) => reason !== null);
    return {
      ok: false,
      reason: `Needs ${needed} rotating provider(s), only ${available.length} available: ${reasons.join(', ')}`,
    };
  }

  const picked = available.slice(0, needed);
  return {
    ok: true,
    providerIds: [...mandatory, ...picked].map((c) => c.id),
    cursor: picked.at(-1)?.position ?? cursor,
  };
}
