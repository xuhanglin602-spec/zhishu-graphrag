export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

let activeBearerToken: string | null = null;

export function setActiveBearerToken(token: string | null): void {
  activeBearerToken = token && token.trim() ? token.trim() : null;
}

export function getActiveBearerToken(): string | null {
  return activeBearerToken;
}

export function getAuthHeaders(tenantId: string, role: string): Record<string, string> {
  const headers: Record<string, string> = {
    'X-Tenant-Id': tenantId,
    'X-Role': role,
  };
  if (activeBearerToken) {
    headers['Authorization'] = `Bearer ${activeBearerToken}`;
  }
  return headers;
}

export async function apiRequest<T>(
  path: string,
  options: {
    method?: string;
    body?: unknown;
    tenantId: string;
    role: string;
  }
): Promise<T> {
  const { method = 'GET', body, tenantId, role } = options;
  const res = await fetch(path, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...getAuthHeaders(tenantId, role),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new ApiError(res.status, data.detail || `请求失败 (${res.status})`);
  }
  return data as T;
}
