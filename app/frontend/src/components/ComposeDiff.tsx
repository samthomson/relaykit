import { useMemo } from 'react';
import { Badge, Box, Group, Paper, Stack, Text } from '@mantine/core';

/** Generic LCS walk: 'both' = kept, 'old' = only in a, 'new' = only in b. Inputs are
 * ~100 lines / ~20 tokens per line, so the O(n·m) tables are fine. */
const diffSeq = <T,>(a: T[], b: T[]): Array<{ kind: 'both' | 'old' | 'new'; a?: T; b?: T }> => {
  const m = a.length;
  const n = b.length;
  const dp: number[][] = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0));
  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  const ops: Array<{ kind: 'both' | 'old' | 'new'; a?: T; b?: T }> = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (a[i] === b[j]) {
      ops.push({ kind: 'both', a: a[i], b: b[j] });
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      ops.push({ kind: 'old', a: a[i] });
      i++;
    } else {
      ops.push({ kind: 'new', b: b[j] });
      j++;
    }
  }
  while (i < m) {
    ops.push({ kind: 'old', a: a[i] });
    i++;
  }
  while (j < n) {
    ops.push({ kind: 'new', b: b[j] });
    j++;
  }
  return ops;
};

type Row = { kind: 'ctx' | 'add' | 'del'; text: string };
/** One visual line of the side-by-side view: left = running, right = incoming. */
type SideRow = { left: Row | null; right: Row | null };
/** A word-run inside a changed line; hit = the part that actually changed. */
type Segment = { text: string; hit: boolean };
const diffRows = (a: string, b: string): Row[] =>
  diffSeq(a.split('\n'), b.split('\n')).map((op): Row => {
    if (op.kind === 'both') return { kind: 'ctx', text: String(op.a) };
    if (op.kind === 'old') return { kind: 'del', text: String(op.a) };
    return { kind: 'add', text: String(op.b) };
  });

/** Align del/add runs row-by-row so left and right columns stay in step. */
const toSideRows = (rows: Row[]): SideRow[] => {
  const out: SideRow[] = [];
  let idx = 0;
  while (idx < rows.length) {
    if (rows[idx].kind === 'ctx') {
      out.push({ left: rows[idx], right: rows[idx] });
      idx++;
      continue;
    }
    const dels: Row[] = [];
    const adds: Row[] = [];
    while (idx < rows.length && rows[idx].kind !== 'ctx') {
      (rows[idx].kind === 'del' ? dels : adds).push(rows[idx]);
      idx++;
    }
    for (let k = 0; k < Math.max(dels.length, adds.length); k++) {
      out.push({ left: dels[k] ?? null, right: adds[k] ?? null });
    }
  }
  return out;
};
const lineSegments = (oldLine: string | undefined, newLine: string | undefined, side: 'old' | 'new'): Segment[] =>
  // tokens split on whitespace AND path/tag separators (:, /, @, .) so e.g. only the
  // changed image tag gets accented, not the whole image reference
  diffSeq((oldLine ?? '').match(/[\s/:@.]+|[^\s/:@.]+/g) ?? [], (newLine ?? '').match(/[\s/:@.]+|[^\s/:@.]+/g) ?? [])
    .flatMap((op): Segment[] => {
      if (op.kind === 'both') return [{ text: String(side === 'old' ? op.a : op.b), hit: false }];
      return op.kind === side ? [{ text: String(side === 'old' ? op.a : op.b), hit: true }] : [];
    });

const LINE_TINT = {
  add: { color: 'var(--mantine-color-green-7)', background: 'rgba(37, 170, 96, 0.10)' },
  del: { color: 'var(--mantine-color-red-7)', background: 'rgba(222, 52, 75, 0.10)' },
  ctx: { color: 'var(--mantine-color-dimmed)' },
} as const;

const HIT_TINT = {
  add: { background: 'rgba(37, 170, 96, 0.34)', fontWeight: 600, borderRadius: 2 },
  del: { background: 'rgba(222, 52, 75, 0.32)', fontWeight: 600, borderRadius: 2 },
} as const;

const DiffCell = ({ row, counterpart }: { row: Row; counterpart: Row | null }) => {
  // Paired del↔add lines get word-level accents; unpaired lines are one whole change. The running
  // line is always the first argument, whichever side this cell is on.
  const [oldLine, newLine] = row.kind === 'del' ? [row.text, counterpart?.text] : [counterpart?.text, row.text];
  const segments =
    counterpart && (row.kind === 'del' || row.kind === 'add') && counterpart.kind !== 'ctx'
      ? lineSegments(oldLine, newLine, row.kind === 'del' ? 'old' : 'new')
      : [{ text: row.text, hit: false }];
  const prefix = row.kind === 'del' ? '-' : row.kind === 'add' ? '+' : ' ';
  return (
    <Box component="pre" px={6} style={{ margin: 0, fontSize: 11, lineHeight: 1.55, whiteSpace: 'pre-wrap', wordBreak: 'break-word', ...LINE_TINT[row.kind] }}>
      {prefix}
      {segments.map((seg, i) =>
        seg.hit ? (
          <span key={i} style={HIT_TINT[row.kind as 'add' | 'del']}>
            {seg.text}
          </span>
        ) : (
          seg.text
        ),
      )}
    </Box>
  );
};

/** Side-by-side git-style diff: left column = running compose, right = incoming. */
export const ComposeDiff = ({
  current,
  next,
  leftLabel,
  rightLabel,
}: {
  current: string;
  next: string;
  leftLabel: string;
  rightLabel: string;
}) => {
  const sideRows = useMemo(() => toSideRows(diffRows(current, next)), [current, next]);
  const adds = sideRows.filter((r) => r.right?.kind === 'add').length;
  const dels = sideRows.filter((r) => r.left?.kind === 'del').length;
  return (
    <Stack gap="xs">
      <Group gap="xs" wrap="wrap">
        <Badge variant="light" color="green" size="xs">+{adds}</Badge>
        <Badge variant="light" color="red" size="xs">-{dels}</Badge>
        {adds + dels === 0 && <Text size="xs" c="dimmed">identical</Text>}
      </Group>
      <Paper withBorder p="xs" style={{ overflow: 'auto', maxHeight: '48vh' }}>
        <Box style={{ display: 'grid', gridTemplateColumns: 'minmax(280px, 1fr) minmax(280px, 1fr)', minWidth: 560 }}>
          <Text size="xs" tt="uppercase" fw={700} c="dimmed" px={6} pb={4} style={{ borderBottom: '1px solid var(--mantine-color-default-border)' }}>{leftLabel}</Text>
          <Text size="xs" tt="uppercase" fw={700} c="dimmed" px={6} pb={4} style={{ borderBottom: '1px solid var(--mantine-color-default-border)' }}>{rightLabel}</Text>
          {sideRows.map((row, idx) => (
            <Box key={idx} style={{ display: 'contents' }}>
              {row.left ? <DiffCell row={row.left} counterpart={row.right} /> : <Box px={6} style={{ lineHeight: 1.55 }}>&nbsp;</Box>}
              {row.right ? <DiffCell row={row.right} counterpart={row.left} /> : <Box px={6} style={{ lineHeight: 1.55 }}>&nbsp;</Box>}
            </Box>
          ))}
        </Box>
      </Paper>
    </Stack>
  );
};
