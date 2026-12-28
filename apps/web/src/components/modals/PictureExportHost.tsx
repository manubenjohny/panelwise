/**
 * The "picture at another resolution" dialog, opened from the menus with `openPictureExport`:
 * exports the graph or figure the menus would export.
 */
import { useExportActions } from '../../store/exportActions';
import { useStudio } from '../../store/workspaceStore';
import { closePictureExport, PictureExportDialog, usePictureExportTarget } from '../PictureExport';

export function PictureExportHost() {
  const st = usePictureExportTarget();
  const ex = useExportActions();
  const s = useStudio();
  if (!st.target) return null;
  const subject = st.target === 'figure' ? (ex.figure ?? s.workspace.layouts[0]) : (ex.graph ?? s.workspace.plots[0]);
  if (!subject) return null;
  return (
    <PictureExportDialog
      key={st.nonce}
      target={st.target}
      name={subject.name}
      widthMm={subject.widthMm}
      heightMm={subject.heightMm}
      onExport={st.target === 'figure' ? ex.exportFigure : ex.exportGraph}
      close={closePictureExport}
    />
  );
}
