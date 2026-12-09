export const APP_CONFIG = {
  github: {
    owner: "OWASP",
    repo: "OWASP-CRT",
    branch: "data", // Branch where JSON certificates are stored
    workflowId: "certificate.yml"
  },
  worker: {
    baseUrl: "https://proxy.owasp-crt.workers.dev"
  },
  domain: "https://crt.owasp.org",
  assetsPath: "/assets", // Assets load from root due to custom domain
};

export const SCORE_THRESHOLDS = { silver: 0.000818, gold: 0.006063 };
