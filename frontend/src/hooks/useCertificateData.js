import { useState, useEffect } from 'react';
import { APP_CONFIG } from '../config';
import { decodeBase64Json } from '../utils/base64';
import {
  buildCertificateQuery,
  enrichCertificateWithVerifiedName,
  parseCertificateParamsFromSearch,
} from '../utils/nameSignature';

const getBasePath = () => {
  try {
    const pathname = new URL(APP_CONFIG.domain || window.location.origin).pathname;
    return pathname.endsWith('/') ? pathname : `${pathname}/`;
  } catch {
    return '/';
  }
};

export const useCertificateData = (certId) => {
  const [certUser, setCertUser] = useState(null);
  const [error, setError] = useState(null);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    const controller = new AbortController();

    const fetchData = async () => {
      const urlParams = new URLSearchParams(window.location.search);
      const parsed = parseCertificateParamsFromSearch(
        window.location.search,
        window.location.pathname
      );

      if (parsed.isTamperedToken || certId === "INVALID_TOKEN") {
        setIsLoading(false);
        setError("INVALID_NAME_SIGNATURE");
        return;
      }

      const resolvedId = parsed.id || certId;

      if (!resolvedId || !/^\d+$/.test(String(resolvedId))) {
        setIsLoading(false);
        setError("NO_ID_PROVIDED");
        return;
      }

      if (parsed.isQrPath) {
        const cleanQuery = buildCertificateQuery(resolvedId, parsed.name, parsed.sig);
        window.history.replaceState(null, '', `${getBasePath()}${cleanQuery}`);
      }

      setIsLoading(true);
      setError(null);
      setCertUser(null);

      try {
        const isFresh = urlParams.get('fresh') === 'true';
        let data = null;

        if (isFresh) {
          try {
            const apiUrl = `https://api.github.com/repos/${APP_CONFIG.github.owner}/${APP_CONFIG.github.repo}/contents/certs/${resolvedId}.json?ref=${APP_CONFIG.github.branch}&t=${Date.now()}`;
            const apiResponse = await fetch(apiUrl, { signal: controller.signal });
            if (apiResponse.ok) {
              const apiJson = await apiResponse.json();
              data = decodeBase64Json(apiJson.content);
            }
          } catch (e) {
            if (e.name === 'AbortError') return;
          }
        }

        if (!data) {
          const rawUrl = `https://raw.githubusercontent.com/${APP_CONFIG.github.owner}/${APP_CONFIG.github.repo}/${APP_CONFIG.github.branch}/certs/${resolvedId}.json?t=${Date.now()}`;
          const rawResponse = await fetch(rawUrl, { signal: controller.signal });
          if (!rawResponse.ok) {
            throw new Error(rawResponse.status === 404 ? "IDENTITY_NOT_FOUND" : "SERVER_ERROR");
          }
          data = await rawResponse.json();
          if (!data || String(data.id) !== String(resolvedId)) {
            throw new Error("IDENTITY_MISMATCH");
          }
        }

        const enriched = await enrichCertificateWithVerifiedName(data, parsed.name, parsed.sig);

        if ((isFresh || parsed.isQrPath) && String(data.id) === String(resolvedId)) {
          const cleanQuery = buildCertificateQuery(
            resolvedId,
            enriched.verified_name,
            enriched.name_sig
          );
          window.history.replaceState(null, '', `${getBasePath()}${cleanQuery}`);
        }

        if (!controller.signal.aborted) {
          setCertUser(enriched);
        }
      } catch (e) {
        if (e.name !== 'AbortError') {
          setError(e.message);
        }
      } finally {
        if (!controller.signal.aborted) {
          setIsLoading(false);
        }
      }
    };

    fetchData();

    return () => controller.abort();
  }, [certId]);

  return { certUser, error, isLoading };
};