import { useCallback, useEffect, useMemo, useState } from 'react'
import { api } from './api'
import { defaultClipDuration, displayTracks, freeStart, totalDuration } from './engine/timeline'
import { usePlaybackEngine } from './engine/usePlaybackEngine'
import MediaLibrary from './components/MediaLibrary'
import PreviewPlayer from './components/PreviewPlayer'
import Timeline from './components/Timeline'
import Inspector from './components/Inspector'
import TopBar from './components/TopBar'

const ZOOM_STEPS = [20, 30, 44, 64, 92, 130, 180]

export default function App() {
  const [project, setProject] = useState(null)
  const [assets, setAssets] = useState([])
  const [selectedId, setSelectedId] = useState(null)
  const [zoom, setZoom] = useState(64)
  const [render, setRender] = useState(null)
  const [uploading, setUploading] = useState(false)
  const [error, setError] = useState('')

  const tracks = project?.tracks || []
  const total = useMemo(() => totalDuration(tracks), [tracks])
  const engine = usePlaybackEngine(total)
  const projectId = project?.id

  const assetsById = useMemo(
    () => Object.fromEntries(assets.map((asset) => [asset.id, asset])),
    [assets]
  )

  const selectedClip = useMemo(() => {
    if (!selectedId) return null
    for (const track of tracks) {
      const found = track.clips.find((clip) => clip.id === selectedId)
      if (found) return found
    }
    return null
  }, [tracks, selectedId])

  const refresh = useCallback(async () => {
    if (!projectId) return
    setProject(await api.getProject(projectId))
  }, [projectId])

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      try {
        let list = await api.listProjects()
        if (!list.length) {
          await api.createProject({ name: 'Untitled Project' })
          list = await api.listProjects()
        }
        const [detail, assetList] = await Promise.all([
          api.getProject(list[0].id),
          api.listAssets(),
        ])
        if (cancelled) return
        setProject(detail)
        setAssets(assetList)
      } catch (err) {
        if (!cancelled) setError(err.message)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    if (!error) return undefined
    const timer = setTimeout(() => setError(''), 6000)
    return () => clearTimeout(timer)
  }, [error])

  useEffect(() => {
    if (!render || (render.status !== 'queued' && render.status !== 'running')) return undefined
    const timer = setInterval(async () => {
      try {
        setRender(await api.getRender(render.id))
      } catch (err) {
        setError(err.message)
      }
    }, 700)
    return () => clearInterval(timer)
  }, [render?.id, render?.status]) // eslint-disable-line react-hooks/exhaustive-deps

  const guard = async (action) => {
    try {
      await action()
    } catch (err) {
      setError(err.message)
    }
  }

  const trackFor = (assetKind) => {
    const wanted = assetKind === 'audio' ? 'audio' : 'video'
    return (
      tracks
        .filter((track) => track.kind === wanted)
        .sort((a, b) => (a.position || 0) - (b.position || 0))[0] || null
    )
  }

  const addAsset = (assetId, trackId, atTime) =>
    guard(async () => {
      const asset = assetsById[assetId]
      if (!asset) return
      const wantedKind = asset.kind === 'audio' ? 'audio' : 'video'
      let track = trackId ? tracks.find((item) => item.id === trackId) : null
      if (!track || track.kind !== wantedKind) track = trackFor(asset.kind)
      if (!track) {
        await api.createTrack(projectId, wantedKind)
        const fresh = await api.getProject(projectId)
        setProject(fresh)
        track = fresh.tracks
          .filter((item) => item.kind === wantedKind)
          .sort((a, b) => (a.position || 0) - (b.position || 0))[0]
      }
      const duration = defaultClipDuration(asset)
      const start = freeStart(track, atTime ?? engine.playhead, duration)
      const clip = await api.createClip({
        track_id: track.id,
        asset_id: assetId,
        start,
        duration,
        in_point: 0,
        speed: 1,
        volume: 1,
      })
      await refresh()
      setSelectedId(clip.id)
    })

  const addText = () =>
    guard(async () => {
      let track = tracks
        .filter((item) => item.kind === 'text')
        .sort((a, b) => (a.position || 0) - (b.position || 0))[0]
      if (!track) {
        await api.createTrack(projectId, 'text')
        const fresh = await api.getProject(projectId)
        setProject(fresh)
        track = fresh.tracks
          .filter((item) => item.kind === 'text')
          .sort((a, b) => (a.position || 0) - (b.position || 0))[0]
      }
      const clip = await api.createClip({
        track_id: track.id,
        kind: 'text',
        start: engine.playhead,
        duration: 4,
        text: 'Your text here',
        style: { font_size: 72, color: '#ffffff', x: 0.5, y: 0.5 },
      })
      await refresh()
      setSelectedId(clip.id)
    })

  const patchClip = (id, patch) =>
    guard(async () => {
      await api.patchClip(id, patch)
      await refresh()
    })

  const deleteClip = (id) =>
    guard(async () => {
      await api.deleteClip(id)
      if (selectedId === id) setSelectedId(null)
      await refresh()
    })

  const splitClip = () =>
    guard(async () => {
      if (!selectedClip) return
      const at = engine.playhead
      if (at <= selectedClip.start + 0.1 || at >= selectedClip.start + selectedClip.duration - 0.1) {
        setError('Move the playhead inside the selected clip to split it.')
        return
      }
      await api.splitClip(selectedClip.id, at)
      await refresh()
    })

  const addTrack = (kind) =>
    guard(async () => {
      await api.createTrack(projectId, kind)
      await refresh()
    })

  const deleteTrack = (id) =>
    guard(async () => {
      await api.deleteTrack(id)
      setSelectedId(null)
      await refresh()
    })

  const patchProject = (patch) =>
    guard(async () => {
      setProject(await api.patchProject(projectId, patch))
    })

  const upload = (file) =>
    guard(async () => {
      setUploading(true)
      try {
        await api.uploadAsset(file)
        setAssets(await api.listAssets())
      } finally {
        setUploading(false)
      }
    })

  const removeAsset = (id) =>
    guard(async () => {
      await api.deleteAsset(id)
      setAssets((prev) => prev.filter((asset) => asset.id !== id))
      setSelectedId(null)
      await refresh()
    })

  const exportProject = () =>
    guard(async () => {
      const job = await api.render(projectId)
      setRender(job)
    })

  const changeZoom = (direction) => {
    const index = ZOOM_STEPS.findIndex((step) => step >= zoom)
    const current = index === -1 ? ZOOM_STEPS.length - 1 : index
    setZoom(ZOOM_STEPS[Math.max(0, Math.min(ZOOM_STEPS.length - 1, current + direction))])
  }

  useEffect(() => {
    const onKey = (event) => {
      const tag = (event.target.tagName || '').toLowerCase()
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || event.target.isContentEditable) return
      if (event.code === 'Space') {
        event.preventDefault()
        engine.toggle()
      } else if (event.key === 's' || event.key === 'S') {
        splitClip()
      } else if (event.key === 'Delete' || event.key === 'Backspace') {
        if (selectedId) {
          event.preventDefault()
          deleteClip(selectedId)
        }
      } else if (event.key === 'Escape') {
        setSelectedId(null)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }) // eslint-disable-line react-hooks/exhaustive-deps

  if (!project) {
    return (
      <div className="boot">
        <div className="boot-mark" />
        <p>{error || 'Starting the engine…'}</p>
      </div>
    )
  }

  return (
    <div className="app">
      <TopBar
        project={project}
        render={render}
        onExport={exportProject}
        onRename={(name) => patchProject({ name })}
      />

      {error && (
        <div className="error-banner" role="alert">
          {error}
          <button className="icon-btn" onClick={() => setError('')} aria-label="Dismiss">
            ×
          </button>
        </div>
      )}

      <div className="workspace">
        <MediaLibrary
          assets={assets}
          onUpload={upload}
          onAdd={(id) => addAsset(id)}
          onDelete={removeAsset}
          onAddText={addText}
          busy={uploading}
        />
        <PreviewPlayer
          project={project}
          tracks={tracks}
          playhead={engine.playhead}
          playing={engine.playing}
          total={total}
          onToggle={engine.toggle}
          onSeek={engine.seek}
        />
        <Inspector
          project={project}
          clip={selectedClip}
          asset={selectedClip?.asset_id ? assetsById[selectedClip.asset_id] : null}
          onPatchClip={patchClip}
          onPatchProject={patchProject}
        />
      </div>

      <Timeline
        tracks={displayTracks(tracks)}
        assetsById={assetsById}
        total={total}
        playhead={engine.playhead}
        pps={zoom}
        selectedId={selectedId}
        onSeek={engine.seek}
        onSelect={setSelectedId}
        onPatchClip={patchClip}
        onDeleteClip={deleteClip}
        onSplitClip={splitClip}
        onAddTrack={addTrack}
        onDeleteTrack={deleteTrack}
        onDropAsset={(assetId, trackId, time) => addAsset(assetId, trackId, time)}
        onZoom={changeZoom}
      />
    </div>
  )
}
