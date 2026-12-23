import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { useSearchParams } from 'react-router-dom'
import {
  ActionIcon,
  Alert,
  Anchor,
  Badge,
  Box,
  Button,
  Chip,
  Group,
  Pagination,
  Paper,
  ScrollArea,
  Select,
  Stack,
  Table,
  Tabs,
  Text,
  TextInput,
  Title,
  Tooltip,
} from '@mantine/core'
import {
  IconDatabase,
  IconExternalLink,
  IconFile,
  IconPhoto,
  IconPlayerPlay,
  IconRefresh,
  IconSearch,
  IconServer,
  IconUser,
  IconUserCheck,
  IconVolume2,
  IconX,
} from '@tabler/icons-react'
import { LoginDialog } from '@/components/LoginDialog'
import { BlobDrawer, Copyable, Stamp } from '@/components/BlobDrawer'
import { UploadButton } from '@/components/UploadButton'
import { formatBytes } from '@/lib/formatBytes'
import { normalizeServerUrl } from '@/lib/bud'
import { RelaykitApiProvider, useRelaykitApi } from '@/lib/relaykitApi'
import { RelayPillsInput } from '@relaykit/ui'
import { inDashboard } from '@/lib/identity'
import { useSigner, type SignerState } from '@/hooks/useSigner'
import {
  DEFAULT_EXPLORER_QUERY,
  shortNpub,
  useAdminContent,
  useAdminSummary,
  useBlossomServices,
  useInspect,
  useServerCapabilities,
  useStandaloneList,
  type ExplorerQuery,
  type ExplorerRow,
} from '@/hooks/useBlossom'
import { BLOSSOM_CONTENT_SORT_COLUMNS, BLOSSOM_SERVER_TOO_OLD, type BlossomContentSort } from '../../../../shared/blossom'

const SORT_LABELS: Record<BlossomContentSort, string> = { uploaded: 'date', size: 'size', type: 'type', sha256: 'hash' }
/** Derived from the shared sort columns so this list can never drift from what the server accepts. */
const SORT_OPTIONS = BLOSSOM_CONTENT_SORT_COLUMNS.map((value) => ({ value, label: SORT_LABELS[value] }))

const extOf = (type: string | null): string => {
  const subtype = type?.split('/')[1]?.split(';')[0]
  return subtype ? `.${subtype}` : ''
}

const typeGlyph = (type: string | null) => {
  if (type?.startsWith('image/')) return <IconPhoto size={16} />
  if (type?.startsWith('video/')) return <IconPlayerPlay size={16} />
  if (type?.startsWith('audio/')) return <IconVolume2 size={16} />
  return <IconFile size={16} />
}

const RowThumb = ({ url, type }: { url: string; type: string | null }) => {
  if (type?.startsWith('image/')) {
    return <Box component="img" src={url} alt="" loading="lazy" w={36} h={36} style={{ objectFit: 'cover' }} />
  }
  return (
    <Box w={36} h={36} display="flex" c="dimmed" style={{ alignItems: 'center', justifyContent: 'center' }}>
      {typeGlyph(type)}
    </Box>
  )
}

/** "me" for the viewer's own key, short npubs for everyone else. */
const ownersLabel = (owners: string[], myPubkey: string | null): string => {
  if (owners.length === 0) return 'anonymous'
  const mine = myPubkey != null && owners.includes(myPubkey)
  const others = owners.filter((pubkey) => pubkey !== myPubkey).map(shortNpub)
  return [mine ? 'me' : null, ...others].filter(Boolean).join(', ')
}

const errorMessage = (error: unknown): string => (error instanceof Error ? error.message : String(error))

interface FileRowProps {
  row: ExplorerRow
  embedded: boolean
  myPubkey: string | null
  onOpen: (row: ExplorerRow) => void
}

