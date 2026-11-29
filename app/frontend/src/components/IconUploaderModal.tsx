import { useEffect, useMemo, useState } from 'react';
import { ActionIcon, Button, FileButton, Group, Image, Modal, Stack, Switch, Text } from '@mantine/core';
import { IconFolderOpen, IconX } from '@tabler/icons-react';
import { toast } from 'sonner';
import { useRefreshServices } from '../contexts/RefreshServicesContext';
import { BlossomServersField } from './PresetFieldInputs';
import { checkNostrExtension, signNostrEvent } from '../lib/nostr';

const MAX_ICON_DIM = 256
const UPLOAD_AUTH_KIND = 24242 // BUD-02/BUD-11 upload authorization

/** Compress to ≤256×256 webp for catalog display. Returns the original if the browser can't encode webp. */
const compressImage = async (input: File): Promise<File> => {
  const bitmap = await createImageBitmap(input);
  const scale = Math.min(1, MAX_ICON_DIM / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/webp', 0.9));
  if (!blob) return input;
  return new File([blob], input.name.replace(/\.\w+$/, '.webp'), { type: 'image/webp' });
};

export const IconUploaderModal = ({
  opened,
  onClose,
  onUploaded,
}: {
  opened: boolean;
  onClose: () => void;
  onUploaded: (url: string) => void;
}) => {
  const { services } = useRefreshServices();
  const [file, setFile] = useState<File | null>(null);
  const [serverCsv, setServerCsv] = useState('');
  const [compress, setCompress] = useState(true);
  const [uploading, setUploading] = useState(false);

  const blossomHosts = Array.from(
    new Set(
      (Array.isArray(services) ? services : [])
        .filter((s: { type?: string; domains?: { host: string }[] }) => s.type === 'blossom' && s.domains?.[0]?.host)
        .map((s: { domains: { host: string }[] }) => `https://${s.domains[0].host}`),
    ),
  );

  useEffect(() => {
    if (opened && !serverCsv && blossomHosts.length > 0) setServerCsv(blossomHosts.join(','));
  }, [opened, blossomHosts, serverCsv]);

  const previewUrl = useMemo(() => (file ? URL.createObjectURL(file) : null), [file]);
  useEffect(() => () => {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
  }, [previewUrl]);

  const target = serverCsv.split(',').map((s) => s.trim()).filter(Boolean)[0] ?? '';

  const upload = async () => {
    if (!file || !target) return;
    if (!(await checkNostrExtension())) {
      toast.error('a nostr extension (NIP-07) is required to sign the upload');
      return;
    }
    setUploading(true);
    try {
      const payload = compress ? await compressImage(file) : file;
      const hash = await crypto.subtle.digest('SHA-256', await payload.arrayBuffer());
      const x = Array.from(new Uint8Array(hash)).map((b) => b.toString(16).padStart(2, '0')).join('');
      const auth = await signNostrEvent({
        kind: UPLOAD_AUTH_KIND,
        created_at: Math.floor(Date.now() / 1000),
        tags: [
          ['t', 'upload'],
          ['expiration', String(Math.floor(Date.now() / 1000) + 600)],
          ['x', x],
        ],
        content: '',
      });
      const res = await fetch(`${target.replace(/\/$/, '')}/upload`, {
        method: 'PUT',
        headers: {
          Authorization: `Nostr ${btoa(JSON.stringify(auth))}`,
          'Content-Type': payload.type,
        },
        body: payload,
      });
      if (!res.ok) throw new Error(`${target} answered ${res.status}${res.headers.get('x-reason') ? `: ${res.headers.get('x-reason')}` : ''}`);
      const body = (await res.json()) as { url?: string; blob?: { url?: string } };
      const url = body.url ?? body.blob?.url ?? `${target.replace(/\/$/, '')}/${x}`;
      toast.success(`icon uploaded (${(payload.size / 1024).toFixed(0)}kb)`);
      onUploaded(url);
      onClose();
      setFile(null);
    } catch (e: unknown) {
      toast.error(`upload failed: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setUploading(false);
    }
  };

  return (
    <Modal opened={opened} onClose={onClose} title="upload icon" centered>
      <Stack gap="sm">
        <BlossomServersField
          label="blossom server"
          description="the first listed server receives the upload"
          value={serverCsv}
          onChange={setServerCsv}
        />

        {file && previewUrl ? (
          <Group gap="sm" align="center" wrap="nowrap">
            <Image src={previewUrl} h={72} w={72} fit="cover" style={{ border: '1px solid var(--mantine-color-dark-4)' }} />
            <Stack gap={2} style={{ flex: 1, minWidth: 0 }}>
              <Text size="sm" truncate>{file.name}</Text>
              <Text size="xs" c="dimmed">{(file.size / 1024).toFixed(0)}kb{compress ? ' → compressed on upload' : ''}</Text>
            </Stack>
            <ActionIcon variant="subtle" color="red" onClick={() => setFile(null)} aria-label="clear image">
              <IconX size={16} />
            </ActionIcon>
          </Group>
        ) : (
          <FileButton onChange={setFile} accept="image/*">
            {(props) => <Button {...props} variant="outline" color="relaykit" fullWidth rightSection={<IconFolderOpen size={14} />}>choose image</Button>}
          </FileButton>
        )}

        <Switch
          label="compress to webp (256×256 max)"
          description="recommended — keeps catalog events and pages light"
          checked={compress}
          onChange={(e) => setCompress(e.currentTarget.checked)}
        />
        <Group justify="flex-end">
          <Button variant="subtle" color="relaykit" onClick={onClose}>cancel</Button>
          <Button color="relaykit" disabled={!file || !target} loading={uploading} onClick={() => void upload()}>
            sign + upload
          </Button>
        </Group>
        <Text size="xs" c="dimmed">upload is authorized with a kind 24242 event signed by your browser key.</Text>
      </Stack>
    </Modal>
  );
};
