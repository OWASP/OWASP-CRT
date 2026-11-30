import { APP_CONFIG } from "../config";

const SALT_BYTE_LENGTH = 16;

const normalizeName = (name) =>
  String(name || "").trim().replace(/\s+/g, " ");

const toBase64Url = (bytes) => {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};

const fromBase64Url = (str) => {
  const base64 = String(str).replace(/-/g, "+").replace(/_/g, "/");
  const padded = base64 + "=".repeat((4 - (base64.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
};

// Base36 (0-9A-Z) with a leading 0x01 sentinel byte to preserve leading zero bytes
const bytesToBase36 = (bytes) => {
  let value = 1n;
  for (let i = 0; i < bytes.length; i++) {
    value = (value << 8n) | BigInt(bytes[i]);
  }
  return value.toString(36).toUpperCase();
};

const base36ToBytes = (str) => {
  const clean = String(str || "").trim().toUpperCase();
  if (!clean || !/^[0-9A-Z]+$/.test(clean)) return null;

  let value = 0n;
  for (let i = 0; i < clean.length; i++) {
    const code = clean.charCodeAt(i);
    const digit = code >= 48 && code <= 57 ? code - 48 : code - 55;
    value = value * 36n + BigInt(digit);
  }

  if (value <= 1n) return null;

  const hex = value.toString(16);
  if (!hex.startsWith("1") || hex.length % 2 !== 1) return null;

  const payloadHex = hex.slice(1);
  const bytes = new Uint8Array(payloadHex.length / 2);
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = parseInt(payloadHex.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes;
};

export async function computeNameHash(userId, rawName, salt) {
  const normalized = normalizeName(rawName);
  const cleanSalt = String(salt || "").trim();
  const data = new TextEncoder().encode(`v1:${String(userId)}:${normalized}:${cleanSalt}`);
  const digest = await window.crypto.subtle.digest("SHA-256", data);
  return toBase64Url(new Uint8Array(digest));
}

export async function verifyNameCommitment(userId, rawName, salt, expectedHash) {
  const normalized = normalizeName(rawName);
  const cleanSalt = String(salt || "").trim();
  const cleanExpected = String(expectedHash || "").trim();
  if (!userId || !normalized || !cleanSalt || !cleanExpected) return false;

  try {
    const saltBytes = fromBase64Url(cleanSalt);
    if (saltBytes.length !== SALT_BYTE_LENGTH) return false;

    const computed = await computeNameHash(userId, normalized, cleanSalt);
    return computed === cleanExpected;
  } catch {
    return false;
  }
}

// Compact QR Alphanumeric format: [4 bytes uint32 id][nameBytes][16 bytes salt] -> Base36 (0-9A-Z)
export function encodeCertificateToken(userId, rawName, salt) {
  const cleanName = normalizeName(rawName);
  const cleanSalt = String(salt || "").trim();
  if (!/^\d+$/.test(String(userId)) || !cleanName || !cleanSalt) return "";

  try {
    const idBig = BigInt(userId);
    if (idBig < 0n || idBig > 0xffffffffn) return "";

    const nameBytes = new TextEncoder().encode(cleanName);
    const saltBytes = fromBase64Url(cleanSalt);
    if (
      nameBytes.length === 0 ||
      nameBytes.length > 255 ||
      saltBytes.length !== SALT_BYTE_LENGTH
    ) {
      return "";
    }

    const packed = new Uint8Array(4 + nameBytes.length + SALT_BYTE_LENGTH);
    new DataView(packed.buffer).setUint32(0, Number(idBig), false);
    packed.set(nameBytes, 4);
    packed.set(saltBytes, 4 + nameBytes.length);

    return bytesToBase36(packed);
  } catch {
    return "";
  }
}

export function decodeCertificateToken(token) {
  const cleanToken = String(token || "").trim();
  if (!cleanToken) return null;

  try {
    const bytes = base36ToBytes(cleanToken);
    if (!bytes || bytes.length < 4 + 1 + SALT_BYTE_LENGTH) return null;

    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const idNum = view.getUint32(0, false);

    const nameBytes = bytes.slice(4, bytes.length - SALT_BYTE_LENGTH);
    const saltBytes = bytes.slice(bytes.length - SALT_BYTE_LENGTH);

    const name = normalizeName(new TextDecoder("utf-8", { fatal: true }).decode(nameBytes));
    const sig = toBase64Url(saltBytes);
    if (!name || !sig) return null;

    return {
      id: String(idNum),
      name,
      sig,
    };
  } catch {
    return null;
  }
}

export function parseCertificateParamsFromSearch(
  search = window.location.search,
  pathname = window.location.pathname
) {
  // Compact QR path: /C/<BASE36> or /I/<ID>
  const pathMatch = String(pathname || "").match(/\/(c|i)\/([0-9a-z]+)\/?$/i);
  if (pathMatch) {
    const kind = pathMatch[1].toUpperCase();
    const rawValue = pathMatch[2];

    if (kind === "I") {
      if (/^\d+$/.test(rawValue)) {
        return { id: rawValue, name: "", sig: "", token: "", isTamperedToken: false, isQrPath: true };
      }
      return { id: null, name: "", sig: "", token: rawValue, isTamperedToken: true, isQrPath: true };
    }

    const decoded = decodeCertificateToken(rawValue);
    if (!decoded) {
      return { id: null, name: "", sig: "", token: rawValue, isTamperedToken: true, isQrPath: true };
    }
    return {
      id: decoded.id,
      name: decoded.name,
      sig: decoded.sig,
      token: rawValue,
      isTamperedToken: false,
      isQrPath: true,
    };
  }

  const params = new URLSearchParams(search);

  // Compact query token: ?c=<BASE36>
  const rawToken = (params.get("c") || "").trim();
  if (rawToken) {
    const decoded = decodeCertificateToken(rawToken);
    if (!decoded) {
      return { id: null, name: "", sig: "", token: rawToken, isTamperedToken: true, isQrPath: false };
    }
    return {
      id: decoded.id,
      name: decoded.name,
      sig: decoded.sig,
      token: rawToken,
      isTamperedToken: false,
      isQrPath: false,
    };
  }

  // Raw parameters used during post-OAuth verification and ID-only links
  const id = (params.get("id") || "").trim();
  const name = (params.get("n") || params.get("name") || "").trim();
  const sig = (params.get("s") || params.get("sig") || params.get("salt") || "").trim();

  return {
    id: id || null,
    name,
    sig,
    token: "",
    isTamperedToken: false,
    isQrPath: false,
  };
}

export function getCertificateIdFromUrl(
  search = window.location.search,
  pathname = window.location.pathname
) {
  const parsed = parseCertificateParamsFromSearch(search, pathname);
  if (parsed.isTamperedToken) return "INVALID_TOKEN";
  return parsed.id;
}

export function buildCertificateQuery(certId, verifiedName = "", nameSalt = "") {
  const cleanName = normalizeName(verifiedName);
  const cleanSalt = String(nameSalt || "").trim();

  if (cleanName && cleanSalt) {
    const token = encodeCertificateToken(certId, cleanName, cleanSalt);
    if (token) {
      return `?c=${token}`;
    }
  }

  return `?id=${encodeURIComponent(String(certId))}`;
}

export function buildCertificateShareUrl(certId, verifiedName = "", nameSalt = "") {
  const baseDomain = String(APP_CONFIG.domain || window.location.origin).replace(/\/+$/, "");
  const query = buildCertificateQuery(certId, verifiedName, nameSalt);
  return `${baseDomain}/${query}`;
}

// Uppercase Alphanumeric URL for compact QR encoding
export function buildCertificateQrUrl(certId, verifiedName = "", nameSalt = "") {
  const rawBase = String(APP_CONFIG.domain || window.location.origin).replace(/\/+$/, "");

  let qrBase = rawBase;
  try {
    const u = new URL(rawBase);
    const cleanPath = u.pathname.replace(/\/+$/, "");
    qrBase = `${u.protocol.toUpperCase()}//${u.host.toUpperCase()}${cleanPath}`;
  } catch {
    qrBase = rawBase.toUpperCase();
  }

  const cleanName = normalizeName(verifiedName);
  const cleanSalt = String(nameSalt || "").trim();

  if (cleanName && cleanSalt) {
    const token = encodeCertificateToken(certId, cleanName, cleanSalt);
    if (token) {
      return `${qrBase}/C/${token}`;
    }
  }

  if (/^\d+$/.test(String(certId))) {
    return `${qrBase}/I/${String(certId)}`;
  }

  return buildCertificateShareUrl(certId, verifiedName, nameSalt);
}

export async function enrichCertificateWithVerifiedName(certData, urlName = "", urlSalt = "") {
  if (!certData || !certData.id) {
    throw new Error("IDENTITY_NOT_FOUND");
  }

  const cleanName = normalizeName(urlName);
  const cleanSalt = String(urlSalt || "").trim();
  const hasName = Boolean(cleanName);
  const hasSalt = Boolean(cleanSalt);

  if (hasName || hasSalt) {
    if (!hasName || !hasSalt || !certData.name_hash) {
      throw new Error("INVALID_NAME_SIGNATURE");
    }

    const isValid = await verifyNameCommitment(
      certData.id,
      cleanName,
      cleanSalt,
      certData.name_hash
    );
    if (!isValid) {
      throw new Error("INVALID_NAME_SIGNATURE");
    }

    return {
      ...certData,
      display_name: cleanName,
      real_name: cleanName,
      verified_name: cleanName,
      name_sig: cleanSalt,
      share_url: buildCertificateShareUrl(certData.id, cleanName, cleanSalt),
      qr_url: buildCertificateQrUrl(certData.id, cleanName, cleanSalt),
    };
  }

  const fallbackName = certData.real_name || certData.user;
  return {
    ...certData,
    display_name: fallbackName,
    real_name: fallbackName,
    verified_name: "",
    name_sig: "",
    share_url: buildCertificateShareUrl(certData.id),
    qr_url: buildCertificateQrUrl(certData.id),
  };
}