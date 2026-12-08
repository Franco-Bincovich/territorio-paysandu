import { eligibleParcelSql } from './eligibility';
import type { SurveyInformation, InstitutionalRef, PersonCandidate, PersonSearchResult, InstitutionalDomicile } from "../../domain/institutional";
import { HttpError } from "../security";
import { institutionalRead, type InstitutionalRead, type Reader } from "./pool";
import { mapInstitutionalParcel, parcelRef, text } from "./mapping";
import { municipalCode, nameSearchInput } from "../../../shared/search-input";

const columns = `p.PadCod, p.PADRON, p.LOCALIDAD, p.DEPARTAMENTO, p.PadTipo, p.PadEstado,
 p.PadPH, p.DOMICILIO_INMUEBLE, p.PadAreaTot, p.PadSupEdif, p.AREA_PREDIO_CATASTRO,
 p.AREA_EDIFICADA_CATASTRO, p.ESTADO_CRUCE_CATASTRO, p.PadBlock, p.PadApto,
 p.PadManCod, p.PadZonCod, p.CALLE, p.PadNPuerta`;
const surveyColumns = `n.PadCod AS surveyPadCod,
 CAST(n.FECHA_RELEVAMIENTO AS CHAR) AS surveyDate,
 CAST(n.SUP_DETECTADA_M2 AS CHAR) AS detectedArea,
 CAST(n.DIFERENCIA_CALCULADA_M2 AS CHAR) AS difference,
 n.ESTADO_RELEVAMIENTO AS surveyState`;
const validation = () => new HttpError(400, "VALIDATION", "Revisá los datos de búsqueda.");
const limit = () => new HttpError(422, "RESULT_LIMIT", "La búsqueda supera el límite. Usá datos más específicos.");
export function normalizeLocality(value: string) {
  const s = value.normalize("NFD").replace(/\p{M}/gu, "").trim().toUpperCase();
  if (!s || s.length > 100 || /[\x00-\x1f]/.test(s)) throw validation();
  return s;
}
function parcelNumber(value: string) { if (!/^\d{1,20}$/.test(value)) throw validation(); return value; }
function identifier(value: string) { if (!/^\d{1,30}$/.test(value)) throw validation(); return value; }
export function personPredicate(kind: string, value: string) {
  if (kind === "name") {
    const normalized = normalizePersonName(value);
    return { sql: "TRIM(REGEXP_REPLACE(UPPER(REGEXP_REPLACE(v.NOMBRE_CP, ?, ' ')), ?, ' ')) COLLATE utf8mb4_unicode_ci = ? COLLATE utf8mb4_unicode_ci",
      params: ["\\p{P}", "\\s+", normalized] };
  }
  if (!["ci", "rut"].includes(kind)) throw validation();
  if (!(kind === "ci" ? /^\d{7,8}$/ : /^\d{12}$/).test(value))
    throw new HttpError(400, "VALIDATION", kind === "ci" ? "Ingresá una cédula de 7 u 8 dígitos." : "Ingresá un RUT de 12 dígitos.");
  return { sql: "v.TIPO_DOCUMENTO = ? AND v.DOCUMENTO_NORMALIZADO = ?", params: [kind.toUpperCase(), value] };
}
export function normalizePersonName(value: string) {
  const normalized = value.normalize("NFKC").trim().replace(/ +/g, " ").toUpperCase();
  if (value.length > 200 || normalized.length < 2 || !/\p{L}/u.test(normalized) || nameSearchInput(value) !== value)
    throw new HttpError(400, "VALIDATION", "Ingresá el nombre completo usando letras y espacios.");
  return normalized;
}
function bounded<T>(rows: T[], max: number) { if (rows.length > max) throw limit(); return rows; }

