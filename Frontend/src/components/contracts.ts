import type { InstitutionalDomicile, InstitutionalParcel, InstitutionalPerson, InstitutionalRef, SurveyInformation } from "@backend/domain/institutional";
import type { NotificationLotCapabilities } from "@backend/domain/notification-lots";
import type { Role } from "../../../shared/permissions";
import type { ModuleAccess } from "../../../shared/module-access";
import { requestReferencePattern } from "../../../shared/client-errors";
import { recordClientFailure, reportClientFailure } from "./client-error-reporting";
export type { PersonCandidate } from "@backend/domain/institutional";
export type Session = {
  user: { id: string; username: string; role?: Role; provider?: "mariadb" } | null;
  mustChangePassword: boolean;
  synthetic: boolean;
  institutional?: boolean;
  access?: ModuleAccess;
  notificationLots?: NotificationLotCapabilities;
};
export type ParcelRef = { locality: string; parcel: string; address: string;
  padCod?: string; source?: string; matchedPeople?: InstitutionalRef["matchedPeople"] };
export type Person = {
  localPersonId?: string;
  name: string;
  documentType: "CI" | "RUT" | "Otros";
  document: string;
  relationship: string;
  relationshipOtherDetail?: string | null;
  phones: string[];
  phoneTypes?: ("Fijo" | "Celular")[];
  emails: string[];
};
export type Contact = Person & { id: string };
export type ParcelImage = {
  provider?: 'sftp' | 'filesystem';
  mediaType?: string;
  unavailableCode?:string;
  kind: "historical" | "survey";
  url?: string | null;
  source: string;
  historicalYear?: number;
  metadata?: Record<string, string>;
  unavailableReason?: string;
};
export const isInstitutionalImage = (image: ParcelImage) => image.provider === 'sftp' || image.provider === 'filesystem';
export type Parcel = ParcelRef & {
  padPh?: InstitutionalParcel["padPh"];
  survey?: SurveyInformation;
  fields?: Record<string, string>;
  provenance?: string;
  originalLandArea?: number | null;
  originalBuiltArea?: number | null;
  detectedBuiltArea?: number | null;
  contacts: Contact[];
  images: ParcelImage[];
  readOnly?: boolean;
  consultationsRead?: boolean;
  institutionalPeople?: InstitutionalPerson[];
  domiciles?: InstitutionalDomicile[];
};
export type Consultation = {
  padCod?: string;
  address?: Record<string,string> | null;
  creatorUsername?: string;
  isHistorical?: boolean;
  historyPagination?: {pageSize:number;nextBeforeVersion:string|null};
  history?: {version:number;operation:string;by:string;byUsername?:string;at:string;before:unknown;after:unknown}[];
  id: string;
  locality: string;
  parcel: string;
  type: string;
  description: string;
  person: Person;
  creatorUserId: string;
  canEdit?: boolean;
  createdAt: string;
  version: number;
};
export type ConsultationPage = {
  items: Consultation[];
  total: number;
  page: number;
  pageSize: number;
};
export class RequestError extends Error {
  constructor(
    message: string,
    public status: number,
    public code?: string,
  ) {
    super(message);
  }
}
export async function reportableFetch(url: string, init?: RequestInit): Promise<Response> {
  try { return await fetch(url, init); }
  catch (error) {
    if (init?.signal?.aborted || (error instanceof Error && error.name === "AbortError")) throw error;
    throw reportClientFailure("network", "No se pudo conectar con la plataforma. Intentá nuevamente.");
  }
}

export async function responseError(
  response: Response,
  fallback: string,
  { report = true, signal }: { report?: boolean; signal?: AbortSignal | null } = {},
) {
  const data = await response.json().catch(() => null);
  if (signal?.aborted) throw new DOMException("Request superseded", "AbortError");
  const message = typeof data?.error === "string" ? data.error :
    typeof data?.error?.message === "string" ? data.error.message : fallback;
  const reference = response.headers.get("X-Request-ID");
  if (report && !(reference && requestReferencePattern.test(reference))) recordClientFailure("invalid-response");
  return new RequestError(message, response.status, typeof data?.error?.code === "string" ? data.error.code : undefined);
}

export async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await reportableFetch(url, {
    credentials: "same-origin",
    cache: "no-store",
    ...init,
    headers: { "Content-Type": "application/json", ...init?.headers },
  });
  if (init?.signal?.aborted)
    throw new DOMException("Request superseded", "AbortError");
  if (
    response.status === 401 &&
    !url.startsWith("/api/auth/") &&
    url !== "/api/session" &&
    typeof window !== "undefined"
  )
    window.dispatchEvent(new Event("territory-session-expired"));
  if (!response.ok)
    throw await responseError(response, "No se pudo completar la operación. Intentá nuevamente.", {
      report: !(response.status === 401 && url === "/api/session"), signal: init?.signal,
    });
  try { return await response.json() as T; }
  catch {
    if (init?.signal?.aborted) throw new DOMException("Request superseded", "AbortError");
    throw reportClientFailure("invalid-response", "La plataforma devolvió una respuesta incompleta. Intentá nuevamente.");
  }
}
