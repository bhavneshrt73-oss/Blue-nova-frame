import { useRef, useState } from 'react'
import { formatShort } from '../engine/timeline'

const KIND_LABEL = { video: 'Video', audio: 'Audio', image: 'Image' }

export default function MediaLibrary({ assets, onUpload, onAdd, onDelete, onAddText, busy }) {
  const inputRef = useRef(null)
  const [hovered, setHovered] = useState(null)

  const pick = () => inputRef.current?.click()

  const handleFiles = async (event) => {
    const files = Array.from(event.target.files || [])
    event.target.value = ''
    for (const file of files) {
      await onUpload(file)
    }
  }

  return (
    <aside className="library">
      <div className="panel-head">
        <h2>Media</h2>
        <button className="tl-btn" onClick={onAddText} title="Add a text clip at the playhead">
          + Text
        </button>
        <button className="tl-btn" onClick={pick} disabled={busy}>
          {busy ? 'Importing…' : 'Import'}
        </button>
        <input
          ref={inputRef}
          type="file"
          accept="video/*,audio/*,image/*"
          multiple
          hidden
          onChange={handleFiles}
        />
      </div>

      <div className="asset-list">
        {assets.map((asset) => (
          <div
            key={asset.id}
            className="asset"
            draggable
            onDragStart={(event) => {
              event.dataTransfer.setData('text/asset-id', asset.id)
              event.dataTransfer.effectAllowed = 'copy'
            }}
            onMouseEnter={() => setHovered(asset.id)}
            onMouseLeave={() => setHovered(null)}
            data-testid={`asset-${asset.id}`}
          >
            <div className="asset-thumb">
              {asset.thumb_url ? (
                <img src={asset.thumb_url} alt="" />
              ) : (
                <div className="asset-audio-glyph">
                  <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
                    <path
                      d="M4 12v1m4-5v9m4-12v15m4-11v7m4-4v1"
                      stroke="currentColor"
                      strokeWidth="1.8"
                      strokeLinecap="round"
                    />
                  </svg>
                </div>
              )}
              <span className="asset-duration">{formatShort(asset.duration)}</span>
            </div>
            <div className="asset-info">
              <span className="asset-name" title={asset.name}>
                {asset.name}
              </span>
              <span className="asset-meta">
                {KIND_LABEL[asset.kind] || asset.kind}
                {asset.kind === 'video' ? ` · ${asset.width}×${asset.height}` : ''}
              </span>
            </div>
            <div className="asset-actions">
              <button className="tl-btn" onClick={() => onAdd(asset.id)} title="Add to timeline at playhead">
                Add
              </button>
              {hovered === asset.id && (
                <button
                  className="icon-btn danger"
                  onClick={() => onDelete(asset.id)}
                  title="Remove media"
                  aria-label={`Remove ${asset.name}`}
                >
                  ×
                </button>
              )}
            </div>
          </div>
        ))}
        {!assets.length && (
          <button className="library-empty" onClick={pick}>
            Import video, audio or images to start editing
          </button>
        )}
      </div>
    </aside>
  )
}
