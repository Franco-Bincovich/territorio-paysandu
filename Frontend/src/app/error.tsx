"use client";
import { useEffect, useRef } from "react";
import { reportRenderError } from "../components/client-error-reporting";

export default function ErrorPage({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const reported = useRef<Error | null>(null);
  useEffect(() => {
    if (reported.current === error) return;
    reported.current = error;
    reportRenderError(error);
  }, [error]);
  return (
    <main className="auth-wrap">
      <section className="panel auth-card" role="alert">
        <p className="eyebrow">Territorio Paysandú</p>
        <h1>No se pudo mostrar la pantalla</h1>
        <p className="muted">
          Intentá cargarla nuevamente. Si el problema continúa, contactá al
          responsable técnico.
        </p>
        <button className="btn primary" onClick={reset}>
          Volver a intentar
        </button>
        <a className="btn" href="/">
          Volver al inicio
        </a>
      </section>
    </main>
  );
}
