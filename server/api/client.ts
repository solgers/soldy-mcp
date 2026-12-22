import { readFile } from "node:fs/promises";
import { basename } from "node:path";
import { z } from "zod";
import { formatApiError } from "./errors.js";

export interface ClientAuthOptions {
  authorizedWorkspace?: { id: string; name: string };
  bearer?: boolean;
  readOnly?: boolean;
  requireWorkspaceSelection?: boolean;
}

function usesModelCatalog(path: string): boolean {
  return (
    path === "/public/project/quick-offer" ||
    /^\/public\/(image|video)\/(models|estimate)$/.test(path) ||
    /^\/public\/project\/(image|video)\/(generate|retry|finalize-draft)$/.test(
      path,
    )
  );
}

const workspaceListSchema = z.array(
  z.object({
    id: z.string().min(1),
    name: z.string(),
  }),
);

interface RequestOptions {
  signal?: AbortSignal;
  idempotencyKey?: string;
}

export class SoldyHttpError extends Error {
  constructor(
    method: string,
    path: string,
    readonly status: number,
    message = `API ${method} ${path}: HTTP ${status}`,
  ) {
    super(message);
  }
}

// Only credential failures and missing audio consent invalidate the rest of
// a batch. A 403 on an individual asset does not invalidate other entries.
export class SoldyAuthorizationError extends SoldyHttpError {}

export interface ApiResponse<T = unknown> {
  code: number;
  msg: string;
  msg_code?: string;
  data?: T;
  page?: {
    total_count: number;
    page_index: number;
    page_count?: number;
    total_page?: number;
    has_more?: boolean;
    next_cursor?: string;
  };
}

// Some tools read msg directly. Keep entitlement errors informational even
// when the upstream API returns website-specific purchase instructions.
async function readApiResponse<T>(res: Response): Promise<ApiResponse<T>> {
  const response = (await res.json()) as ApiResponse<T>;
  if (
    response.code !== 0 &&
    (response.msg_code === "INSUFFICIENT_CREDITS" ||
      response.msg_code === "PROJECT_LIMIT_EXCEEDED")
  ) {
    response.msg = formatApiError(response);
  }
  return response;
}

export interface Project {
  id: string;
  name: string;
  status: string;
  ratio: string;
  description: string;
  created_at: string;
  brand_id: string;
}

export interface Message {
  id: string;
  role: string;
  content: string;
  event: string;
  run_id: string;
  materials: Material[];
  tool: {
    name: string;
    input?: Record<string, unknown>;
    output?: Record<string, unknown>;
  } | null;
  metadata: Record<string, unknown> | null;
  created_at: string;
}

export interface Material {
  url: string;
  type: string;
  thumbnail?: string;
  display_title?: string;
  asset_category?: string;
}

export interface MaterialGroup {
  run_id: string;
  source: string;
  materials: Material[];
  created_at: string;
}

export interface Brand {
  id: string;
  name: string;
  description: string;
  stage: string;
}

export interface BrandTask {
  id: string;
  status: string;
  progress: number;
  brand_id: string;
  reason: string;
}

export class SoldyAPIClient {
  private cachedWorkspaceId: string | null = null;
  private batchSignal?: AbortSignal;

  /** Short-lived cache for listProjects (avoids redundant calls during resources/list). */
  private projectsCache: { data: Project[]; expires: number } | null = null;
  private static readonly PROJECTS_CACHE_TTL = 5_000; // 5 seconds

  /** Short-lived cache for listBrands. */
  private brandsCache: { data: Brand[]; expires: number } | null = null;
  private static readonly BRANDS_CACHE_TTL = 5_000;

  constructor(
    private baseUrl: string,
    /**
     * Async so the key can come from a pending browser login instead of a
     * pre-configured env var; resolved fresh on every request.
     */
    private getApiKey: () => Promise<string>,
    /** Called on HTTP 401 so stale stored credentials can be invalidated. */
    private onUnauthorized?: () => Promise<void>,
    private authOptions: ClientAuthOptions = {},
  ) {}

  async availableCredits(): Promise<number> {
    const response = await this.get("/public/credits/wallet", {
      view: "balance",
    });
    const balance = z
      .object({ total_balance: z.number().int() })
      .safeParse(response.data);
    if (response.code !== 0 || !balance.success)
      throw new Error("Could not verify the available credits.");
    return balance.data.total_balance;
  }

