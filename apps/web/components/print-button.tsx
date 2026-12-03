"use client";

import { Printer } from "lucide-react";

/** Opens the browser's print dialog ("Salvar como PDF" lives there). */
export function PrintButton() {
  return (
    <button type="button" onClick={() => window.print()} className="no-print btn btn-ghost h-9 text-xs">
      <Printer className="size-3.5" /> Imprimir / PDF
    </button>
  );
}
