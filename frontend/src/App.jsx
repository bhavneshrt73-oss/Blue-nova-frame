import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { api } from './api'
import { DEFAULT_TRANSFORM } from './engine/keyframes'
import {
  defaultClipDuration,
  displayTracks,
  freeStart,
  projectRange,
  totalDuration,
} from './engine/timeline'
import { usePlaybackEngine } from './engine/usePlaybackEngine'
import MediaLibrary from './components/MediaLibrary'
import PreviewPlayer from './components/PreviewPlayer'
import Timeline from './components/Timeline'
import Inspector from './components/Inspector'
import TopBar from './components/TopBar'

const ZOOM_STEPS = [16, 24, 34, 48, 64, 92, 130, 180]
const MARKER_COLORS = ['#fbbf24', '#8ab4ff', '#34d399', '#f472b6', '#c084fc']

const clone = (value) => JSON.parse(JSON.stringify(value))

const snapshotOf = (project) =>
  project
    ? clone({
        tracks: project.tracks,
        markers: project.markers || [],
        in_point: project.in_point || 0,
        out_point: project.out_point ?? null,
      })
    : null

const mergeClipPatch = (clip, patch) => ({
  ...clip,
  ...patch,
  transform: patch.transform
    ? { ...(clip.transform || {}), ...patch.transform }
    : clip.transform,
  style: patch.style ? { ...(clip.style || {}), ...patch.style } : clip.style,
  transition: patch.transition
    ? { ...(clip.transition || {}), ...patch.transition }
    : clip.transition,
})

