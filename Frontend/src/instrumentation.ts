import type { Instrumentation } from 'next';

export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    const { startImageServices } = await import('@backend/server/sftp-images/runtime');
    startImageServices(); // Starts work in background; never awaits a remote SFTP scan.
  }
}

export const onRequestError: Instrumentation.onRequestError = async error => {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    const { recordServerRenderError } = await import('@backend/server/observability');
    recordServerRenderError(error);
  }
};
