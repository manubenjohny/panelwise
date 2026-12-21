/**
 * Right-hand properties of a picture open on its own page: fit, crop, brightness and contrast,
 * splicing, scale bar, labels and marks.
 */
import { useMemo, useRef } from 'react';
import { panelPictureResolution, type ImagePanelContent, type LayoutPanel, type LayoutSpec } from '@sigcurve/stat-core';
import { useStudio } from '../../store/workspaceStore';
import { updatePictureEditor, usePictureEditor } from '../../store/pictureEditor';
import { withPictureContent } from '../../store/figurePicture';
import { PictureFields } from './PanelPropertiesCard';

export function PictureInspector({ layout, panel }: { layout: LayoutSpec; panel: LayoutPanel }) {
  const s = useStudio();
  const pe = usePictureEditor();
  const content = panel.content as ImagePanelContent;
  const assets = s.workspace.assets;
  const resolution = useMemo(() => panelPictureResolution(layout, panel, { assets }), [layout, panel, assets]);
  // A slider drag is one undo step and one line in the audit trail.
  const lastLevels = useRef<{ key: string; at: number } | null>(null);
  const onLevels = (next: ImagePanelContent, final: boolean, key: string) => {
    const now = Date.now();
    const last = lastLevels.current;
    const fresh = !last || last.key !== key || now - last.at > 1500;
    lastLevels.current = final ? null : { key, at: now };
    s.commitWorkspace(
      (prev) => ({ ...prev, layouts: prev.layouts.map((l) => (l.id === layout.id ? withPictureContent(l, panel.id, next, prev) : l)) }),
      fresh ? { action: 'edit_layout', targetId: layout.id, summary: 'Changed picture brightness / contrast' } : undefined,
      undefined,
      { coalesceKey: key },
    );
  };
  return (
    <div className="sc-inspector-scroll" data-testid="picture-inspector">
      <div style={{ padding: 12, display: 'flex', flexDirection: 'column', gap: 6 }}>
        <PictureFields
          content={content}
          assets={s.workspace.assets ?? []}
          onContent={(c, summary) => s.updateLayout(layout.id, (l) => withPictureContent(l, panel.id, c, s.workspace), summary)}
          onCrop={() => updatePictureEditor({ cropping: true, activeId: null, tool: 'select' })}
          labels={{ activeId: pe?.activeId ?? null, onActiveChange: (id) => updatePictureEditor({ activeId: id }) }}
          editing={{ layout, panelId: panel.id, onLevels }}
          resolution={resolution}
        />
      </div>
    </div>
  );
}
