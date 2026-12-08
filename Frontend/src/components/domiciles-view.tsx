"use client";
import { useMemo, useState } from "react";
import type { InstitutionalDomicile } from "@backend/domain/institutional";

const groups = [
  { key: "PADRON", title: "Domicilio del inmueble", source: "Geotributos" },
  { key: "CATASTRO", title: "Domicilio catastral", source: "Catastro" },
  { key: "PERSONA_VINCULADA", title: "Domicilios de personas vinculadas", source: "Personas vinculadas" },
];

export function DomicilesView({
  padCod, domiciles, loading, error, onRetry,
}: {
  padCod: string;
  domiciles: InstitutionalDomicile[] | null;
  loading: boolean;
  error: string;
  onRetry: () => void;
}) {
  const [filter, setFilter] = useState("ALL");
  const knownTypes = groups.map(group => group.key);
  const visible = useMemo(() => (domiciles ?? []).filter(row => filter === "ALL" ||
    (filter === "OTRO" ? !knownTypes.includes(row.type) : row.type === filter)), [domiciles, filter]);
  const sourceCount = new Set((domiciles ?? []).map(row => row.type)).size;
  return (
    <section className="panel domiciles-view" aria-labelledby="domiciles-heading">
      <div className="panel-head">
        <div>
          <h2 id="domiciles-heading">Domicilios asociados al padrón</h2>
          <p className="muted">Se conservan todos los registros y se identifican por su fuente.</p>
        </div>
        <span className="badge">Solo lectura</span>
      </div>
      <div className="domiciles-summary" aria-live="polite">
        <div><strong>{loading ? "…" : visible.length}</strong><span>Registros</span></div>
        <div><strong>{loading ? "…" : sourceCount}</strong><span>Fuentes</span></div>
        <span className="muted">PadCod {padCod}</span>
      </div>
      <label className="domiciles-filter">
        Mostrar fuente
        <select value={filter} onChange={event => setFilter(event.target.value)}>
          <option value="ALL">Todas</option>
          {groups.map(group => <option key={group.key} value={group.key}>{group.source}</option>)}
          {domiciles?.some(row => !groups.some(group => group.key === row.type)) && <option value="OTRO">Otros orígenes</option>}
        </select>
      </label>
      {loading && <p role="status" className="notice">Cargando domicilios…</p>}
      {!loading && error && <div className="notice" role="alert"><p>{error}</p><button className="btn" onClick={onRetry}>Reintentar</button></div>}
      {!loading && !error && domiciles && domiciles.length === 0 && <p className="empty">No hay domicilios registrados para este padrón.</p>}
      {!loading && !error && domiciles && domiciles.length > 0 && visible.length === 0 && <p className="empty">No hay domicilios para la fuente seleccionada.</p>}
      {!loading && !error && visible.length > 0 && groups
        .filter(group => filter === "ALL" || filter === group.key)
        .map(group => {
          const rows = visible.filter(row => row.type === group.key);
          if (!rows.length) return null;
          return (
            <section className="domicile-group" key={group.key}>
              <div className="domicile-group-heading"><h3>{group.title}</h3><span>{rows.length}</span></div>
              <div className="domicile-grid">
                {rows.map((row, index) => (
                  <article className="domicile-card" key={`${row.type}-${row.origin ?? ""}-${index}`}>
                    <div className="domicile-card-top">
                      <span className={`domicile-source domicile-${group.key.toLowerCase()}`}>{row.origin || group.source}</span>
                      {row.type === "PERSONA_VINCULADA" && <span className="badge">Persona vinculada</span>}
                    </div>
                    {row.personName && <p className="domicile-person">{row.personName}</p>}
                    {row.relationship && <p className="muted domicile-relationship">Vínculo: {row.relationship}</p>}
                    <p className="domicile-address">{row.address || "Domicilio no informado"}</p>
                    {(row.locality || row.department) && <p className="muted">{[row.locality, row.department].filter(Boolean).join(" · ")}</p>}
                  </article>
                ))}
              </div>
            </section>
          );
        })}
      {!loading && !error && visible.some(row => !knownTypes.includes(row.type)) && (
        <section className="domicile-group">
          <div className="domicile-group-heading"><h3>Otros orígenes</h3><span>{visible.filter(row => !knownTypes.includes(row.type)).length}</span></div>
          <div className="domicile-grid">{visible.filter(row => !knownTypes.includes(row.type)).map((row, index) => <article className="domicile-card" key={`${row.type}-${index}`}>
            <div className="domicile-card-top"><span className="domicile-source">{row.origin || row.source || row.type}</span></div>
            {row.personName && <p className="domicile-person">{row.personName}</p>}
            {row.relationship && <p className="muted domicile-relationship">Vínculo: {row.relationship}</p>}
            <p className="domicile-address">{row.address || "Domicilio no informado"}</p>
            {(row.locality || row.department) && <p className="muted">{[row.locality, row.department].filter(Boolean).join(" · ")}</p>}
          </article>)}</div>
        </section>
      )}
      <p className="domiciles-note">Las direcciones repetidas se muestran porque pueden provenir de registros distintos. Ninguna se selecciona como domicilio legal de notificación.</p>
    </section>
  );
}