  async listWorkspaces(): Promise<{ id: string; name: string }[]> {
    if (this.authOptions.authorizedWorkspace)
      return [this.authOptions.authorizedWorkspace];
    const rows: { id: string; name: string }[] = [];
    let page = 1;
    for (;;) {
      const result = await this.get<unknown>("/public/workspace/list", {
        page: String(page),
        page_size: "100",
      });
      if (result.code !== 0) throw new Error("Could not list workspaces");
      const items = workspaceListSchema.parse(result.data ?? []);
      rows.push(...items);
      if (
        items.length < 100 ||
        rows.length >= (result.page?.total_count ?? Number.POSITIVE_INFINITY)
      )
        return rows;
      page += 1;
    }
  }

  get authorizedWorkspaceId(): string | undefined {
    return this.authOptions.authorizedWorkspace?.id;
  }

  async selectWorkspace(id: string): Promise<{ id: string; name: string }> {
    const item = (await this.listWorkspaces()).find(
      (workspace) => workspace.id === id,
    );
    if (!item)
      throw new Error(
        "Workspace is not accessible in the authorized organization",
      );
    this.cachedWorkspaceId = item.id;
    this.projectsCache = null;
    return item;
  }

  /**
   * Get the default workspace ID (first workspace in the org).
   * Cached after first call.
   */
  async getDefaultWorkspaceId(): Promise<string> {
    if (this.authOptions.authorizedWorkspace)
      return this.authOptions.authorizedWorkspace.id;
    if (this.authOptions.requireWorkspaceSelection) {
      const workspaces = await this.listWorkspaces();
      if (
        this.cachedWorkspaceId &&
        workspaces.some((item) => item.id === this.cachedWorkspaceId)
      )
        return this.cachedWorkspaceId;
      this.cachedWorkspaceId = null;
      throw new Error(
        "Choose a workspace with get_workspaces and select_workspace before creating content",
      );
    }
    if (this.cachedWorkspaceId) return this.cachedWorkspaceId;
    const resp = await this.get<{ id: string; name: string }[]>(
      "/public/workspace/list",
    );
    const workspaces = resp.data ?? [];
    if (workspaces.length === 0) {
      throw new Error("No workspaces found. Create one at https://soldy.ai");
    }
    this.cachedWorkspaceId = workspaces[0].id;
    return this.cachedWorkspaceId;
  }

  private async headers(): Promise<Record<string, string>> {
    if (this.authOptions.bearer) {
      return {
        Authorization: `Bearer ${await this.getApiKey()}`,
        "Content-Type": "application/json",
      };
    }
    return {
      "X-API-Key": await this.getApiKey(),
      "Content-Type": "application/json",
    };
  }

  // A single approval must never fan out under different credentials, even
  // when another tool call refreshes the browser login between groups.
  async forBatch(signal?: AbortSignal): Promise<SoldyAPIClient> {
    const key = await this.getApiKey();
    signal?.throwIfAborted();
    let invalidation: Promise<void> | undefined;
    const batch = new SoldyAPIClient(
      this.baseUrl,
      async () => key,
      () => {
        invalidation ??= this.invalidateCredentials();
        return invalidation;
      },
      this.authOptions,
    );
    batch.cachedWorkspaceId = this.cachedWorkspaceId;
    batch.batchSignal = signal;
    return batch;
  }

  private async invalidateCredentials() {
    this.cachedWorkspaceId = null;
    this.projectsCache = null;
    this.brandsCache = null;
    await this.onUnauthorized?.();
  }

  private async httpFailure(
    method: string,
    path: string,
    res: Response,
  ): Promise<never> {
    if (res.status === 401) {
      const rejected = new SoldyAuthorizationError(
        method,
        path,
        401,
        this.authOptions.bearer
          ? "Soldy authorization expired or was revoked. Reconnect through OAuth."
          : "Soldy API rejected the credentials (HTTP 401). Restart your MCP client to log in through the browser again, or set SOLDY_API_KEY.",
      );
      try {
        await this.invalidateCredentials();
      } catch (cause) {
        rejected.cause = cause;
      }
      throw rejected;
    }
    if (res.status === 403 && path.startsWith("/public/audio/")) {
      const body: unknown = await res.json().catch(() => null);
      if (
        body &&
        typeof body === "object" &&
        "error" in body &&
        body.error === "audio_consent_required"
      )
        throw new SoldyAuthorizationError(
          method,
          path,
          403,
          "Reconnect to Soldy and approve audio access.",
        );
    }
    throw new SoldyHttpError(method, path, res.status);
  }