export default function App() {
  const [project, setProject] = useState(null)
  const [assets, setAssets] = useState([])
  const [selectedId, setSelectedId] = useState(null)
  const [selectedTrackId, setSelectedTrackId] = useState(null)
  const [zoom, setZoom] = useState(64)
  const [render, setRender] = useState(null)
  const [uploading, setUploading] = useState(false)
  const [error, setError] = useState('')
  const [tool, setTool] = useState('select')
  const [snapEnabled, setSnapEnabled] = useState(true)
  const [loop, setLoop] = useState(false)
  const [historyVersion, setHistoryVersion] = useState(0)

  const projectRef = useRef(null)
  projectRef.current = project
  const committedRef = useRef(null)
  const historyRef = useRef({ past: [], future: [] })

  const tracks = project?.tracks || []
  const total = useMemo(() => totalDuration(tracks), [tracks])
  const range = useMemo(() => projectRange(project, tracks), [project, tracks])
  const engine = usePlaybackEngine(total, {
    inPoint: range.start,
    outPoint: range.stop,
    loop,
  })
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

  const selectedClipTrack = useMemo(
    () => (selectedClip ? tracks.find((track) => track.id === selectedClip.track_id) || null : null),
    [tracks, selectedClip]
  )

  const selectedTrack = useMemo(
    () => tracks.find((track) => track.id === selectedTrackId) || null,
    [tracks, selectedTrackId]
  )

  const guard = useCallback(async (action) => {
    try {
      await action()
    } catch (err) {
      setError(err.message)
    }
  }, [])

  const commitProjectState = useCallback((next) => {
    setProject(next)
    committedRef.current = snapshotOf(next)
  }, [])

  const pushHistory = useCallback(() => {
    const snap = committedRef.current
    if (!snap) return
    const history = historyRef.current
    history.past.push(clone(snap))
    if (history.past.length > 100) history.past.shift()
    history.future = []
    setHistoryVersion((value) => value + 1)
  }, [])

  const refresh = useCallback(async () => {
    if (!projectId) return
    const fresh = await api.getProject(projectId)
    commitProjectState(fresh)
  }, [projectId, commitProjectState])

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
        commitProjectState(detail)
        setAssets(assetList)
      } catch (err) {
        if (!cancelled) setError(err.message)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [commitProjectState])

  useEffect(() => {
    if (!error) return undefined
    const timer = setTimeout(() => setError(''), 7000)
    return () => clearTimeout(timer)
  }, [error])

  useEffect(() => {
    if (!selectedId) return
    if (!selectedClip) setSelectedId(null)
  }, [selectedId, selectedClip])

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

  // ------------------------------------------------------------------ selection

  const selectClip = (id, trackId) => {
    setSelectedId(id)
    if (trackId) setSelectedTrackId(trackId)
    else if (!id) setSelectedTrackId(null)
  }

  const selectTrack = (id) => {
    setSelectedTrackId(id)
    setSelectedId(null)
  }

  // ------------------------------------------------------------------ project

  const patchProject = (patch) =>
    guard(async () => {
      pushHistory()
      const fresh = await api.patchProject(projectId, patch)
      commitProjectState(fresh)
    })

  const setIn = (time) =>
    guard(async () => {
      pushHistory()
      const patch = { in_point: Math.max(0, time) }
      if (project.out_point != null && time >= project.out_point) {
        patch.out_point = Math.min(total, time + 0.05)
      }
      const fresh = await api.patchProject(projectId, patch)
      commitProjectState(fresh)
    })

  const setOut = (time) =>
    guard(async () => {
      pushHistory()
      const inPoint = project.in_point || 0
      const fresh = await api.patchProject(projectId, {
        out_point: Math.max(inPoint + 0.05, time),
      })
      commitProjectState(fresh)
    })

  const clearRange = () =>
    guard(async () => {
      pushHistory()
      const fresh = await api.patchProject(projectId, { in_point: 0, out_point: null })
      commitProjectState(fresh)
    })

  // ------------------------------------------------------------------- history

  const undo = () =>
    guard(async () => {
      const history = historyRef.current
      if (!history.past.length) return
      const current = committedRef.current
      const previous = history.past.pop()
      if (current) history.future.push(current)
      const fresh = await api.replaceState(projectId, previous)
      commitProjectState(fresh)
      setHistoryVersion((value) => value + 1)
    })

  const redo = () =>
    guard(async () => {
      const history = historyRef.current
      if (!history.future.length) return
      const current = committedRef.current
      const next = history.future.pop()
      if (current) history.past.push(current)
      const fresh = await api.replaceState(projectId, next)
      commitProjectState(fresh)
      setHistoryVersion((value) => value + 1)
    })

  // --------------------------------------------------------------------- clips

  const previewClip = (id, patch) =>
    setProject((prev) =>
      prev
        ? {
            ...prev,
            tracks: prev.tracks.map((track) => ({
              ...track,
              clips: track.clips.map((clip) =>
                clip.id === id ? mergeClipPatch(clip, patch) : clip
              ),
            })),
          }
        : prev
    )

  const patchClip = (id, patch) =>
    guard(async () => {
      pushHistory()
      await api.patchClip(id, patch)
      await refresh()
    })

  const deleteClip = (id) =>
    guard(async () => {
      pushHistory()
      await api.deleteClip(id)
      if (selectedId === id) setSelectedId(null)
      await refresh()
    })

  const rippleDelete = (id) =>
    guard(async () => {
      pushHistory()
      await api.rippleDelete(id)
      if (selectedId === id) setSelectedId(null)
      await refresh()
    })

  const duplicateClip = (id) =>
    guard(async () => {
      pushHistory()
      const cloneClip = await api.duplicateClip(id)
      await refresh()
      selectClip(cloneClip.id, cloneClip.track_id)
    })

  const reverseClip = (id) =>
    guard(async () => {
      pushHistory()
      await api.reverseClip(id)
      await refresh()
    })

  const splitClipAt = (id, at) =>
    guard(async () => {
      const clip = tracks.flatMap((track) => track.clips).find((row) => row.id === id)
      if (!clip) return
      if (at <= clip.start + 0.1 || at >= clip.start + clip.duration - 0.1) {
        setError('Cut point must be inside the clip.')
        return
      }
      pushHistory()
      await api.splitClip(id, at)
      await refresh()
    })

  const splitSelected = () => {
    if (!selectedClip) return
    splitClipAt(selectedClip.id, engine.playhead)
  }

  const slideClip = (id, delta) =>
    guard(async () => {
      pushHistory()
      await api.slideClip(id, delta)
      await refresh()
    })

  // -------------------------------------------------------------------- tracks

  const previewTrack = (id, patch) =>
    setProject((prev) =>
      prev
        ? { ...prev, tracks: prev.tracks.map((track) => (track.id === id ? { ...track, ...patch } : track)) }
        : prev
    )

  const patchTrack = (id, patch) =>
    guard(async () => {
      pushHistory()
      await api.patchTrack(id, patch)
      await refresh()
    })

  const addTrack = (kind) =>
    guard(async () => {
      pushHistory()
      const track = await api.createTrack(projectId, kind)
      await refresh()
      selectTrack(track.id)
    })

  const deleteTrack = (id) =>
    guard(async () => {
      pushHistory()
      await api.deleteTrack(id)
      if (selectedTrackId === id) setSelectedTrackId(null)
      if (selectedClipTrack?.id === id) setSelectedId(null)
      await refresh()
    })

  // ------------------------------------------------------------------- markers

  const addMarker = (time) =>
    guard(async () => {
      pushHistory()
      const markers = project.markers || []
      await api.createMarker(projectId, {
        time: Math.max(0, time),
        label: `Marker ${markers.length + 1}`,
        color: MARKER_COLORS[markers.length % MARKER_COLORS.length],
      })
      await refresh()
    })

  const patchMarker = (id, patch) =>
    guard(async () => {
      pushHistory()
      await api.patchMarker(id, patch)
      await refresh()
    })

  const deleteMarker = (id) =>
    guard(async () => {
      pushHistory()
      await api.deleteMarker(id)
      await refresh()
    })

  // -------------------------------------------------------------------- assets

  const addAsset = (assetId, trackId, atTime) =>
    guard(async () => {
      const asset = assetsById[assetId]
      if (!asset) return
      const wanted = asset.kind === 'audio' ? 'audio' : 'video'
      let current = projectRef.current
      let track = trackId ? current.tracks.find((row) => row.id === trackId) : null
      if (!track || track.kind !== wanted) {
        track =
          current.tracks
            .filter((row) => row.kind === wanted)
            .sort((a, b) => (a.position || 0) - (b.position || 0))[0] || null
      }
      pushHistory()
      if (!track) {
        await api.createTrack(projectId, wanted)
        current = await api.getProject(projectId)
        commitProjectState(current)
        track = current.tracks
          .filter((row) => row.kind === wanted)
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
        transform: { ...DEFAULT_TRANSFORM },
      })
      await refresh()
      selectClip(clip.id, clip.track_id)
    })

  const addText = () =>
    guard(async () => {
      let current = projectRef.current
      let track =
        current.tracks
          .filter((row) => row.kind === 'text')
          .sort((a, b) => (a.position || 0) - (b.position || 0))[0] || null
      pushHistory()
      if (!track) {
        await api.createTrack(projectId, 'text')
        current = await api.getProject(projectId)
        commitProjectState(current)
        track = current.tracks
          .filter((row) => row.kind === 'text')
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
      selectClip(clip.id, clip.track_id)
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

  // ------------------------------------------------------------------ shortcuts

  useEffect(() => {
    const onKey = (event) => {
      const tag = (event.target.tagName || '').toLowerCase()
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || event.target.isContentEditable) return
      const meta = event.metaKey || event.ctrlKey

      if (meta && event.key.toLowerCase() === 'z') {
        event.preventDefault()
        if (event.shiftKey) redo()
        else undo()
        return
      }
      if (meta && event.key.toLowerCase() === 'y') {
        event.preventDefault()
        redo()
        return
      }
      if (event.code === 'Space') {
        event.preventDefault()
        engine.toggle()
      } else if (event.key === 's' || event.key === 'S') {
        splitSelected()
      } else if (event.key === 'd' || event.key === 'D') {
        if (selectedId) duplicateClip(selectedId)
      } else if (event.key === 'Delete' || event.key === 'Backspace') {
        if (selectedId) {
          event.preventDefault()
          if (event.shiftKey) rippleDelete(selectedId)
          else deleteClip(selectedId)
        }
      } else if (event.key === 'Escape') {
        setSelectedId(null)
        setSelectedTrackId(null)
      } else if (event.key === 'm' || event.key === 'M') {
        addMarker(engine.playhead)
      } else if (event.key === 'i' || event.key === 'I') {
        setIn(engine.playhead)
      } else if (event.key === 'o' || event.key === 'O') {
        setOut(engine.playhead)
      } else if (event.key === 'v' || event.key === 'V') {
        setTool('select')
      } else if (event.key === 'c' || event.key === 'C') {
        setTool('razor')
      } else if (event.key === 'n' || event.key === 'N') {
        setSnapEnabled((value) => !value)
      } else if (event.key === 'l' || event.key === 'L') {
        setLoop((value) => !value)
      } else if (event.key === 'ArrowLeft') {
        event.preventDefault()
        engine.seek(engine.playhead - (event.shiftKey ? 1 : 1 / (project.fps || 30)))
      } else if (event.key === 'ArrowRight') {
        event.preventDefault()
        engine.seek(engine.playhead + (event.shiftKey ? 1 : 1 / (project.fps || 30)))
      } else if (event.key === 'Home') {
        engine.seek(0)
      } else if (event.key === 'End') {
        engine.seek(total)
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

  const history = historyRef.current
  void historyVersion

  return (
    <div className="app">
      <TopBar
        project={project}
        render={render}
        onExport={exportProject}
        onRename={(name) => patchProject({ name })}
        onUndo={undo}
        onRedo={redo}
        canUndo={history.past.length > 0}
        canRedo={history.future.length > 0}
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
          loop={loop}
          onToggle={engine.toggle}
          onSeek={engine.seek}
          onToggleLoop={() => setLoop((value) => !value)}
        />
        <Inspector
          project={project}
          tracks={tracks}
          clip={selectedClip}
          track={selectedClip ? selectedClipTrack : selectedTrack}
          asset={selectedClip?.asset_id ? assetsById[selectedClip.asset_id] : null}
          playhead={engine.playhead}
          onPreviewClip={previewClip}
          onPatchClip={patchClip}
          onPreviewTrack={previewTrack}
          onPatchTrack={patchTrack}
          onDeleteTrack={deleteTrack}
          onPatchProject={patchProject}
          onSetIn={setIn}
          onSetOut={setOut}
          onClearRange={clearRange}
          onAddMarker={addMarker}
          onPatchMarker={patchMarker}
          onDeleteMarker={deleteMarker}
          onSeek={engine.seek}
        />
      </div>

      <Timeline
        tracks={displayTracks(tracks)}
        assetsById={assetsById}
        total={total}
        playhead={engine.playhead}
        pps={zoom}
        fps={project.fps}
        selectedId={selectedId}
        selectedTrackId={selectedTrackId}
        tool={tool}
        snapEnabled={snapEnabled}
        markers={project.markers || []}
        inPoint={range.start}
        outPoint={range.stop}
        onSeek={engine.seek}
        onSelectClip={selectClip}
        onSelectTrack={selectTrack}
        onPatchClip={patchClip}
        onPatchTrack={patchTrack}
        onDeleteClip={deleteClip}
        onRippleDelete={rippleDelete}
        onDuplicateClip={duplicateClip}
        onReverseClip={reverseClip}
        onSplitAt={splitClipAt}
        onSlideClip={slideClip}
        onAddTrack={addTrack}
        onDeleteTrack={deleteTrack}
        onDropAsset={addAsset}
        onZoom={changeZoom}
        onToggleSnap={() => setSnapEnabled((value) => !value)}
        onSetTool={setTool}
        onAddMarker={addMarker}
        onSetIn={setIn}
        onSetOut={setOut}
        onClearRange={clearRange}
      />
    </div>
  )
}
