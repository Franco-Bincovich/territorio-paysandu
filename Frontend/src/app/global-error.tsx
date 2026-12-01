"use client";

import { useEffect, useRef } from "react";
import { reportRenderError } from "../components/client-error-reporting";

export default function GlobalError({ error, reset }: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const seen = useRef<Error | null>(null);
  useEffect(() => {
    if (seen.current === error) return;
    seen.current = error;
    reportRenderError(error);
  }, [error]);

  return <html lang="es-UY">
    <body>
      <main>
        <h1>No se pudo cargar Territorio Paysandú</h1>
        <p role="alert">Volvé a intentar. Si el problema continúa, contactá al responsable técnico.</p>
        <button type="button" onClick={reset}>Volver a intentar</button>
      </main>
    </body>
  </html>;
}
