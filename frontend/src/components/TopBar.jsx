export default function TopBar({ project, render, onExport, onRename }) {
  const exporting = render && (render.status === 'queued' || render.status === 'running')
  const progress = Math.round((render?.progress || 0) * 100)

  return (
    <header className="topbar">
      <div className="brand">
        <span className="brand-mark" aria-hidden="true" />
        <div className="brand-text">
          <strong>Blue Nova Frame</strong>
          <span>timeline engine · ffmpeg</span>
        </div>
      </div>

      <div className="topbar-mid">
        <input
          className="project-name"
          defaultValue={project.name}
          key={project.name}
          onBlur={(event) => {
            const value = event.target.value.trim()
            if (value && value !== project.name) onRename(value)
          }}
          aria-label="Project name"
        />
        <span className="chip">
          {project.width}×{project.height}
        </span>
        <span className="chip">{Math.round(project.fps)} fps</span>
      </div>

      <div className="topbar-right">
        {exporting && (
          <div className="export-progress">
            <div className="bar">
              <i style={{ width: `${progress}%` }} />
            </div>
            <span>{progress}%</span>
          </div>
        )}
        {render?.status === 'done' && (
          <a className="tl-btn success" href={render.download_url} download>
            Download MP4
          </a>
        )}
        {render?.status === 'failed' && (
          <span className="export-error" title={render.error || ''}>
            Export failed
          </span>
        )}
        <button className="export-btn" onClick={onExport} disabled={exporting}>
          {exporting ? 'Exporting…' : 'Export MP4'}
        </button>
      </div>
    </header>
  )
}