/** One file. Clickable, and openable from the keyboard (Enter / Space). */
const FileRow = ({ row, embedded, myPubkey, onOpen }: FileRowProps) => {
  const open = () => onOpen(row)
  const onKeyDown = (event: KeyboardEvent<HTMLTableRowElement>) => {
    // Keys pressed on a control inside the row (the copy button) belong to that control.
    if (event.target !== event.currentTarget) return
    if (event.key !== 'Enter' && event.key !== ' ') return
    event.preventDefault()
    onOpen(row)
  }

  return (
    <Table.Tr tabIndex={0} style={{ cursor: 'pointer' }} onClick={open} onKeyDown={onKeyDown}>
      <Table.Td><RowThumb url={row.url} type={row.type} /></Table.Td>
      <Table.Td>
        <Group gap={6} wrap="nowrap">
          <Tooltip label={`${row.sha256}${extOf(row.type)}`} withArrow>
            <Text ff="monospace" size="xs" truncate="end" style={{ maxWidth: 240 }}>
              {row.sha256.slice(0, 16)}…{row.sha256.slice(-6)}<Text span c="dimmed" inherit>{extOf(row.type)}</Text>
            </Text>
          </Tooltip>
          <Copyable text={`${row.sha256}${extOf(row.type)}`} />
        </Group>
      </Table.Td>
      <Table.Td><Text size="xs" c="dimmed">{row.type?.split('/')[1]?.split(';')[0] ?? '—'}</Text></Table.Td>
      <Table.Td><Text size="xs" c="dimmed">{row.size ? formatBytes(row.size) : '—'}</Text></Table.Td>
      <Table.Td>{row.uploaded ? <Stamp unixSeconds={row.uploaded} /> : '—'}</Table.Td>
      {embedded && (
        <Table.Td>
          <Text size="xs" c="dimmed" style={{ whiteSpace: 'nowrap' }}>{ownersLabel(row.owners, myPubkey)}</Text>
        </Table.Td>
      )}
    </Table.Tr>
  )
}

interface FileTableProps {
  rows: ExplorerRow[]
  loading: boolean
  error: unknown
  embedded: boolean
  emptyText: string
  myPubkey: string | null
  onRow: (row: ExplorerRow) => void
}

const FileTable = ({ rows, loading, error, embedded, emptyText, myPubkey, onRow }: FileTableProps) => (
  <Stack gap="sm">
    {error ? (
      <Alert color="red" variant="light">{errorMessage(error)}</Alert>
    ) : null}
    <Paper withBorder style={{ overflow: 'hidden' }}>
      <ScrollArea>
        <Table highlightOnHover style={{ minWidth: 640 }}>
          <Table.Thead>
            <Table.Tr>
              <Table.Th w={52} />
              <Table.Th>name</Table.Th>
              <Table.Th>type</Table.Th>
              <Table.Th>size</Table.Th>
              <Table.Th>uploaded</Table.Th>
              {embedded && <Table.Th>owners</Table.Th>}
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {loading && (
              <Table.Tr>
                <Table.Td colSpan={embedded ? 6 : 5} py={28}>
                  <Text ta="center" c="dimmed" size="sm">loading…</Text>
                </Table.Td>
              </Table.Tr>
            )}
            {!loading && rows.length === 0 && (
              <Table.Tr>
                <Table.Td colSpan={embedded ? 6 : 5} py={28}>
                  <Text ta="center" c="dimmed" size="sm">{emptyText}</Text>
                </Table.Td>
              </Table.Tr>
            )}
            {!loading && rows.map((row) => (
              <FileRow key={row.sha256} row={row} embedded={embedded} myPubkey={myPubkey} onOpen={onRow} />
            ))}
          </Table.Tbody>
        </Table>
      </ScrollArea>
    </Paper>
  </Stack>
)

const signerError = (state: SignerState): string | undefined =>
  state.status === 'error' ? state.error : undefined

