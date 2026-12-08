import type { ReactNode } from "react";

export function SectionHeading({
  kicker,
  title,
  children,
}: {
  kicker: string;
  title: string;
  children?: ReactNode;
}) {
  return (
    <div className="max-w-2xl">
      <p className="text-xs font-semibold tracking-[0.18em] text-ink-soft uppercase">{kicker}</p>
      <h2 className="mt-2 font-display text-[clamp(2.1rem,4vw,3.25rem)] leading-none tracking-tight">{title}</h2>
      {children ? <div className="mt-4 max-w-xl text-base leading-relaxed text-ink-soft">{children}</div> : null}
    </div>
  );
}
