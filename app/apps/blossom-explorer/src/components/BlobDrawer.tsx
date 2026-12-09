import { useState, type MouseEvent } from 'react'
import { ActionIcon, Anchor, Box, Button, CopyButton, Drawer, Group, Modal, Stack, Table, Text, Tooltip } from '@mantine/core'
import { notifications } from '@mantine/notifications'
import { IconCheck, IconCopy, IconExternalLink, IconPhotoOff, IconTrash } from '@tabler/icons-react'
import { formatBytes, formatExact, formatRelative } from '@/lib/formatBytes'
import type { Signer } from '@/lib/identity'
import { useAdminBlobDetail, useAdminDeleteBlob, useStandaloneDelete, shortNpub, type ExplorerRow } from '@/hooks/useBlossom'

interface BlobDrawerProps {
  /** Embedded mode: relaykit composeId of the service (admin detail + force delete). */
  composeId: string | null
  serverUrl: string
  /** Standalone mode: local signer for owner-scoped deletes. */
  signer: Signer | null
  row: ExplorerRow | null
  opened: boolean
  onClose: () => void
  onFilterOwner: (pubkey: string) => void
  /** The viewer's own pubkey — owners matching it are labelled "me". */
  myPubkey: string | null
}

const ext = (row: { type: string | null }): string => {
  const subtype = row.type?.split('/')[1]?.split(';')[0]
  return subtype ? `.${subtype}` : ''
}

export const Copyable = ({ text }: { text: string }) => (
  <CopyButton value={text} timeout={1500}>
    {({ copied, copy }) => {
      // Without this the click would also open the row the button sits in.
      const onClick = (event: MouseEvent<HTMLButtonElement>) => {
        event.stopPropagation()
        copy()
      }
      return (
        <Tooltip label={copied ? 'copied' : 'copy'} withArrow>
          <ActionIcon
            size="sm"
            variant={copied ? 'filled' : 'subtle'}
            onClick={onClick}
            color={copied ? 'teal' : undefined}
            aria-label="copy"
          >
            {copied ? <IconCheck size={14} /> : <IconCopy size={14} />}
          </ActionIcon>
        </Tooltip>
      )
    }}
  </CopyButton>
)

/** Label + value row; long values wrap anywhere and an optional copy button sits beside them. */
const MetaRow = ({ label, value, copy }: { label: string; value: React.ReactNode; copy?: string }) => (
  <Table.Tr>
    <Table.Td w={90} py={6} valign="top">
      <Text component="div" size="xs" c="dimmed" tt="uppercase">{label}</Text>
    </Table.Td>
    <Table.Td py={6} style={{ overflowWrap: 'anywhere' }}>
      <Group gap={6} wrap="nowrap" align="flex-start">
        <Box style={{ flex: 1, minWidth: 0 }}>
          <Text component="div" size="sm">{value}</Text>
        </Box>
        {copy && <Copyable text={copy} />}
      </Group>
    </Table.Td>
  </Table.Tr>
)

const Preview = ({ url, type }: { url: string; type: string | null }) => {
  if (type?.startsWith('image/')) {
    return <Box component="img" src={url} alt="" maw="100%" mah={320} mx="auto" style={{ objectFit: 'contain' }} />
  }
  if (type?.startsWith('video/')) {
    return <Box component="video" src={url} controls maw="100%" mah={320} mx="auto" bg="dark" />
  }
  if (type?.startsWith('audio/')) {
    return <Box component="audio" src={url} controls w="100%" />
  }
  return (
    <Box h={140} display="flex" style={{ alignItems: 'center', justifyContent: 'center' }}>
      <IconPhotoOff size={40} stroke={1} opacity={0.4} />
    </Box>
  )
}

/** Exact timestamp first, the friendly relative form beneath it in dim text. */
export const Stamp = ({ unixSeconds }: { unixSeconds: number }) => (
  <>
    <Box>{formatExact(unixSeconds)}</Box>
    <Text size="xs" c="dimmed">{formatRelative(unixSeconds)}</Text>
  </>
)

const ownerLabel = (pubkey: string, myPubkey: string | null): string =>
  myPubkey && pubkey === myPubkey ? 'me' : shortNpub(pubkey)