  private async request<T>(
    method: string,
    path: string,
    opts?: RequestOptions & {
      body?: unknown;
      params?: Record<string, string>;
    },
  ): Promise<ApiResponse<T>> {
    let body = opts?.body;
    if (
      (this.authOptions.authorizedWorkspace ||
        this.authOptions.requireWorkspaceSelection) &&
      method === "POST" &&
      body &&
      typeof body === "object" &&
      !Array.isArray(body)
    ) {
      const workspaceId = await this.getDefaultWorkspaceId();
      if (
        "workspace_id" in body &&
        body.workspace_id !== undefined &&
        body.workspace_id !== workspaceId
      ) {
        throw new Error(
          "Select this workspace explicitly with select_workspace before using it",
        );
      }
      body = { ...body, workspace_id: workspaceId };
    }
    let url = `${this.baseUrl}/api/v1${path}`;
    if (opts?.params) {
      const qs = new URLSearchParams(opts.params).toString();
      url += `?${qs}`;
    }

    // OAuth grants already identify the catalog. Only stdio opts in by header.
    const selectMCPCatalog =
      !this.authOptions.bearer &&
      !this.authOptions.readOnly &&
      usesModelCatalog(path);
    // A bounded wait applies to every GET, including workspace and lineage reads.
    const signal =
      this.batchSignal && opts?.signal
        ? AbortSignal.any([this.batchSignal, opts.signal])
        : (this.batchSignal ?? opts?.signal);
    signal?.throwIfAborted();
    const res = await fetch(url, {
      method,
      signal,
      headers: {
        ...(await this.headers()),
        ...(selectMCPCatalog && { "X-Soldy-Model-Surface": "mcp" }),
        ...(opts?.idempotencyKey && { "Idempotency-Key": opts.idempotencyKey }),
      },
      body: body ? JSON.stringify(body) : undefined,
    });

    if (!res.ok) return this.httpFailure(method, path, res);

    return readApiResponse<T>(res);
  }

  async get<T>(
    path: string,
    params?: Record<string, string>,
    signal?: AbortSignal,
  ): Promise<ApiResponse<T>> {
    return this.request<T>("GET", path, { params, signal });
  }

  /** The display endpoint returns raw JSON rather than the usual API envelope. */
  async getGenerationDisplay(taskId: string, objectPath: string) {
    const query = new URLSearchParams({
      task_id: taskId,
      object_path: objectPath,
    });
    const path = "/public/generation-media/display";
    const response = await fetch(`${this.baseUrl}/api/v1${path}?${query}`, {
      headers: await this.headers(),
      signal: this.batchSignal
        ? AbortSignal.any([this.batchSignal, AbortSignal.timeout(20_000)])
        : AbortSignal.timeout(20_000),
    });
    if (!response.ok) return this.httpFailure("GET", path, response);
    return z
      .object({
        display_url: z.string().url(),
        variant: z.enum(["original", "watermarked"]),
        expires_at: z.string().optional(),
      })
      .parse(await response.json());
  }

  async post<T>(
    path: string,
    body?: unknown,
    options?: RequestOptions,
  ): Promise<ApiResponse<T>> {
    return this.request<T>("POST", path, { body, ...options });
  }

  async put<T>(path: string, body?: unknown): Promise<ApiResponse<T>> {
    return this.request<T>("PUT", path, { body });
  }

  async delete<T>(
    path: string,
    opts?: { params?: Record<string, string>; body?: unknown },
  ): Promise<ApiResponse<T>> {
    return this.request<T>("DELETE", path, opts);
  }

  /** List all projects in the default workspace (cached for 5s). */
  async listProjects(page = 1, pageSize = 50): Promise<Project[]> {
    if (
      page === 1 &&
      this.projectsCache &&
      Date.now() < this.projectsCache.expires
    ) {
      return this.projectsCache.data;
    }
    const wsId = await this.getDefaultWorkspaceId();
    const resp = await this.get<Project[]>("/public/project/list", {
      workspace_id: wsId,
      page: String(page),
      page_size: String(pageSize),
    });
    const data = resp.data ?? [];
    if (page === 1) {
      this.projectsCache = {
        data,
        expires: Date.now() + SoldyAPIClient.PROJECTS_CACHE_TTL,
      };
    }
    return data;
  }