const Toolbar = ({ query, setQuery, children }: { query: ExplorerQuery; setQuery: React.Dispatch<React.SetStateAction<ExplorerQuery>>; children?: React.ReactNode }) => (
  <Group gap="xs" wrap="wrap">
    <TextInput
      value={query.q}
      onChange={(e) => setQuery((prev) => ({ ...prev, q: e.currentTarget.value, page: 1 }))}
      placeholder="search hash or type…"
      size="xs"
      style={{ flex: '1 1 12rem', minWidth: 0 }}
      leftSection={<IconSearch size={14} />}
      rightSection={query.q ? (
        <ActionIcon size="xs" variant="subtle" onClick={() => setQuery((prev) => ({ ...prev, q: '', page: 1 }))} aria-label="clear search">
          <IconX size={12} />
        </ActionIcon>
      ) : undefined}
    />
    <Select
      value={query.sort}
      onChange={(value) => value && setQuery((prev) => ({ ...prev, sort: value as BlossomContentSort, page: 1 }))}
      data={SORT_OPTIONS}
      size="xs"
      w={92}
      comboboxProps={{ withinPortal: false }}
    />
    <Tooltip label={`sort ${query.dir === 'asc' ? 'ascending' : 'descending'}`} withArrow>
      <ActionIcon
        size={30}
        variant="light"
        onClick={() => setQuery((prev) => ({ ...prev, dir: prev.dir === 'asc' ? 'desc' : 'asc', page: 1 }))}
        aria-label="toggle sort direction"
      >
        <Text size="xs">{query.dir === 'asc' ? '↑' : '↓'}</Text>
      </ActionIcon>
    </Tooltip>
    {children}
  </Group>
)

// ---------------------------------------------------------------------------
// "your blossoms" — the relaykit service's own admin API, reached through the backend
// ---------------------------------------------------------------------------

