import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { nip19 } from 'nostr-tools'
import {
  blobUrl,
  budCapabilities,
  budDelete,
  budHead,
  budList,
  budUpload,
  normalizeServerUrl,
  sha256FromInput,
  type BudCapabilities,
  type BudHeadResult,
} from '@/lib/bud'
import type { Signer } from '@/lib/identity'
import { useRelaykitApi } from '@/lib/relaykitApi'
import type {
  BlossomBlobDetail,
  BlossomContentPage,
  BlossomContentQuery,
  BlossomInventorySummary,
  BlossomService,
} from '../../../../shared/blossom'

/** One row in the explorer, regardless of which source fed it. */
export interface ExplorerRow {
  sha256: string
  size: number | null
  type: string | null
  uploaded: number | null
  owners: string[]
  url: string
  dim: string | null
}

/** The explorer's listing state: every optional content-query field filled in. */
export type ExplorerQuery = Required<BlossomContentQuery>

export const DEFAULT_EXPLORER_QUERY: ExplorerQuery = {
  page: 1,
  pageSize: 50,
  q: '',
  owner: '',
  sort: 'uploaded',
  dir: 'desc',
}

export const shortNpub = (pubkey: string): string => {
  try {
    const npub = nip19.npubEncode(pubkey)
    return `${npub.slice(0, 12)}…${npub.slice(-6)}`
  } catch {
    return `${pubkey.slice(0, 8)}…`
  }
}

// ---------------------------------------------------------------------------
// "your blossoms" — relaykit backend proxying the deployed server's admin API
// ---------------------------------------------------------------------------

/** The user's relaykit blossoms, for the "your blossoms" server picker. */
export const useBlossomServices = () => {
  const api = useRelaykitApi()
  return useQuery({
    queryKey: ['blossom-services'],
    enabled: api.status === 'ready',
    staleTime: 60 * 1000,
    queryFn: async (): Promise<BlossomService[]> => {
      if (api.status !== 'ready') throw new Error('relaykit api not ready')
      return api.api.services()
    },
  })
}

/** Live summary for one service — always re-read so uploads/deletes show up immediately. */
export const useAdminSummary = (composeId: string, enabled: boolean) => {
  const api = useRelaykitApi()
  return useQuery({
    queryKey: ['blossom-admin-summary', composeId],
    enabled: enabled && api.status === 'ready',
    queryFn: async (): Promise<BlossomInventorySummary> => {
      if (api.status !== 'ready') throw new Error('relaykit api not ready')
      const result = (await api.api.summaries([composeId], true))[composeId]
      if (!result) throw new Error('relaykit returned no summary for this service')
      if (!('summary' in result)) throw new Error(result.error)
      return result.summary
    },
  })
}

export const useAdminContent = (composeId: string, query: ExplorerQuery, enabled: boolean) => {
  const api = useRelaykitApi()
  return useQuery({
    queryKey: ['blossom-admin-content', composeId, query],
    enabled: enabled && api.status === 'ready',
    // typing in the search box must not blank the table between keystrokes
    placeholderData: keepPreviousData,
    queryFn: async (): Promise<BlossomContentPage> => {
      if (api.status !== 'ready') throw new Error('relaykit api not ready')
      return api.api.content({
        composeId,
        page: query.page,
        pageSize: query.pageSize,
        q: query.q || undefined,
        owner: query.owner || undefined,
        sort: query.sort,
        dir: query.dir,
      })
    },
  })
}

export const useAdminBlobDetail = (composeId: string, sha256: string | null) => {
  const api = useRelaykitApi()
  return useQuery({
    queryKey: ['blossom-admin-blob', composeId, sha256],
    enabled: !!sha256 && api.status === 'ready',
    queryFn: async (): Promise<BlossomBlobDetail> => {
      if (api.status !== 'ready' || !sha256) throw new Error('relaykit api not ready')
      return api.api.blobDetail(composeId, sha256)
    },
  })
}

