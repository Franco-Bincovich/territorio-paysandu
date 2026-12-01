import {passwordIssues,passwordPolicyMessage} from '../../../shared/password-policy';
import {validUsername,emailKey,validEmail,normalizeCi,validPersonName,USERNAME_MAX_LENGTH} from '../../../shared/user-profile';
import {parseRole,type Role} from '../authorization';
import {HttpError} from '../security';
import {uuid} from '../consultations/model';
export type AdminUser={id:string;username:string;role:Role;enabled:boolean;mustChangePassword:boolean;revision:number;deletedAt?:string|null;firstName?:string|null;lastName?:string|null;email?:string|null;ci?:string|null};
export type ListQuery={page:number;pageSize:number;q:string;role?:Role;enabled?:boolean;deleted?:boolean};
export type CreateInput={username:string;role:Role;reason:string;temporalPassword:string;confirmPassword:string;firstName:string;lastName:string;email:string;ci:string|null};
export type PatchInput={expectedRevision:number;reason:string;username?:string;role?:Role;firstName?:string;lastName?:string;email?:string;ci?:string|null};
export const invalid=()=>new HttpError(400,'VALIDATION','Revisá los datos ingresados.');
export function object(value:unknown,allowed:string[]):Record<string,unknown>{if(!value||typeof value!=='object'||Array.isArray(value))throw invalid();const v=value as Record<string,unknown>;if(Object.keys(v).some(k=>!allowed.includes(k)))throw invalid();return v;}
export function username(value: unknown, maxLength = USERNAME_MAX_LENGTH) {
  if (typeof value !== 'string' || !validUsername(value, maxLength))
    throw new HttpError(400, 'USERNAME_INVALID', `Ingresá un nombre de usuario válido de hasta ${maxLength} caracteres.`);
  return value.normalize('NFKC').trim();
}
function role(value:unknown):Role{try{return parseRole(value);}catch{throw invalid();}}
function revision(value:unknown){if(typeof value!=='number'||!Number.isSafeInteger(value)||value<1)throw invalid();return value;}
function profileText(value: unknown, field: 'firstName' | 'lastName') {
  if (typeof value !== 'string' || !validPersonName(value.trim()))
    throw new HttpError(400, 'NAME_INVALID', `Ingresá un ${field === 'firstName' ? 'nombre' : 'apellido'} válido.`);
  return value.trim();
}
function profile(v: Record<string, unknown>, partial = false) {
  const out: { firstName?: string; lastName?: string; email?: string; ci?: string | null } = {};
  for (const field of ['firstName', 'lastName'] as const) {
    if (!partial || Object.hasOwn(v, field)) out[field] = profileText(v[field], field);
  }
  if (!partial || Object.hasOwn(v, 'email')) {
    if (typeof v.email !== 'string' || !validEmail(emailKey(v.email)))
      throw new HttpError(400, 'EMAIL_INVALID', 'Ingresá una dirección de correo electrónico válida.');
    out.email = emailKey(v.email);
  }
  if (Object.hasOwn(v, 'ci')) {
    try {
      if (v.ci !== null && typeof v.ci !== 'string') throw invalid();
      out.ci = v.ci === null ? null : normalizeCi(v.ci);
    } catch {
      throw new HttpError(400, 'CI_INVALID', 'La cédula de identidad debe tener 7 u 8 dígitos.');
    }
  } else if (!partial) out.ci = null;
  return out;
}
function temporaryInput(v:Record<string,unknown>){if(typeof v.temporalPassword!=='string'||typeof v.confirmPassword!=='string')throw invalid();const issues=passwordIssues(v.temporalPassword,v.confirmPassword);if(issues.length)throw new HttpError(400,issues[0],passwordPolicyMessage(issues[0]));return {temporalPassword:v.temporalPassword,confirmPassword:v.confirmPassword};}
export function createInput(value:unknown):CreateInput{const v=object(value,['username','role','reason','temporalPassword','confirmPassword','firstName','lastName','email','ci']);return {username:username(v.username),role:role(v.role),reason:'Creación de usuario',...temporaryInput(v),...profile(v)} as CreateInput;}
export function patchInput(value: unknown): PatchInput {
  const fields = ['username', 'role', 'firstName', 'lastName', 'email', 'ci'];
  const v = object(value, ['expectedRevision', 'reason', ...fields]);
  if (!fields.some(key => Object.hasOwn(v, key))) throw invalid();
  return {
    expectedRevision: revision(v.expectedRevision),
    reason: 'Actualización de usuario',
    ...profile(v, true),
    ...(Object.hasOwn(v, 'username') ? { username: username(v.username, 100) } : {}),
    ...(Object.hasOwn(v, 'role') ? { role: role(v.role) } : {}),
  };
}
export function resetInput(value:unknown){const v=object(value,['expectedRevision','reason','temporalPassword','confirmPassword']);return {expectedRevision:revision(v.expectedRevision),reason:'Restablecimiento de contraseña',...temporaryInput(v)};}
export function listQuery(query:URLSearchParams):ListQuery{const allowed=['page','pageSize','q','role','enabled','deleted'];for(const key of query.keys())if(!allowed.includes(key)||query.getAll(key).length!==1)throw invalid();const number=(key:string,d:number,max:number)=>{const raw=query.get(key);if(raw!==null&&!/^[1-9]\d*$/.test(raw))throw invalid();const n=raw===null?d:Number(raw);if(!Number.isSafeInteger(n)||n>max)throw invalid();return n;};const page=number('page',1,100001),pageSize=number('pageSize',20,50),q=query.get('q')??'';if((page-1)*pageSize>100000||q.length>100||/[\x00-\x1f\x7f]/.test(q))throw invalid();for(const k of ['enabled','deleted'])if(query.has(k)&&!['true','false'].includes(query.get(k)!))throw invalid();return {page,pageSize,q,deleted:query.get('deleted')==='true',...(query.has('role')?{role:role(query.get('role'))}:{}),...(query.has('enabled')?{enabled:query.get('enabled')==='true'}:{})};}
export function userDto(u:AdminUser):AdminUser{return {id:u.id,username:u.username,role:parseRole(u.role),enabled:u.enabled,mustChangePassword:u.mustChangePassword,revision:u.revision,deletedAt:u.deletedAt??null,firstName:u.firstName??null,lastName:u.lastName??null,email:u.email??null,ci:u.ci??null};}
export const userId=uuid;