const Explorer = ({ composeId, serverUrl }: { composeId: string; serverUrl: string }) => {
  const [query, setQuery] = useState<ExplorerQuery>(DEFAULT_EXPLORER_QUERY)
  const [selected, setSelected] = useState<ExplorerRow | null>(null)
  const [drawerOpened, setDrawerOpened] = useState(false)
  const [loginOpened, setLoginOpened] = useState(false)
  const signer = useSigner()
  const relaykit = useRelaykitApi()
  const myPubkey = relaykit.status === 'ready' ? relaykit.myPubkey : null

  const summary = useAdminSummary(composeId, true)
  const content = useAdminContent(composeId, query, true)
  const total = content.data?.total ?? 0
  const pageCount = Math.max(Math.ceil(total / query.pageSize), 1)
  // An out-of-date server is one state with one sentence, not two failed requests.
  const tooOld = [summary.error, content.error].map(errorMessage).includes(BLOSSOM_SERVER_TOO_OLD)

  // Deleting the last file of the last page leaves the page out of range — step back onto the end.
  useEffect(() => {
    if (query.page > pageCount) setQuery((q) => ({ ...q, page: pageCount }))
  }, [query.page, pageCount])

  const rows: ExplorerRow[] = useMemo(
    () =>
      (content.data?.items ?? []).map((item) => ({
        sha256: item.sha256,
        size: item.size,
        type: item.type,
        uploaded: item.uploaded,
        owners: item.owners,
        url: `${normalizeServerUrl(serverUrl)}${item.path}`,
        dim: null,
      })),
    [content.data, serverUrl],
  )

  const openRow = (row: ExplorerRow) => {
    setSelected(row)
    setDrawerOpened(true)
  }
  const refresh = () => {
    void content.refetch()
    void summary.refetch()
  }
  const setPage = (next: number) => setQuery((q) => ({ ...q, page: next }))
  const filterOwner = (owner: string) => setQuery((q) => ({ ...q, owner, page: 1 }))
  const openLogin = () => setLoginOpened(true)

  return (
    <Stack gap="sm">
      <Toolbar query={query} setQuery={setQuery}>
        {signerError(signer) && (
          <Tooltip label={signerError(signer)} withArrow>
            <Badge size="xs" color="yellow" variant="light">signing unavailable</Badge>
          </Tooltip>
        )}
        {signer.status === 'anonymous' && (
          <Button size="xs" variant="light" leftSection={<IconUser size={14} />} onClick={openLogin}>
            log in
          </Button>
        )}
        <UploadButton
          serverUrl={serverUrl}
          signer={signer.status === 'ready' ? signer.signer : null}
          disabled={signer.status === 'loading'}
          onNeedLogin={openLogin}
          needLoginMessage={signerError(signer)}
        />
        <ActionIcon
          size={30}
          variant="light"
          onClick={refresh}
          disabled={content.isLoading}
          aria-label="refresh"
        >
          <IconRefresh size={14} />
        </ActionIcon>
        {/* The server's own console (rules, users, reports) — outside this explorer; it asks for the dashboard password set in the service config. */}
        <Tooltip label="open this server's admin console" withArrow>
          <ActionIcon
            size={30}
            variant="light"
            color="gray"
            component="a"
            href={`${normalizeServerUrl(serverUrl)}/admin`}
            target="_blank"
            rel="noreferrer"
            aria-label="admin console"
          >
            <IconExternalLink size={14} />
          </ActionIcon>
        </Tooltip>
      </Toolbar>

      {tooOld ? (
        <Alert color="yellow" variant="light">{BLOSSOM_SERVER_TOO_OLD}</Alert>
      ) : (
        <>
          <Group gap="lg" wrap="wrap" c="dimmed">
            <Group gap={6}>
              <IconDatabase size={14} />
              <Text size="sm">{total} file{total === 1 ? '' : 's'}</Text>
            </Group>
            <Group gap={6}>
              <IconServer size={14} />
              {/* The file count comes from the listing; the size only from the summary. */}
              <Text size="sm">{summary.data ? formatBytes(summary.data.totalSize) : '—'}</Text>
            </Group>
            <Text size="sm">
              {summary.data ? `${summary.data.dailyUploads} today · ${summary.data.userCount} user${summary.data.userCount === 1 ? '' : 's'}` : '—'}
            </Text>
            {query.owner && (
              <Badge size="sm" variant="light" ff="monospace" onClick={() => setQuery((q) => ({ ...q, owner: '', page: 1 }))} style={{ cursor: 'pointer' }} rightSection={<IconX size={10} />}>
                owner {shortNpub(query.owner)}
              </Badge>
            )}
          </Group>

          {summary.error && (
            <Alert color="red" variant="light">could not read this server's summary: {errorMessage(summary.error)}</Alert>
          )}

          <FileTable
            rows={rows}
            loading={content.isLoading}
            error={content.error}
            embedded
            emptyText={`no files${query.q || query.owner ? ' matching this filter' : ''}`}
            myPubkey={myPubkey}
            onRow={openRow}
          />

          <Group justify="flex-end">
            <Pagination size="sm" total={pageCount} value={query.page} onChange={setPage} />
          </Group>
        </>
      )}

      <BlobDrawer
        composeId={composeId}
        serverUrl={serverUrl}
        signer={signer.status === 'ready' ? signer.signer : null}
        row={selected}
        opened={drawerOpened}
        onClose={() => setDrawerOpened(false)}
        onFilterOwner={filterOwner}
        myPubkey={myPubkey}
      />

      <LoginDialog opened={loginOpened} onClose={() => setLoginOpened(false)} />
    </Stack>
  )
}

// ---------------------------------------------------------------------------
// "other servers" — deterministic primitives against an arbitrary server
// ---------------------------------------------------------------------------

