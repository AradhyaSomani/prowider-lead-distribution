/** One tick per lead in the monthly quota. Dark ticks are leads already used. */
export function QuotaMeter({ quota, remaining }: { quota: number; remaining: number }) {
  return (
    <span className={remaining === 0 ? 'quota is-full' : 'quota'}>
      <span className="ticks" aria-hidden="true">
        {Array.from({ length: quota }, (_, i) => <i key={i} className={i < quota - remaining ? 'used' : undefined} />)}
      </span>
      {remaining} of {quota} left
    </span>
  );
}
