// Styleguide: defaultRadius 0 everywhere (add any offender components below); controls on the
// same row must share identical sizing (same `size` prop) — never mix control sizes on a line.
// Button icon affordances: external-link = opens a dialog/modal (the standard, matching `repo ↗`),
// folder-open = native file picker. Chevron-down = inline dropdown only; "+" = create/add; no "…".
import type { CSSProperties } from 'react'
import { createTheme, type MantineColorsTuple, type MantineThemeOverride } from '@mantine/core'
import { APP_ACCENTS, RELAYKIT_BRAND } from './colors'

export type RelaykitThemeOptions = {
  primaryColor?: string
  extraColors?: Record<string, MantineColorsTuple>
}

const MONOSPACE =
  '"SFMono-Regular", Menlo, Monaco, Consolas, "Liberation Mono", "Courier New", monospace'

export const buildRelaykitTheme = (options: RelaykitThemeOptions = {}): MantineThemeOverride =>
  createTheme({
    primaryColor: options.primaryColor ?? 'relaykit',
    defaultRadius: 0,
    colors: {
      relaykit: RELAYKIT_BRAND,
      relayExplorer: APP_ACCENTS.relayExplorer,
      blossomExplorer: APP_ACCENTS.blossomExplorer,
      nsiteExplorer: APP_ACCENTS.nsiteExplorer,
      ...options.extraColors,
    },
    fontFamily: MONOSPACE,
    components: {
      Badge: {
        defaultProps: { radius: 0 },
        styles: { root: { textTransform: 'none' } },
      },
      Chip: {
        defaultProps: { radius: 0 },
        // standard chip height = --input-height-xs (30px) so chips pair with xs inputs on one row
        styles: { root: { '--chip-size': '30px' } as CSSProperties },
      },
      Pill: {
        defaultProps: { radius: 0, size: 'md' },
        styles: {
          root: {
            background: 'var(--mantine-primary-color-filled)',
            border: '1px solid var(--mantine-primary-color-filled)',
            color: 'var(--mantine-primary-color-contrast)',
            fontFamily: MONOSPACE,
            fontWeight: 600,
          },
          remove: {
            color: 'inherit',
          },
        },
      },
      PillsInput: {
        defaultProps: { radius: 0, size: 'md' },
      },
      Notification: {
        defaultProps: { radius: 0, color: options.primaryColor ?? 'relaykit', withBorder: true },
      },
      SegmentedControl: {
        defaultProps: { color: options.primaryColor ?? 'relaykit' },
      },
      NavLink: {
        defaultProps: { variant: 'light', color: options.primaryColor ?? 'relaykit' },
      },
    },
  })