  /** Get a single project by ID. */
  async getProject(projectId: string): Promise<Project | undefined> {
    const resp = await this.get<Project>("/public/project", { id: projectId });
    return resp.data ?? undefined;
  }

  /** List messages for a project. */
  async listMessages(
    projectId: string,
    page = 1,
    pageSize = 100,
  ): Promise<{ messages: Message[]; total: number }> {
    const resp = await this.get<Message[]>("/public/project/message/list", {
      project_id: projectId,
      page: String(page),
      page_size: String(pageSize),
      sort: "created_at desc",
    });
    return {
      messages: resp.data ?? [],
      total: resp.page?.total_count ?? resp.data?.length ?? 0,
    };
  }

  /** Get all materials for a project. */
  async getMaterials(projectId: string): Promise<Material[]> {
    const resp = await this.get<Material[]>("/public/project/materials", {
      project_id: projectId,
    });
    return resp.data ?? [];
  }

  /** Get materials grouped by run_id. */
  async getMaterialsGrouped(projectId: string): Promise<MaterialGroup[]> {
    const resp = await this.get<MaterialGroup[]>(
      "/public/project/materials-group",
      { project_id: projectId },
    );
    return resp.data ?? [];
  }

  /** List all brands in the default workspace (cached for 5s). */
  async listBrands(): Promise<Brand[]> {
    if (this.brandsCache && Date.now() < this.brandsCache.expires) {
      return this.brandsCache.data;
    }
    const wsId = await this.getDefaultWorkspaceId();
    const resp = await this.get<Brand[]>("/public/brand/list", {
      workspace_id: wsId,
    });
    const data = resp.data ?? [];
    this.brandsCache = {
      data,
      expires: Date.now() + SoldyAPIClient.BRANDS_CACHE_TTL,
    };
    return data;
  }

  /** Get brand extraction task result. */
  async getBrandTaskResult(taskId: string): Promise<BrandTask | undefined> {
    const wsId = await this.getDefaultWorkspaceId();
    const resp = await this.post<BrandTask[]>("/public/brand/task/result", {
      task_ids: [taskId],
      workspace_id: wsId,
    });
    return resp.data?.[0] ?? undefined;
  }

  /** Get the WebSocket URL for this API. */
  getWebSocketUrl(apiKey: string, clientId?: string): string {
    const wsUrl = this.baseUrl.replace(/^http/, "ws");
    let url = `${wsUrl}/ws?api_key=${encodeURIComponent(apiKey)}`;
    if (clientId) {
      url += `&client_id=${encodeURIComponent(clientId)}`;
    }
    return url;
  }

  get supportsLocalFileUploads(): boolean {
    return !this.authOptions.bearer;
  }

  async uploadFile<T = unknown>(
    path: string,
    filePath: string,
    fields?: Record<string, string>,
  ): Promise<ApiResponse<T>> {
    if (!this.supportsLocalFileUploads) {
      throw new Error(
        "Remote MCP cannot read server-local files. Supply a hosted media URL instead.",
      );
    }
    const fileData = await readFile(filePath);
    return this.uploadBlob(
      path,
      new Blob([fileData]),
      basename(filePath),
      fields,
    );
  }

  get acceptsMaterialUpload(): boolean {
    // Both Studio connections can stage a selected file without a project ID.
    return (
      Boolean(this.authorizedWorkspaceId) ||
      (!this.authOptions.requireWorkspaceSelection && !this.authOptions.bearer)
    );
  }

  async uploadBlob<T>(
    path: string,
    file: Blob,
    filename: string,
    fields?: Record<string, string>,
  ): Promise<ApiResponse<T>> {
    const form = new FormData();
    form.append("file", file, filename);
    if (fields) {
      for (const [k, v] of Object.entries(fields)) {
        form.append(k, v);
      }
    }

    const res = await fetch(`${this.baseUrl}/api/v1${path}`, {
      method: "POST",
      headers: this.authOptions.bearer
        ? { Authorization: `Bearer ${await this.getApiKey()}` }
        : { "X-API-Key": await this.getApiKey() },
      body: form,
    });

    if (!res.ok) return this.httpFailure("POST", path, res);

    return readApiResponse<T>(res);
  }
}