export const useAdminDeleteBlob = (composeId: string) => {
  const api = useRelaykitApi()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (sha256: string): Promise<void> => {
      if (api.status !== 'ready') throw new Error('relaykit api not ready')
      await api.api.deleteBlob(composeId, sha256)
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['blossom-admin-content', composeId] })
      void queryClient.invalidateQueries({ queryKey: ['blossom-admin-summary', composeId] })
      void queryClient.invalidateQueries({ queryKey: ['blossom-admin-blob', composeId] })
    },
  })
}

// ---------------------------------------------------------------------------
// "other servers" — deterministic primitives against an arbitrary server
// ---------------------------------------------------------------------------

/** Whether this server lists blobs — probed live; an unreachable server is an error, not "no". */
export const useServerCapabilities = (serverUrl: string, enabled: boolean) => {
  return useQuery({
    queryKey: ['blossom-capabilities', normalizeServerUrl(serverUrl)],
    enabled: enabled && !!serverUrl,
    queryFn: async (): Promise<BudCapabilities> => budCapabilities(serverUrl),
    staleTime: 5 * 60 * 1000,
    // An unreachable server is a dead end, not a blip — don't make the user wait through retries.
    retry: 1,
  })
}

const STANDALONE_LIST_KEY = 'blossom-standalone-list'

/** BUD-12 list, only when the server advertises it — lists the signer's own blobs. */
export const useStandaloneList = (serverUrl: string, signer: Signer | null, enabled: boolean) => {
  return useQuery({
    queryKey: [STANDALONE_LIST_KEY, normalizeServerUrl(serverUrl), signer?.pubkey],
    enabled: enabled && !!serverUrl && !!signer,
    queryFn: async (): Promise<ExplorerRow[]> => {
      if (!signer) return []
      const descriptors = await budList(serverUrl, signer.pubkey, signer)
      return descriptors.map((d) => ({
        sha256: d.sha256,
        size: d.size ?? null,
        type: d.type ?? null,
        uploaded: d.uploaded ?? null,
        owners: [signer.pubkey],
        url: blobUrl(serverUrl, d.sha256, null, d.url),
        dim: null,
      }))
    },
  })
}

export const useStandaloneDelete = (serverUrl: string, signer: Signer | null) => {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (sha256: string): Promise<void> => {
      if (!signer) throw new Error('no signer available — log in to delete your blobs')
      await budDelete(serverUrl, sha256, signer)
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: [STANDALONE_LIST_KEY] })
    },
  })
}

export interface InspectorResult {
  input: string
  sha256: string
  head: BudHeadResult
}

/** The deterministic fallback for any server: verify one hash/URL against it (BUD-01). */
export const useInspect = (serverUrl: string, rawInput: string | null) => {
  return useQuery({
    queryKey: ['blossom-inspect', normalizeServerUrl(serverUrl), rawInput],
    enabled: !!serverUrl && !!rawInput,
    queryFn: async (): Promise<InspectorResult> => {
      const sha256 = sha256FromInput(rawInput ?? '')
      if (!sha256) throw new Error('no sha256 found in that input — paste a hash or a blossom url.')
      return { input: rawInput ?? '', sha256, head: await budHead(serverUrl, sha256) }
    },
    retry: false,
  })
}

// ---------------------------------------------------------------------------
// Uploads — BUD-02 in both modes, signed by whoever useSigner resolved
// ---------------------------------------------------------------------------

export const useBlossomUpload = (serverUrl: string, signer: Signer | null) => {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (file: File): Promise<void> => {
      if (!signer) throw new Error('no signer available — log in to upload')
      await budUpload(serverUrl, file, signer)
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: [STANDALONE_LIST_KEY] })
      void queryClient.invalidateQueries({ queryKey: ['blossom-admin-content'] })
      void queryClient.invalidateQueries({ queryKey: ['blossom-admin-summary'] })
    },
  })
}
