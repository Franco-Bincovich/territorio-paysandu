export const clientErrorKinds = [
  "network", "invalid-response", "render", "script", "rejection", "image", "document",
] as const;

export type ClientErrorKind = typeof clientErrorKinds[number];

export const requestReferencePattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export const renderReferencePattern = /^[a-zA-Z0-9_-]{1,64}$/;
export const buildAssetPattern = /^[a-zA-Z0-9_.-]{1,96}\.[cm]?js$/;

export type ClientErrorEvent = {
  reference: string;
  kind: ClientErrorKind;
  digest?: string;
  asset?: string;
  line?: number;
  column?: number;
};
