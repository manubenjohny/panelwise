/**
 * Figure legend: a float-bar button opening a card where the legend is drafted from the
 * project, edited by hand and copied. Saved on the figure (`LayoutSpec.legend`).
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import type { LayoutSpec, SceneDocument } from '@sigcurve/stat-core';
import { draftFigureLegend } from '@sigcurve/stat-data';
import { useStudio } from '../../store/workspaceStore';
import { copyToClipboard, Icon } from '../UI';

function wordCount(text: string): number {
  const t = text.trim();
  return t ? t.split(/\s+/).length : 0;
}

export function FigureLegendCard({
  layout,
  buildScene,
  onOpen,
}: {
  layout: LayoutSpec;
  /** The figure as exported (no colour-blindness preview). */
  buildScene: () => SceneDocument;
  /** Called when the card opens (to close other menus). */
  onOpen?: () => void;
}) {
  const s = useStudio();
  const saved = layout.legend?.text ?? '';
  const [open, setOpen] = useState(false);
  const [text, setText] = useState(saved);
  const [confirmReplace, setConfirmReplace] = useState(false);
  const dirty = useRef(false);
  const wrapRef = useRef<HTMLDivElement | null>(null);

  // Follow the saved legend (another figure, undo) unless the user is typing.
  useEffect(() => {
    if (!dirty.current) setText(saved);
  }, [layout.id, saved]);

  const save = useCallback(
    (next: string, edited: boolean, summary?: string) => {
      s.updateLayout(
        layout.id,
        (l) => {
          const { legend: _old, ...rest } = l;
          return next.trim() ? { ...rest, legend: edited ? { text: next, edited: true } : { text: next } } : rest;
        },
        summary,
      );
    },
    [s, layout.id],
  );

  /** Save typed text (once, when leaving the box or closing the card). */
  const flush = useCallback(() => {
    if (!dirty.current) return;
    dirty.current = false;
    if (text !== saved) save(text, true, 'Edit figure legend');
  }, [text, saved, save]);

  const close = useCallback(() => {
    flush();
    setConfirmReplace(false);
    setOpen(false);
  }, [flush]);

  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (wrapRef.current && target && !wrapRef.current.contains(target)) close();
    };
    window.addEventListener('mousedown', onDown);
    return () => window.removeEventListener('mousedown', onDown);
  }, [open, close]);

  const draft = () => {
    setConfirmReplace(false);
    try {
      const ws = s.snapshot ? { ...s.workspace, computedSnapshot: s.snapshot } : s.workspace;
      const next = draftFigureLegend(ws, layout.id, { scene: buildScene() }).text;
      dirty.current = false;
      setText(next);
      save(next, false, saved ? 'Update figure legend from data' : 'Draft figure legend');
    } catch (err) {
      s.notify(`Could not draft the legend: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const edited = Boolean(layout.legend?.edited) || (dirty.current && text !== saved);
  const hasText = text.trim().length > 0;

  return (
    <div ref={wrapRef} className="sc-popover-wrap">
      <button
        type="button"
        className={`sc-float-btn ${open ? 'active' : ''}`}
        data-testid="figure-legend-btn"
        title="Write the figure legend"
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={() => {
          if (open) close();
          else {
            onOpen?.();
            setOpen(true);
          }
        }}
        style={{ padding: '0 8px', gap: 4 }}
      >
        <Icon name="file-text" size={12} />
        <span>Legend</span>
      </button>

      {open && (
        <div
          className="sc-popover-menu drop-up"
          role="dialog"
          aria-label="Figure legend"
          data-testid="figure-legend-card"
          style={{ width: 440, maxWidth: 'calc(100vw - 32px)', padding: 10, display: 'flex', flexDirection: 'column', gap: 8 }}
        >
          <div className="sc-row" style={{ justifyContent: 'space-between', gap: 8 }}>
            <div className="sc-popover-label" style={{ padding: 0 }}>
              Figure legend
            </div>
            <span style={{ fontSize: 11, color: 'var(--mute)' }} data-testid="figure-legend-words">
              {hasText ? `${wordCount(text)} words` : ''}
            </span>
          </div>

          <textarea
            className="sc-textarea"
            data-formatted-text="plain"
            data-testid="figure-legend-text"
            aria-label="Figure legend text"
            rows={11}
            value={text}
            placeholder="Draft the legend from the data, then edit it here."
            onChange={(e) => {
              dirty.current = true;
              setText(e.target.value);
            }}
            onBlur={flush}
            style={{ width: '100%', minHeight: 140, fontSize: 12, lineHeight: '18px' }}
          />

          {confirmReplace ? (
            <div
              className="sc-row"
              data-testid="figure-legend-replace-confirm"
              style={{
                gap: 8,
                padding: '6px 8px',
                borderRadius: 'var(--radius)',
                background: 'var(--warning-bg)',
                border: '1px solid var(--warning-line)',
                fontSize: 12,
              }}
            >
              <span style={{ flex: 1 }}>Replace your edited legend with a new draft?</span>
              <button type="button" className="sc-btn sc-btn-sm" data-testid="figure-legend-replace-cancel" onClick={() => setConfirmReplace(false)}>
                Keep mine
              </button>
              <button type="button" className="sc-btn sc-btn-primary sc-btn-sm" data-testid="figure-legend-replace-yes" onClick={draft}>
                Replace
              </button>
            </div>
          ) : null}

          <div className="sc-row" style={{ justifyContent: 'space-between', gap: 8 }}>
            <button
              type="button"
              className="sc-btn sc-btn-sm"
              data-testid="figure-legend-draft"
              title={hasText ? 'Write the legend again from the current data, tests and figure' : 'Write a legend from the data, tests and figure'}
              onClick={() => {
                if (hasText && edited) setConfirmReplace(true);
                else draft();
              }}
            >
              <Icon name="wand" size={12} />
              <span>{hasText ? 'Update from data' : 'Draft legend'}</span>
            </button>
            <div className="sc-row" style={{ gap: 6 }}>
              <span style={{ fontSize: 11, color: 'var(--mute)' }}>{layout.legend?.edited ? 'Edited' : hasText ? 'Drafted' : ''}</span>
              <button
                type="button"
                className="sc-btn sc-btn-sm"
                data-testid="figure-legend-copy"
                disabled={!hasText}
                onClick={() => {
                  void copyToClipboard(text).then((ok) => s.notify(ok ? 'Legend copied' : 'Could not copy the legend'));
                }}
              >
                <Icon name="copy" size={12} />
                <span>Copy</span>
              </button>
            </div>
          </div>
          <div style={{ fontSize: 11, color: 'var(--mute)', lineHeight: '15px' }}>
            Check the wording before you submit. The legend is saved with the figure and goes into its source data.
          </div>
        </div>
      )}
    </div>
  );
}
