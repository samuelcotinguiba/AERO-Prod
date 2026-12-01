"use client";

import { X } from "lucide-react";
import { useEffect } from "react";
import { createPortal } from "react-dom";

/**
 * Right drawer on desktop, bottom sheet on mobile. Esc / backdrop closes.
 * Rendered in <body> (portal): inside a glass panel, backdrop-filter would trap a fixed overlay in that panel.
 */
export function Sheet({ open, onClose, title, eyebrow, children, footer }: { open: boolean; onClose: () => void; title: string; eyebrow?: string; children: React.ReactNode; footer?: React.ReactNode }) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = "";
    };
  }, [open, onClose]);

  if (!open || typeof document === "undefined") return null;
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-stretch sm:justify-end" role="dialog" aria-modal="true" aria-label={title}>
      <button type="button" aria-label="Fechar" className="absolute inset-0 bg-bg/70 backdrop-blur-sm" onClick={onClose} />
      <div className="glass relative flex max-h-[92dvh] w-full flex-col !rounded-b-none sm:m-3 sm:max-h-none sm:w-[460px] sm:!rounded-[var(--radius-card)]">
        <header className="flex items-start justify-between gap-3 border-b border-line p-5">
          <div>
            {eyebrow ? <p className="eyebrow">{eyebrow}</p> : null}
            <h2 className="mt-1 text-[17px] font-semibold text-ink">{title}</h2>
          </div>
          <button type="button" onClick={onClose} aria-label="Fechar" className="btn btn-ghost size-9 px-0">
            <X className="size-4" />
          </button>
        </header>
        <div className="flex-1 overflow-y-auto p-5">{children}</div>
        {footer ? <footer className="border-t border-line p-4 pb-[max(1rem,env(safe-area-inset-bottom))]">{footer}</footer> : null}
      </div>
    </div>,
    document.body,
  );
}
