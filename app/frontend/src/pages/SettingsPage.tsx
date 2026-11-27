import { useEffect, useState } from 'react';
import { Badge, Button, Group, Stack, Text } from '@mantine/core';
import { RubixLoader, RubixLoaderColor } from '@samthomson/rubix-loader';
import { toast } from 'sonner';
import { trpc } from '../trpc';
import { CopyControl } from '../components/CopyControl';
import { FormSection } from '../components/FormSection';
import { RelaysField } from '../components/PresetFieldInputs';
import { type CatalogSettings } from '../../../shared/preset-events';

/** Relaykit instance settings: identity + the local catalog relay list. */
export const SettingsPage = () => {
  const [settings, setSettings] = useState<CatalogSettings | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [relayText, setRelayText] = useState('');
  const [saving, setSaving] = useState(false);

  const load = async () => {
    try {
      const result = await trpc.getCatalogSettings.query();
      setSettings(result);
      setRelayText(result.localRelays.join(','));
      setError(null);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const saveRelays = async () => {
    if (!settings) return;
    setSaving(true);
    try {
      const relays = relayText.split(',').map((s) => s.trim()).filter(Boolean);
      if (!relays.every((u) => /^wss?:\/\//.test(u))) {
        toast.error('relays must be ws:// or wss:// urls');
        return;
      }
      await trpc.setCatalogRelays.mutate({ relays });
      toast.success('relay list saved');
      await load();
    } catch (e: unknown) {
      toast.error(`save failed: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setSaving(false);
    }
  };

  if (error) {
    return <Text c="red" size="sm">{error}</Text>;
  }
  if (!settings) {
    return (
      <Stack align="center" gap="sm" py="xl">
        <RubixLoader size={96} colors={[RubixLoaderColor.RelayKit]} speed={1.35} />
        <Text size="sm" c="dimmed">loading settings…</Text>
      </Stack>
    );
  }

  return (
    <Stack gap="md" maw={720}>
      <FormSection title="identity" description="the nostr key this relaykit instance belongs to.">
        <Group gap="xs" wrap="nowrap">
          <Text size="sm" ff="monospace" style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
            {settings.ownerNpub ?? 'not set'}
          </Text>
          {settings.ownerNpub && <CopyControl text={settings.ownerNpub} onCopy={(t) => { navigator.clipboard.writeText(t); toast.success('copied'); }} />}
        </Group>
      </FormSection>

      <FormSection
        title="catalog relays"
        description="local to this instance — where the nostr preset catalog is fetched from. relaykit's own relay is always included."
      >
        <Stack gap="sm">
          <Group gap="xs">
            {settings.defaultRelays.map((relay) => (
              <Badge key={relay} variant="light" color="relaykit" size="sm">{relay}</Badge>
            ))}
          </Group>
          <RelaysField
            label="extra catalog relays"
            description="saved on this relaykit instance — nothing is published. your nip-65 read relays are offered as suggestions."
            extraKnownUrls={settings.relaySuggestions}
            value={relayText}
            onChange={setRelayText}
          />
          <Group justify="flex-end">
            <Button color="relaykit" loading={saving} onClick={() => void saveRelays()}>
              save
            </Button>
          </Group>
        </Stack>
      </FormSection>
    </Stack>
  );
};
