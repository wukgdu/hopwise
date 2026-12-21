import { createMemo, createSignal, For, Show } from 'solid-js';
import {
  simState, selectedNode, setSelectedNode, selectedTableKind, setSelectedTableKind,
  highlight, setHighlight, currentEvent, timeline, drawerCollapsed, setDrawerCollapsed,
  userSelectNode, userSelectTable,
} from '../../app/store.ts';
import { pick, t } from '../../i18n/lang.ts';
import { tableKindLabels, tableOrder } from '../../i18n/labels.ts';
import { createTable } from '../../engine/tables.ts';
import type { Row, TableKind } from '../../engine/types.ts';

export default function TablesPanel() {
  const [expandedRow, setExpandedRow] = createSignal<string | undefined>();

  const nodes = createMemo(() => {
    const st = simState();
    if (!st) return [];
    return Object.values(st.nodes);
  });

  const effectiveNodeId = createMemo(() => {
    const st = simState();
    if (!st) return undefined;
    const sel = selectedNode();
    if (sel && st.nodes[sel]) return sel;
    const ev = currentEvent();
    if (ev?.node && st.nodes[ev.node]) return ev.node;
    return Object.keys(st.nodes)[0];
  });

  const effectiveNode = createMemo(() => {
    const st = simState();
    const id = effectiveNodeId();
    return id && st ? st.nodes[id] : undefined;
  });

  const effectiveKind = createMemo<TableKind>(() => {
    const node = effectiveNode();
    const ev = currentEvent();
    if (selectedTableKind()) return selectedTableKind()!;
    if (ev?.table?.kind && ev.node === effectiveNodeId()) return ev.table.kind;
    const kinds = node ? Object.keys(node.tables) as TableKind[] : [];
    return kinds[0] ?? 'route';
  });

  const table = createMemo(() => {
    const node = effectiveNode();
    const kind = effectiveKind();
    return node?.tables[kind] ?? createTable(kind);
  });

  const columns = createMemo(() => {
    const tb = table();
    return tb.columns.length ? tb.columns : createTable(tb.kind).columns;
  });

  const changeInfo = createMemo(() => {
    const ev = currentEvent();
    const nodeId = effectiveNodeId();
    const kind = effectiveKind();
    if (!ev?.table || ev.table.kind !== kind) return { kind: undefined as 'insert' | 'update' | 'remove' | undefined, rowId: undefined as string | undefined, nodeId: undefined as string | undefined };
    if (ev.node !== nodeId) return { kind: undefined, rowId: undefined, nodeId: undefined };
    if (ev.kind === 'table.insert') return { kind: 'insert' as const, rowId: ev.table.rowId, nodeId: ev.node };
    if (ev.kind === 'table.update') return { kind: 'update' as const, rowId: ev.table.rowId, nodeId: ev.node };
    if (ev.kind === 'table.remove') return { kind: 'remove' as const, rowId: ev.table.rowId, nodeId: ev.node };
    return { kind: undefined, rowId: undefined, nodeId: undefined };
  });

  const removedRow = createMemo<Row | undefined>(() => {
    const info = changeInfo();
    if (info.kind !== 'remove' || !info.rowId) return undefined;
    const tl = timeline();
    const ev = currentEvent();
    if (!ev || !tl) return undefined;
    const evIndex = tl.events.findIndex((e) => e.id === ev.id);
    // scan backwards for latest row snapshot
    for (let i = evIndex; i >= 0; i--) {
      const e = tl.events[i];
      if (e.node !== info.nodeId || e.table?.kind !== effectiveKind()) continue;
      if (e.kind === 'table.insert' || e.kind === 'table.update') {
        const row = e.data?.row;
        if (row?.id === info.rowId) return row as Row;
      }
    }
    return { id: info.rowId, cells: {} };
  });

  const displayRows = createMemo<Row[]>(() => {
    const rows = [...table().rows];
    const info = changeInfo();
    if (info.kind === 'remove' && info.rowId && !rows.some((r) => r.id === info.rowId)) {
      const rr = removedRow();
      if (rr) rows.push(rr);
    }
    return rows;
  });

  function rowClass(row: Row): string {
    const info = changeInfo();
    const h = highlight();
    const cls: string[] = [];
    if (info.kind && info.rowId === row.id) {
      if (info.kind === 'insert') cls.push('row-insert');
      if (info.kind === 'update') cls.push('row-update');
      if (info.kind === 'remove') cls.push('row-remove');
    }
    if (h?.type === 'row' && h.table === effectiveKind() && h.id === row.id) cls.push('row-active');
    return cls.join(' ');
  }

  function selectRow(row: Row) {
    const nodeId = effectiveNodeId();
    setHighlight({ type: 'row', table: effectiveKind(), id: row.id, nodeId });
    setExpandedRow(expandedRow() === row.id ? undefined : row.id);
  }

  return (
    <div>
      <div class="inspector-head">
        <span>{t('selectNode')}</span>
        <select
          class="select"
          value={effectiveNodeId() ?? ''}
          onChange={(e) => {
            const id = e.currentTarget.value;
            userSelectNode(id);
            const st = simState();
            const node = st?.nodes[id];
            const ev = currentEvent();
            if (ev?.node === id && ev.table?.kind) userSelectTable(ev.table.kind);
            else if (node) {
              const first = Object.keys(node.tables)[0] as TableKind | undefined;
              if (first) userSelectTable(first);
            }
          }}
        >
          <For each={nodes()}>{(n) => <option value={n.id}>{n.label} ({n.kind === 'host' ? t('hostKind') : n.kind === 'switch' ? t('switchKind') : n.kind === 'router' ? t('routerKind') : t('vtepKind')})</option>}</For>
        </select>
        <span>{t('selectTable')}</span>
        <select
          class="select"
          value={effectiveKind()}
          onChange={(e) => userSelectTable(e.currentTarget.value as TableKind)}
          aria-label={t('selectTable')}
        >
          <For each={tableOrder}>{(k) => <option value={k}>{pick(tableKindLabels[k])}</option>}</For>
        </select>
        <Show when={changeInfo().kind}>
          <span class="badge" style={{ 'border-color': changeInfo().kind === 'remove' ? 'var(--danger)' : changeInfo().kind === 'update' ? 'var(--highlight)' : 'var(--primary)' }}>
            {changeInfo().kind === 'insert' ? t('added') : changeInfo().kind === 'update' ? t('modified') : t('removed')}
          </span>
        </Show>
      </div>
      <div class="table-wrap">
        <Show when={effectiveNode() && Object.keys(effectiveNode()!.tables).length > 0} fallback={<div class="stage-empty">{t('noTable')}</div>}>
          <Show when={displayRows().length > 0} fallback={<div class="stage-empty">{t('emptyTable')}</div>}>
            <table class="data-table">
            <thead>
              <tr>
                <For each={columns()}>{(c) => <th>{pick(c.name)}</th>}</For>
              </tr>
            </thead>
            <tbody>
              <For each={displayRows()}>
                {(row) => (
                  <>
                    <tr
                      class={rowClass(row)}
                      style={{ cursor: 'pointer' }}
                      onClick={() => selectRow(row)}
                    >
                      <For each={columns()}>
                        {(col) => <td class={col.mono ? 'mono-cell' : ''}>{row.cells[col.id] ?? ''}</td>}
                      </For>
                    </tr>
                    <Show when={expandedRow() === row.id}>
                      <tr>
                        <td colspan={Math.max(1, columns().length)}>
                          <div class="row-meta">
                            <div><strong>{t('source')}:</strong> {pick(row.meta?.source) ?? '—'}</div>
                            <div><strong>{t('reason')}:</strong> {pick(row.meta?.reason) ?? '—'}</div>
                            <div><strong>{t('rfc')}:</strong> <span class="mono-cell">{row.meta?.rfc ?? '—'}</span></div>
                          </div>
                        </td>
                      </tr>
                    </Show>
                  </>
                )}
              </For>
              </tbody>
            </table>
          </Show>
        </Show>
      </div>
    </div>
  );
}