export class InstitutionalRepository {
  async imageParcel(padCod:string) {
    if(!/^[1-9]\d{0,18}$/.test(padCod)||BigInt(padCod)>9223372036854775807n)throw validation();
    return this.read(async r=>{
      const rows=await r.query(`SELECT p.PadCod,p.PADRON,p.LOCALIDAD FROM AGM_CIU_PADRONES p WHERE p.PadCod = ? AND ${eligibleParcelSql} LIMIT 2`,[padCod]);
      if(rows.length!==1)throw new HttpError(rows.length?409:404,'NOT_FOUND','Padrón no encontrado.');
      return {padCod:String(rows[0].PadCod),locality:String(rows[0].LOCALIDAD),parcel:String(rows[0].PADRON)};
    });
  }
  constructor(private read: InstitutionalRead = institutionalRead) {}
  async localities() {
    return this.read(async r => {
      const rows = await r.query(`SELECT DISTINCT TRIM(p.LOCALIDAD) AS locality FROM AGM_CIU_PADRONES p
        WHERE NULLIF(TRIM(p.LOCALIDAD), '') IS NOT NULL ORDER BY locality`);
      return rows.map(row => String(row.locality));
    });
  }
  async searchParcel(locality: string, parcel: string) {
    const params = [normalizeLocality(locality), parcelNumber(parcel)];
    return this.read(async r => bounded(await r.query(`SELECT p.PadCod, p.PADRON, p.LOCALIDAD, p.DOMICILIO_INMUEBLE
      FROM AGM_CIU_PADRONES p
      WHERE ${eligibleParcelSql} AND p.LOCALIDAD = ? AND p.PADRON = ? ORDER BY p.PadCod LIMIT 51`, params), 50).map(parcelRef));
  }
  async searchPadCod(value: string) {
    const code = municipalCode(value);
    if (code === null) throw new HttpError(400, "VALIDATION", "Ingresá un código municipal entre 1 y 2147483647.");
    return this.read(async r => (await r.query(`SELECT p.PadCod, p.PADRON, p.LOCALIDAD, p.DOMICILIO_INMUEBLE
      FROM AGM_CIU_PADRONES p WHERE p.PadCod = ? AND ${eligibleParcelSql}`, [code])).map(parcelRef));
  }
  async searchPerson(kind: string, value: string, selectedPersonId?: string): Promise<PersonSearchResult> {
    const predicate = personPredicate(kind, value);
    if (selectedPersonId !== undefined) identifier(selectedPersonId);
    // The normalized-name predicate has no index. Evaluate it on links before
    // looking up eligible parcels. Document searches can use their own index.
    const source = kind === "name"
      ? "AGM_CIU_VINCULOS v STRAIGHT_JOIN AGM_CIU_PADRONES p ON p.PadCod = v.PadCod"
      : "AGM_CIU_PADRONES p JOIN AGM_CIU_VINCULOS v ON v.PadCod = p.PadCod";
    return this.read(async r => {
      const rows = bounded(await r.query(`SELECT DISTINCT p.PadCod, p.PADRON, p.LOCALIDAD, p.DOMICILIO_INMUEBLE,
        v.ID_PERSONA_CP, v.ConCod, v.RelCod, v.RelNom, v.PRIORIDAD_VINCULO,
        v.NOMBRE_CP, v.TIPO_DOCUMENTO, v.DOCUMENTO_NORMALIZADO
        FROM ${source}
        WHERE ${eligibleParcelSql} AND ${predicate.sql} ORDER BY p.PadCod, v.ID_PERSONA_CP, v.ConCod LIMIT 501`, predicate.params), 500);
      const people = new Map<string, { candidate: PersonCandidate; parcels: Map<string, InstitutionalRef> }>();
      let unidentifiedMatches = 0;
      for (const row of rows) {
        const personId = text(row.ID_PERSONA_CP), id = text(row.PadCod);
        if (!personId || !id) { unidentifiedMatches++; continue; }
        let person = people.get(personId);
        if (!person) {
          person = { candidate: { personId, name: text(row.NOMBRE_CP) ?? "Nombre no informado",
            documentType: text(row.TIPO_DOCUMENTO), document: text(row.DOCUMENTO_NORMALIZADO), parcelCount: 0 }, parcels: new Map() };
          people.set(personId, person);
        }
        if (!person.parcels.has(id)) person.parcels.set(id, { ...parcelRef(row), matchedPeople: [{ ...person.candidate, links: [] }] });
        const links = person.parcels.get(id)!.matchedPeople![0].links!;
        const priority = row.PRIORIDAD_VINCULO == null ? null : Number(row.PRIORIDAD_VINCULO);
        const link = { conCod: text(row.ConCod), relCod: text(row.RelCod), relationship: text(row.RelNom) ?? "Vínculo no informado", priority };
        if (!links.some(l => JSON.stringify(l) === JSON.stringify(link))) links.push(link);
      }
      for (const person of people.values()) {
        person.candidate.parcelCount = person.parcels.size;
        for (const parcel of person.parcels.values()) parcel.matchedPeople![0].links!.sort((a, b) => (a.priority ?? Infinity) - (b.priority ?? Infinity));
      }
      const candidates = bounded([...people.values()].map(p => p.candidate), 50);
      if (selectedPersonId !== undefined && !people.has(selectedPersonId))
        throw new HttpError(400, "INVALID_PERSON_SELECTION", "La persona seleccionada no coincide con la búsqueda.");
      const selected = selectedPersonId ?? (candidates.length === 1 ? candidates[0].personId : null);
      return { results: selected ? bounded([...people.get(selected)!.parcels.values()], 50) : [],
        people: candidates, requiresDisambiguation: candidates.length > 1 && !selected,
        selectedPersonId: selected, unidentifiedMatches };
    });
  }
  async getParcel(locality: string, parcel: string, padCod?: string) {
    const params = [normalizeLocality(locality), parcelNumber(parcel)];
    if (padCod !== undefined) params.push(identifier(padCod));
    const filter = `WHERE ${eligibleParcelSql} AND p.LOCALIDAD = ? AND p.PADRON = ?${padCod !== undefined ? " AND p.PadCod = ?" : ""}
      ORDER BY p.PadCod LIMIT 2`;
    const parcelRow = (rows: Record<string, any>[]) => {
      if (!rows.length) throw new HttpError(404, "NOT_FOUND", "Padrón no encontrado.");
      if (rows.length > 1) throw new HttpError(409, "AMBIGUOUS_PARCEL", "Seleccioná el padrón por su identificador institucional.");
      return rows[0];
    };
    let combinedReadFailed = false;
    try {
      return await this.read(async r => {
        const rows = await r.query(`SELECT ${columns}, ${surveyColumns} FROM AGM_CIU_PADRONES p
          LEFT JOIN AGM_LOTES_NOTIFICACION n ON n.PadCod = p.PadCod ${filter}`, params).catch(error => {
          combinedReadFailed = true;
          throw error;
        });
        const row = parcelRow(rows);
        return this.details(r, row, mapSurvey(row));
      });
    } catch (error) {
      if (!combinedReadFailed) throw error;
      console.warn("institutional_survey_read_unavailable");
      // A timeout can close the connection. Recover Catastro in a new read-only transaction.
      return this.read(async r => {
        const rows = await r.query(`SELECT ${columns} FROM AGM_CIU_PADRONES p ${filter}`, params);
        return this.details(r, parcelRow(rows), { status: "unavailable" });
      });
    }
  }
  private async details(r: Reader, parcel: Record<string, any>, survey: SurveyInformation) {
    const links = bounded(await r.query(`SELECT PadCod, ConCod, RelCod, RelNom, PRIORIDAD_VINCULO, ES_PRIORIZADO,
      ID_PERSONA_CP, NOMBRE_CP, DOCUMENTO_ORIGINAL, DOCUMENTO_NORMALIZADO, TIPO_DOCUMENTO,
      DOCUMENTO_VALIDO, ESTADO_DOCUMENTO, PRIORIDAD_CONTACTO, ES_CONTACTO_PRIORIZADO
      FROM AGM_CIU_VINCULOS WHERE PadCod = ?
      ORDER BY PRIORIDAD_VINCULO IS NULL, PRIORIDAD_VINCULO, ConCod LIMIT 501`, [String(parcel.PadCod)]), 500);
    const ids = [...new Set(links.map(v => text(v.ID_PERSONA_CP)).filter((id): id is string => id !== null))];
    const media = ids.length ? bounded(await r.query(`SELECT ID_CONTACTO, ID_PERSONA_CP, TIPO_MEDIO, VALOR_CONTACTO
      FROM AGM_CIU_CONTACTOS WHERE ID_PERSONA_CP IN (${ids.map(() => "?").join(",")})
      ORDER BY ID_PERSONA_CP, TIPO_MEDIO, ID_CONTACTO LIMIT 10001`, ids), 10000) : [];
    return { ...mapInstitutionalParcel(parcel, links, media), survey };
  }
  async getDomiciles(locality: string, parcel: string, padCod: string): Promise<InstitutionalDomicile[]> {
    const code = identifier(padCod);
    const localityKey = normalizeLocality(locality);
    const parcelKey = parcelNumber(parcel);
    return this.read(async r => {
      const matches = await r.query(`SELECT p.PadCod, p.PADRON, p.LOCALIDAD
        FROM AGM_CIU_PADRONES p WHERE p.PadCod = ? AND ${eligibleParcelSql} LIMIT 2`, [code]);
      if (!matches.length) throw new HttpError(404, "NOT_FOUND", "Padrón no encontrado.");
      if (matches.length > 1 || normalizeLocality(String(matches[0].LOCALIDAD)) !== localityKey || String(matches[0].PADRON) !== parcelKey)
        throw new HttpError(404, "NOT_FOUND", "Padrón no encontrado.");
      const rows = bounded(await r.query(`SELECT PADCOD, NUMERO_PADRON, TIPO_REGISTRO, FUENTE_DATOS,
        ORIGEN_REGISTRO, NOMBRE_PERSONA, TIPO_VINCULO, DOMICILIO_COMPLETO, CALLE, NUMERO,
        LOCALIDAD_DOMICILIO, DEPARTAMENTO
        FROM TRABAJO_DATOS.V_AGM_CIU_PADRON_DOMICILIOS
        WHERE PADCOD = ?
        ORDER BY TIPO_REGISTRO, ORIGEN_REGISTRO, NOMBRE_PERSONA, DOMICILIO_COMPLETO, CALLE, NUMERO LIMIT 1001`, [code]), 1000);
      return rows.map(row => {
        const get = (field: string) => row[field] === null || row[field] === undefined ? null : String(row[field]);
        const street = get("CALLE"), number = get("NUMERO");
        const address = get("DOMICILIO_COMPLETO") ?? ([street, number].filter(Boolean).join(", ") || null);
        return {
          padCod: String(row.PADCOD), parcel: String(row.NUMERO_PADRON ?? parcelKey),
          type: String(row.TIPO_REGISTRO ?? "OTRO"), source: get("FUENTE_DATOS"), origin: get("ORIGEN_REGISTRO"),
          personName: get("NOMBRE_PERSONA"), relationship: get("TIPO_VINCULO"), address,
          street, number, locality: get("LOCALIDAD_DOMICILIO"), department: get("DEPARTAMENTO"),
        };
      });
    });
  }
}

function mapSurvey(row: Record<string, any>): SurveyInformation {
  if (row.surveyPadCod == null) return { status: "absent" };
  try {
    const decimal = (value: unknown): string | null => {
      if (value == null) return null;
      if (typeof value !== "string" || !/^-?\d{1,13}\.\d{2}$/.test(value)) throw new Error("Invalid survey decimal");
      return value;
    };
    const date = row.surveyDate == null ? null : String(row.surveyDate);
    if (date !== null && !/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error("Invalid survey date");
    const state = row.surveyState == null ? null : String(row.surveyState);
    if (state !== null && !["SIN_RELEVAR", "RELEVADO_CON_DIFERENCIA", "RELEVADO_DIFERENCIA_NEGATIVA", "RELEVADO_SIN_DIFERENCIA", "PENDIENTE_VALIDACION"].includes(state)) {
      console.warn("institutional_survey_unknown_state");
    }
    return { status: "available", date, detectedArea: decimal(row.detectedArea), difference: decimal(row.difference), state };
  } catch {
    console.warn("institutional_survey_read_unavailable");
    return { status: "unavailable" };
  }
}
