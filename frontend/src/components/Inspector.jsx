import ClipInspector from './inspector/ClipInspector'
import SequenceInspector from './inspector/SequenceInspector'
import TrackInspector from './inspector/TrackInspector'

export default function Inspector({
  project,
  tracks,
  clip,
  track,
  asset,
  playhead,
  onPreviewClip,
  onPatchClip,
  onPreviewTrack,
  onPatchTrack,
  onDeleteTrack,
  onPatchProject,
  onSetIn,
  onSetOut,
  onClearRange,
  onAddMarker,
  onPatchMarker,
  onDeleteMarker,
  onSeek,
}) {
  return (
    <aside className="inspector">
      <div className="panel-head">
        <h2>Inspector</h2>
      </div>

      <div className="inspector-body">
        {clip ? (
          <ClipInspector
            clip={clip}
            asset={asset}
            playhead={playhead}
            onPreview={(patch) => onPreviewClip(clip.id, patch)}
            onPatch={(patch) => onPatchClip(clip.id, patch)}
          />
        ) : track ? (
          <TrackInspector
            track={track}
            onPreview={(patch) => onPreviewTrack(track.id, patch)}
            onPatch={(patch) => onPatchTrack(track.id, patch)}
            onDelete={() => onDeleteTrack(track.id)}
          />
        ) : (
          <SequenceInspector
            project={project}
            tracks={tracks}
            playhead={playhead}
            onPatchProject={onPatchProject}
            onSetIn={onSetIn}
            onSetOut={onSetOut}
            onClearRange={onClearRange}
            onAddMarker={onAddMarker}
            onPatchMarker={onPatchMarker}
            onDeleteMarker={onDeleteMarker}
            onSeek={onSeek}
          />
        )}
      </div>
    </aside>
  )
}