/** Verify a single hash or blossom url against the server (BUD-01 — works everywhere). */
const Inspector = ({ serverUrl }: { serverUrl: string }) => {
  const [input, setInput] = useState('')
  const [submitted, setSubmitted] = useState<string | null>(null)
  const inspect = useInspect(serverUrl, submitted)

  const submit = () => setSubmitted(input.trim() || null)
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter') submit()
  }

  const result = inspect.data
  const url = result ? `${normalizeServerUrl(serverUrl)}/${result.sha256}` : null

  return (
    <Stack gap="sm">
      <Paper withBorder p="sm">
        <Stack gap="xs">
          <Text size="xs" c="dimmed">
            verify a file against this server by hash or url — works on every blossom server
          </Text>
          <Group gap="xs" wrap="nowrap">
            <TextInput
              value={input}
              onChange={(e) => setInput(e.currentTarget.value)}
              onKeyDown={onKeyDown}
              placeholder="sha256 or https://server/<hash>.png"
              size="xs"
              style={{ flex: 1 }}
              ff="monospace"
              error={inspect.error ? errorMessage(inspect.error) : undefined}
            />
            <Button size="xs" variant="light" onClick={submit}>verify</Button>
          </Group>
        </Stack>
      </Paper>

      {result && (
        <Paper withBorder p="sm">
          <Group gap="sm" wrap="nowrap" align="flex-start">
            <Box w={64} h={64} display="flex" style={{ alignItems: 'center', justifyContent: 'center', overflow: 'hidden', background: 'var(--mantine-color-default)' }}>
              {result.head.present && result.head.type?.startsWith('image/') && url
                ? <Box component="img" src={url} alt="" w={64} h={64} style={{ objectFit: 'cover' }} />
                : <Box c="dimmed">{typeGlyph(result.head.type)}</Box>}
            </Box>
            <Stack gap={4} style={{ flex: 1, minWidth: 0 }}>
              <Group gap="xs">
                <Badge size="sm" variant="light" color={result.head.present ? 'teal' : 'gray'}>
                  {result.head.present ? 'on server' : 'not found'}
                </Badge>
                {result.head.present && url && (
                  <>
                    <Anchor href={url} target="_blank" rel="noopener noreferrer" size="xs">open</Anchor>
                    <Anchor href={url} download size="xs">download</Anchor>
                  </>
                )}
              </Group>
              <Text ff="monospace" size="xs" style={{ overflowWrap: 'anywhere' }}>{result.sha256}</Text>
              {result.head.present && (
                <Text size="xs" c="dimmed">
                  {result.head.type ?? 'unknown type'}{result.head.size ? ` · ${formatBytes(result.head.size)}` : ''}
                </Text>
              )}
            </Stack>
          </Group>
        </Paper>
      )}
    </Stack>
  )
}

