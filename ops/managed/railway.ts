// Copy to a dedicated operator project. Replace the sample image digest.
// No public domain, automatic image update or secrets in source. See HOSTING.md.
import { defineRailway, image, project, service } from 'railway/iac';

export const partial = 'vaultcms-private';
export default defineRailway(() => {
  const editor = service('vaultcms-private', {
    source: image('ghcr.io/example/vaultcms@sha256:0000000000000000000000000000000000000000000000000000000000000000'),
    replicas: 1,
    env: {
      NODE_ENV: 'production',
      MANAGED_HOST: 'railway',
      INSTALL_PROFILE: 'cloud',
      STORAGE_DRIVER: 'disabled',
      HOST: '::',
      PORT: '3001',
      INTERNAL_PORT: '3002',
      TRUST_PROXY_HOPS: '1',
    },
  });
  return project('vaultcms', {
    resources: [editor],
    // Leave runtime credentials and optional integrations in the service.
    variables: {ignore: [
      'APP_ORIGIN', 'PUBLIC_ORIGIN', 'MONGODB_URI', 'MONGODB_DATABASE',
      'SESSION_SECRET', 'MFA_KEY', 'ADMIN_INGRESS_KEY', 'PUBLIC_INGRESS_KEY',
      'R2_*', 'S3_*', 'CF_*', 'GH_SYNC_*', 'CLAMD_*', 'RAILWAY_*',
    ]},
  });
});
