// Release information read from the root package.json ("version" and the "researchHub" block)
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const here = path.dirname(fileURLToPath(import.meta.url));
function readPackage() {
  // backend/package.json is the fallback when only the backend folder is deployed
  for (const file of [path.join(here, '..', '..', 'package.json'), path.join(here, '..', 'package.json')]) {
    try {
      const pkg = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (pkg.version) return pkg;
    } catch { /* try the next file */ }
  }
  return {};
}
const pkg = readPackage();
const info = pkg.researchHub || {};
const validDate = (d) => (d && !isNaN(new Date(d)) ? d : null);

export const APP_VERSION = Object.freeze({
  appName: info.appName || 'Research Hub',
  version: pkg.version || 'unknown',
  releaseName: info.releaseName || null,
  releasedAt: validDate(info.releasedAt),
  releaseNotes: Array.isArray(info.releaseNotes) ? info.releaseNotes.map(String).slice(0, 20) : [],
});

// Public environment label only; no paths, hosts or configuration values
export const environmentName = () => (process.env.NODE_ENV === 'production' ? 'Production' : 'Development');