const OtherServerPane = ({ serverUrl }: { serverUrl: string }) => {
  const [query, setQuery] = useState<ExplorerQuery>(DEFAULT_EXPLORER_QUERY)
  const [selected, setSelected] = useState<ExplorerRow | null>(null)
  const [drawerOpened, setDrawerOpened] = useState(false)
  const [loginOpened, setLoginOpened] = useState(false)
  const signer = useSigner()
  const caps = useServerCapabilities(serverUrl, true)

  const canList = caps.data?.list === true
  const readySigner = signer.status === 'ready' ? signer.signer : null
  const list = useStandaloneList(serverUrl, readySigner, canList)

  const rows = useMemo(() => {
    const q = query.q.trim().toLowerCase()
    const filtered = (list.data ?? []).filter(
      (row) => !q || row.sha256.toLowerCase().includes(q) || (row.type ?? '').toLowerCase().includes(q),
    )
    const dir = query.dir === 'asc' ? 1 : -1
    return [...filtered].sort((a, b) => {
      if (query.sort === 'size') return ((a.size ?? 0) - (b.size ?? 0)) * dir
      if (query.sort === 'type') return (a.type ?? '').localeCompare(b.type ?? '') * dir
      if (query.sort === 'sha256') return a.sha256.localeCompare(b.sha256) * dir
      return ((a.uploaded ?? 0) - (b.uploaded ?? 0)) * dir
    })
  }, [list.data, query.q, query.sort, query.dir])

  const pageCount = Math.max(Math.ceil(rows.length / query.pageSize), 1)
  const page = Math.min(query.page, pageCount)
  const visible = rows.slice((page - 1) * query.pageSize, page * query.pageSize)
  const totalSize = rows.reduce((acc, r) => acc + (r.size ?? 0), 0)

  const openRow = (row: ExplorerRow) => {
    setSelected(row)
    setDrawerOpened(true)
  }
  const openLogin = () => setLoginOpened(true)
  const retryCaps = () => void caps.refetch()
  const capabilityLabel = caps.isLoading ? 'checking server…' : caps.error ? 'could not check this server' : canList ? 'this server allows listing' : 'no listing on this server'

  return (
    <Stack gap="sm">
      <Group gap="xs" wrap="wrap">
        <Chip size="xs" checked={false} onChange={() => {}} disabled>
          <Tooltip label="whether a server lists files is that server's choice" withArrow>
            <span>{capabilityLabel}</span>
          </Tooltip>
        </Chip>
        {signer.status === 'ready' ? (
          <Tooltip label={signer.signer.pubkey} withArrow>
            <Badge size="sm" variant="light" leftSection={<IconUserCheck size={12} />} styles={{ label: { textTransform: 'none' } }}>
              {shortNpub(signer.signer.pubkey)}
            </Badge>
          </Tooltip>
        ) : (
          <Button size="xs" variant="light" leftSection={<IconUser size={14} />} onClick={openLogin}>
            log in
          </Button>
        )}
        <UploadButton serverUrl={serverUrl} signer={readySigner} disabled={signer.status === 'loading'} onNeedLogin={openLogin} needLoginMessage={signerError(signer)} />
      </Group>

      {/* The verifier works on every blossom server, so it is always there. Only the optional
          listing depends on the check — and a failed check says so instead of claiming "no listing". */}
      {caps.error && (
        <Alert color="red" variant="light">
          <Group gap="xs" wrap="nowrap" align="flex-start">
            <Text size="sm" style={{ flex: 1 }}>could not check whether this server lists files: {errorMessage(caps.error)}</Text>
            <Button size="compact-xs" variant="light" onClick={retryCaps}>retry</Button>
          </Group>
        </Alert>
      )}
      {canList && (
        readySigner ? (
          <>
            <Toolbar query={query} setQuery={setQuery} />
            <Group gap="lg" wrap="wrap" c="dimmed">
              <Group gap={6}>
                <IconDatabase size={14} />
                <Text size="sm">{rows.length} file{rows.length === 1 ? '' : 's'}</Text>
              </Group>
              <Group gap={6}>
                <IconServer size={14} />
                <Text size="sm">{formatBytes(totalSize)}</Text>
              </Group>
            </Group>
            <FileTable
              rows={visible}
              loading={list.isLoading}
              error={list.error}
              embedded={false}
              emptyText="no blobs listed for your pubkey on this server"
              myPubkey={readySigner.pubkey}
              onRow={openRow}
            />
            <Group justify="flex-end">
              <Pagination size="sm" total={pageCount} value={page} onChange={(next) => setQuery((q) => ({ ...q, page: next }))} />
            </Group>
          </>
        ) : (
          <Alert variant="light" color="blue">
            this server allows listing — log in to browse the blobs it holds for your pubkey.
          </Alert>
        )
      )}

      <Inspector serverUrl={serverUrl} />

      <BlobDrawer
        composeId={null}
        serverUrl={serverUrl}
        signer={readySigner}
        row={selected}
        opened={drawerOpened}
        onClose={() => setDrawerOpened(false)}
        onFilterOwner={() => {}}
        myPubkey={readySigner?.pubkey ?? null}
      />
      <LoginDialog opened={loginOpened} onClose={() => setLoginOpened(false)} />
    </Stack>
  )
}

type TabValue = 'yours' | 'other'

/** One memory for both pickers: servers typed by hand, offered again next time. */
const SERVERS_STORAGE_KEY = 'blossom-explorer:servers'

/**
 * Two tabs, one job each. "your blossoms" are deployed by this relaykit and fully browsable
 * through the server's admin API; "other servers" get what the blossom spec allows anywhere
 * (verify a file, plus your own files if that server lists them).
 */
