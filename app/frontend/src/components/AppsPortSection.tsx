import { useEffect, useState } from 'react';
import { Group, Text } from '@mantine/core';
import { RubixLoader, RubixLoaderColor } from '@samthomson/rubix-loader';
import { trpc } from '../trpc';
import { useRefreshServices } from '../contexts/RefreshServicesContext';
import { FormSection } from './FormSection';

const errorMessage = (error: unknown): string => (error instanceof Error ? error.message : String(error));

type AppServiceRow = { appPort?: number | null };

/**
 * Where apps live. Every installed app gets a port of its own from the block traefik publishes —
 * its own address, so the browser keeps each app's storage apart from the dashboard's and from
 * every other app's. Assigned automatically; shown here only so it isn't a mystery.
 */
export const AppsPortSection = () => {
  const { services } = useRefreshServices();
  const [range, setRange] = useState<{ start: number; end: number } | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        const { appsPorts } = await trpc.getRelaykitVersion.query();
        if (!alive) return;
        setRange(appsPorts);
        setError(null);
      } catch (e: unknown) {
        if (alive) setError(errorMessage(e));
      }
    };
    void load();
    return () => {
      alive = false;
    };
  }, []);

  return (
    <FormSection title="apps" description="each app gets its own address, kept apart from the dashboard and from other apps. ports are assigned automatically.">
      {error ? (
        <Text size="sm" c="red">could not load the apps ports: {error}</Text>
      ) : !range ? (
        <Group gap="xs">
          <RubixLoader size={16} colors={[RubixLoaderColor.RelayKit]} />
          <Text size="sm" c="dimmed">loading apps…</Text>
        </Group>
      ) : (
        <>
          <Text size="sm" ff="monospace">
            {window.location.protocol}//{window.location.hostname}:{range.start}–{range.end}
          </Text>
          <Text size="xs" c="dimmed">
            {(Array.isArray(services) ? (services as AppServiceRow[]) : []).filter((s) => s.appPort).length} of {range.end - range.start + 1} ports in use — uninstalling an app frees its port
          </Text>
        </>
      )}
    </FormSection>
  );
};
