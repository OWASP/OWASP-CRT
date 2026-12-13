const KEY = 'crt_recent_certs';
const MAX_ENTRIES = 10;

const isValidEntry = (e) =>
  e && typeof e === 'object' && /^\d+$/.test(String(e.id)) && typeof e.user === 'string';

export const getRecentCerts = () => {
  try {
    const list = JSON.parse(localStorage.getItem(KEY) || '[]');
    return Array.isArray(list) ? list.filter(isValidEntry) : [];
  } catch {
    return [];
  }
};

const write = (list) => {
  try {
    localStorage.setItem(KEY, JSON.stringify(list));
  } catch {
    // Storage unavailable or full; the feature is a convenience only.
  }
};

// Stores only public, non-sensitive fields, most recent first, one entry per ID.
export const saveRecentCert = (cert) => {
  if (!cert || !/^\d+$/.test(String(cert.id)) || typeof cert.user !== 'string') return;
  const id = String(cert.id);
  const entry = {
    id,
    user: cert.user.slice(0, 39),
    tier: cert.tier ?? null,
    lastIssued: Number(cert.last_issued) || 0,
    savedAt: Date.now(),
  };
  write([entry, ...getRecentCerts().filter((e) => String(e.id) !== id)].slice(0, MAX_ENTRIES));
};

export const removeRecentCert = (id) => {
  write(getRecentCerts().filter((e) => String(e.id) !== String(id)));
};