const Index = () => {
  const [searchParams, setSearchParams] = useSearchParams()
  const embedded = inDashboard()
  // Opened from a service page: that blossom, and only that one, is preselected in "yours".
  const preselectedServiceId = useRef(searchParams.get('serviceId')).current
  const preselectedServer = useRef(preselectedServiceId ? searchParams.get('server') : null).current
  const [tab, setTab] = useState<TabValue>(() => (preselectedServiceId ? 'yours' : searchParams.get('server') ? 'other' : 'yours'))
  const [yoursServer, setYoursServer] = useState(preselectedServiceId ? searchParams.get('server') ?? '' : '')
  const [otherServer, setOtherServer] = useState(preselectedServiceId ? '' : searchParams.get('server') ?? '')

  const api = useRelaykitApi()
  const services = useBlossomServices()
  const knownUrls = useMemo(() => (services.data ?? []).map((service) => service.url), [services.data])

  // Which relaykit service backs the server shown in "yours": from the services list, or the one
  // this view was opened with — never one service's id paired with a different server's url.
  const listedComposeId = services.data?.find((service) => service.url === yoursServer)?.composeId
  const composeId = listedComposeId ?? (yoursServer === preselectedServer ? (preselectedServiceId ?? undefined) : undefined)

  const activeServer = tab === 'yours' ? yoursServer : otherServer

  useEffect(() => {
    const params: Record<string, string> = {}
    if (activeServer) params.server = activeServer
    if (tab === 'yours' && composeId && yoursServer) params.serviceId = composeId
    setSearchParams(params, { replace: true })
  }, [activeServer, tab, composeId, yoursServer, setSearchParams])

  const changeTab = (value: string | null) => setTab((value ?? 'yours') as TabValue)

  const pick = (urls: string[]) => {
    const next = urls[0] ?? ''
    if (tab === 'yours') setYoursServer(next)
    else setOtherServer(next)
  }

  // Whichever box it was typed into, a server that's yours opens the full explorer and any
  // other server goes to the verifier. Until the services list has answered nothing can be
  // classified, so the url just stays where it was typed.
  const commitYours = (url: string) => {
    if (services.isLoading || services.isError || knownUrls.includes(url)) return
    setYoursServer('')
    setOtherServer(url)
    setTab('other')
  }
  const commitOther = (url: string) => {
    if (services.isLoading || services.isError || !knownUrls.includes(url)) return
    setYoursServer(url)
    setTab('yours')
  }

  return (
    <Stack gap="sm" p={embedded ? 'sm' : 'md'} mih="100vh">
      {!embedded && (
        <Group justify="space-between" wrap="wrap">
          <Title order={4}>blossom explorer</Title>
          <Anchor href="https://github.com/hzrd149/blossom" target="_blank" rel="noopener noreferrer" size="xs" c="dimmed">
            blossom · deterministic file tools
          </Anchor>
        </Group>
      )}

      <Tabs value={tab} onChange={changeTab}>
        <Tabs.List>
          <Tabs.Tab value="yours">your blossoms</Tabs.Tab>
          <Tabs.Tab value="other">other servers</Tabs.Tab>
        </Tabs.List>
      </Tabs>

      <RelayPillsInput
        single
        id={`blossom-server-${tab}`}
        scheme="https"
        value={activeServer ? [activeServer] : []}
        onChange={pick}
        onCommit={tab === 'yours' ? commitYours : commitOther}
        knownUrls={knownUrls}
        storageKey={SERVERS_STORAGE_KEY}
        placeholder={tab === 'yours' ? 'pick one of your blossoms' : 'blossom.example.com'}
      />

      {tab === 'yours' ? (
        api.status === 'error' ? (
          <Alert color="red" variant="light">{api.error}</Alert>
        ) : services.isError ? (
          <Alert color="red" variant="light">could not load your blossom services: {errorMessage(services.error)}</Alert>
        ) : !yoursServer ? (
          <Paper withBorder p="xl">
            <Text size="sm" c="dimmed" ta="center">
              {services.isLoading || knownUrls.length > 0 ? 'pick one of your blossoms above' : 'no blossom services in relaykit yet'}
            </Text>
          </Paper>
        ) : composeId ? (
          <Explorer key={composeId} composeId={composeId} serverUrl={yoursServer} />
        ) : services.isLoading ? (
          <Text size="sm" c="dimmed">loading your blossoms…</Text>
        ) : (
          <Text size="sm" c="dimmed">this server isn't one of your relaykit blossoms — use the other servers tab</Text>
        )
      ) : otherServer ? (
        <OtherServerPane key={otherServer} serverUrl={otherServer} />
      ) : (
        <Paper withBorder p="xl">
          <Text size="sm" c="dimmed" ta="center">enter a blossom server above</Text>
        </Paper>
      )}
    </Stack>
  )
}

const ExplorerApp = () => (
  <RelaykitApiProvider>
    <Index />
  </RelaykitApiProvider>
)

export default ExplorerApp