export const BlobDrawer = ({ composeId, serverUrl, signer, row, opened, onClose, onFilterOwner, myPubkey }: BlobDrawerProps) => {
  const [confirmDelete, setConfirmDelete] = useState(false)
  const embedded = !!composeId

  // Embedded mode fetches full detail (owners w/ timestamps, retention, reports) from the admin API.
  const detailQuery = useAdminBlobDetail(composeId ?? '', opened && row ? row.sha256 : null)
  const adminDelete = useAdminDeleteBlob(composeId ?? '')
  const standaloneDelete = useStandaloneDelete(serverUrl, signer)

  if (!row) return null

  const detail = detailQuery.data ?? null
  const deletion = embedded ? adminDelete : standaloneDelete
  const fileName = `${row.sha256}${ext(row)}`
  const owners = detail?.owners ?? []
  const expiresAt = detail?.retention.expiresAt ?? null

  const handleDelete = () => {
    deletion.mutate(row.sha256, {
      onSuccess: () => {
        setConfirmDelete(false)
        onClose()
        notifications.show({ title: 'blob deleted', message: '' })
      },
      onError: (error: Error) => {
        setConfirmDelete(false)
        notifications.show({ title: 'delete failed', message: error.message, color: 'red' })
      },
    })
  }

  return (
    <Drawer
      opened={opened}
      onClose={onClose}
      title={(
        <Group gap={6} wrap="nowrap">
          <Text ff="monospace" size="sm" truncate="end" style={{ maxWidth: 260 }}>{fileName}</Text>
          <Copyable text={row.sha256} />
        </Group>
      )}
      position="right"
      size="md"
      overlayProps={{ backgroundOpacity: 0.35 }}
    >
      <Stack gap="md">
        <Preview url={row.url} type={row.type} />

        <Group gap="xs">
          <Button size="xs" variant="light" component="a" href={row.url} target="_blank" rel="noopener noreferrer" leftSection={<IconExternalLink size={14} />}>
            open
          </Button>
          <Button size="xs" variant="light" component="a" href={row.url} download={fileName}>
            download
          </Button>
        </Group>

        <Table style={{ tableLayout: 'fixed' }}>
          <Table.Tbody>
            <MetaRow label="sha256" value={<Text ff="monospace" size="xs" span>{row.sha256}</Text>} copy={row.sha256} />
            <MetaRow
              label="url"
              value={<Anchor href={row.url} target="_blank" rel="noopener noreferrer" ff="monospace" size="xs" style={{ overflowWrap: 'anywhere' }}>{row.url}</Anchor>}
              copy={row.url}
            />
            <MetaRow label="size" value={row.size ? formatBytes(row.size) : '—'} />
            <MetaRow label="type" value={row.type ?? '—'} />
            {row.dim && <MetaRow label="dimensions" value={row.dim} />}
            <MetaRow label="uploaded" value={row.uploaded ? <Stamp unixSeconds={row.uploaded} /> : '—'} />
            {detail?.accessed != null && (
              <MetaRow label="accessed" value={<Stamp unixSeconds={detail.accessed} />} />
            )}
            {expiresAt != null && (
              <MetaRow label="expires" value={<Stamp unixSeconds={expiresAt} />} />
            )}
            {embedded && owners.length > 0 && (
              <MetaRow
                label="owners"
                value={(
                  <Stack gap={4} mt={2} mb={2}>
                    {owners.map(({ pubkey }) => (
                      <Group key={pubkey} gap={6} wrap="nowrap">
                        <Text ff="monospace" size="xs" c="dimmed">{ownerLabel(pubkey, myPubkey)}</Text>
                        <Copyable text={pubkey} />
                        <Anchor size="xs" component="button" type="button" onClick={() => onFilterOwner(pubkey)}>
                          filter
                        </Anchor>
                      </Group>
                    ))}
                  </Stack>
                )}
              />
            )}
          </Table.Tbody>
        </Table>

        {detailQuery.error && embedded && (
          <Text size="xs" c="red">{detailQuery.error instanceof Error ? detailQuery.error.message : 'detail fetch failed'}</Text>
        )}

        <Button size="xs" color="red" variant="light" leftSection={<IconTrash size={14} />} onClick={() => setConfirmDelete(true)} loading={deletion.isPending}>
          {embedded ? 'delete for everyone' : 'delete my blob'}
        </Button>
      </Stack>

      <Modal opened={confirmDelete} onClose={() => setConfirmDelete(false)} title="delete this blob?" size="sm" centered>
        <Stack gap="md">
          <Text size="sm" c="dimmed">
            {embedded
              ? 'force-deletes the blob from the server for every owner. this cannot be undone.'
              : 'deletes this blob with your nostr key. this cannot be undone.'}
          </Text>
          <Group justify="flex-end">
            <Button variant="default" onClick={() => setConfirmDelete(false)}>cancel</Button>
            <Button color="red" onClick={handleDelete}>delete</Button>
          </Group>
        </Stack>
      </Modal>
    </Drawer>
  )
}
