// Styleguide: every corner is square. defaultRadius is 0 and that is the only allowed radius —
// never pass a non-zero `radius` prop and never set `border-radius` in inline styles (thumbnails,
// previews and images included). Add any offender components below.
// Controls on the same row must share identical sizing (same `size` prop) — never mix control
// sizes on a line. Inputs, buttons and chips use `xs` (30px); an icon button on such a row takes
// the numeric size 30, since none of ActionIcon's named sizes match it.
// Button icon affordances: external-link = opens a dialog/modal (the standard, matching `repo ↗`),
// folder-open = native file picker. Chevron-down = inline dropdown only; "+" = create/add; no "…".
import type { CSSProperties } from 'react'
import { createTheme, type MantineColorsTuple, type MantineThemeOverride } from '@mantine/core'
import { APP_ACCENTS, RELAYKIT_BRAND } from './colors'

export type RelaykitThemeOptions = {
  primaryColor?: string
  extraColors?: Record<string, MantineColorsTuple>
}

/** One toast position for every relaykit surface (dashboard + embedded apps). */
export const RELAYKIT_TOAST_POSITION = 'top-right' as const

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
        // long filenames/hashes wrap instead of overflowing the toast
        styles: { root: { maxWidth: '22rem' }, title: { overflowWrap: 'anywhere' }, description: { overflowWrap: 'anywhere' } },
      },
      SegmentedControl: {
        defaultProps: { color: options.primaryColor ?? 'relaykit' },
      },
      Card: {
        vars: () => ({
          root: {
            // the apps page: installed cards carry a tint of the brand, available ones stay neutral.
            // alpha tints, so they sit on the body in both color schemes
            '--card-bg-installed': `var(--mantine-color-${options.primaryColor ?? 'relaykit'}-light)`,
            '--card-bg-available': 'var(--mantine-color-gray-light)',
          } as CSSProperties,
        }),
      },
      NavLink: {
        defaultProps: { variant: 'light', color: options.primaryColor ?? 'relaykit' },
      },
    },
  })
