/**
 * Blossom server response shapes.
 *
 * Admin API types mirror hzrd149/blossom-server's admin contracts (src/admin/contracts/*),
 * served under /admin/api/* behind the dashboard basic-auth credentials. BUD types mirror
 * the BUD-02 blob descriptor. Shared by the backend proxy procedures and the explorer app.
 */

/**
 * What every surface says when a blossom's server predates the admin read API (older than 6.5): the explorer and
 * the card's file count both get a 404 there, and this is the one sentence that explains it. The backend raises
 * it verbatim as the error and the apps compare against it, so it has to be the same string everywhere.
 */
export const BLOSSOM_SERVER_TOO_OLD = 'this blossom runs a server older than 6.5, which the explorer needs. update the service from its card, and its files show up here'


// ---------------------------------------------------------------------------
// Admin API (GET/DELETE /admin/api/... on a relaykit-deployed blossom server)
// ---------------------------------------------------------------------------

/** GET /admin/api/content item — one blob row in the server-wide inventory. */
export interface BlossomContentItem {
  sha256: string
  size: number
  type: string | null
  uploaded: number
  owners: string[]
  /** Same-origin path on the blossom server that serves the blob, e.g. "/<sha256>.png". */
  path: string
}

export interface BlossomContentPage {
  items: BlossomContentItem[]
  total: number
  page: number
  pageSize: number
}

export interface BlossomInventorySummary {
  blobCount: number
  totalSize: number
  /** Blobs first uploaded in the last 24 hours. */
  dailyUploads: number
  userCount: number
  reportCount: number
  reportedBlobCount: number
}

export interface BlossomReport {
  id: number
  eventId: string
  reporter: string
  blob: string
  type: string | null
  content: string
  created: number
}

/** GET /admin/api/blobs/:sha256 — full detail for one blob. */
export interface BlossomBlobDetail {
  sha256: string
  size: number
  type: string | null
  uploaded: number
  /** NIP-94 tags persisted for this blob. */
  nip94: string[][] | null
  path: string
  owners: { pubkey: string; uploaded: number | null }[]
  accessed: number | null
  derivedFrom: string[]
  thumbnail: string | null
  thumbnailOf: string | null
  reports: BlossomReport[]
  retention: {
    /** Index into the managed rule list (GET /admin/api/rules), or null when no rule governs the blob. */
    ruleIndex: number | null
    /** Storage rule as parsed from the server config; opaque to the explorer. */
    rule: unknown | null
    basis: 'accessed' | 'uploaded' | null
    /** Unix time when the blob becomes eligible for pruning, or null if never by rule. */
    expiresAt: number | null
  }
}

// ---------------------------------------------------------------------------
// BUD protocol (public endpoints, any blossom server)
// ---------------------------------------------------------------------------

/** BUD-02 blob descriptor — response shape of PUT /upload, GET /list/:pubkey, mirrors. */
export interface BlossomBlobDescriptor {
  url: string
  sha256: string
  size: number
  type: string
  uploaded: number
  nip94?: string[][]
}

/** Query passthrough for the admin content listing (validated server-side by the blossom server). */
export const BLOSSOM_CONTENT_SORT_COLUMNS = ['uploaded', 'size', 'type', 'sha256'] as const
export type BlossomContentSort = (typeof BLOSSOM_CONTENT_SORT_COLUMNS)[number]

/** Listing query the blossom server's content endpoint accepts (one home for backend + explorer). */
export interface BlossomContentQuery {
  page?: number
  /** Page size, 1–100. */
  pageSize?: number
  /** Substring of the hash or MIME type. */
  q?: string
  /** Only blobs owned by this pubkey (hex) or the "anonymous" pseudo-owner. */
  owner?: string
  sort?: BlossomContentSort
  dir?: 'asc' | 'desc'
}

/** One relaykit-deployed blossom the explorer can open. */
export interface BlossomService {
  composeId: string
  /** Public base url, e.g. https://media.example.com */
  url: string
}

/** Per-service outcome of the batched summary read: the numbers, or why they're unavailable. */
export type BlossomServiceSummary = { summary: BlossomInventorySummary } | { error: string }
