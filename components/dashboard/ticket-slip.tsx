"use client";

import { useEffect, useId, useRef, useState } from "react";
import { NumberGroups } from "@/components/dashboard/balls";
import { slipLines, slipText } from "@/lib/dashboard/slip";
import type { BallGroup } from "@/lib/dashboard/types";

const COMPACT_GROUPS = 4;

async function copyToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fall through to the textarea fallback
  }
  try {
    const area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.top = "-1000px";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(area);
    return ok;
  } catch {
    return false;
  }
}

export function TicketSlip({ groups, heading }: { groups: readonly BallGroup[]; heading?: string | null }) {
  const [expanded, setExpanded] = useState(false);
  const [status, setStatus] = useState<"idle" | "copied" | "failed">("idle");
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const listId = useId();

  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);

  if (groups.length === 0) return null;

  const lineCount = slipLines(groups).length;
  const collapsible = groups.length > COMPACT_GROUPS;
  const visible = expanded || !collapsible ? groups : groups.slice(0, COMPACT_GROUPS);
  const hidden = groups.length - visible.length;

  async function onCopy() {
    const ok = await copyToClipboard(slipText(groups, heading));
    setStatus(ok ? "copied" : "failed");
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setStatus("idle"), 1800);
  }

  const lineWord = `${lineCount.toLocaleString("en-HK")} ${lineCount === 1 ? "line" : "lines"}`;

  return (
    <div className="ticket-slip">
      <div
        id={listId}
        className={expanded && groups.length > 12 ? "ticket-slip-scroll" : undefined}
        tabIndex={expanded && groups.length > 12 ? 0 : undefined}
        aria-label={expanded && groups.length > 12 ? `All ${lineWord}` : undefined}
      >
        <NumberGroups groups={visible} hiddenCount={0} compact />
      </div>
      {hidden > 0 ? (
        <p className="mt-2 text-xs text-ink-soft">+{hidden.toLocaleString("en-HK")} more on the slip</p>
      ) : null}
      <div className="ticket-slip-actions">
        {collapsible ? (
          <button
            type="button"
            className="slip-button"
            aria-expanded={expanded}
            aria-controls={listId}
            onClick={() => setExpanded((value) => !value)}
          >
            {expanded ? "Show fewer" : `Show all ${lineWord}`}
          </button>
        ) : null}
        <button
          type="button"
          className="slip-button"
          aria-label={`Copy ${lineWord} as plain text`}
          onClick={onCopy}
        >
          {status === "copied" ? "Copied" : status === "failed" ? "Copy failed" : "Copy lines"}
        </button>
        <span className="sr-only" role="status" aria-live="polite">
          {status === "copied" ? `Copied ${lineWord}` : status === "failed" ? "Copy failed" : ""}
        </span>
      </div>
    </div>
  );
}
