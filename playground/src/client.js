import { createClient } from '../../packages/web/client.js';
export * from '../../packages/web/client.js';
export async function loadClient() {
  const { dispatch } = await import('../engine.js');
  return createClient(dispatch);
}
