import { useEffect, useRef, useState } from 'react'
import { STAGE_LABELS } from '../../shared/processing'
import { MODE_LABELS, type Song } from '../../shared/types'
import { effectiveMode } from '../../shared/project'
import { playSong } from '../audio/sync'
import { importViaDialog } from '../actions'
import { attempt, player, readPref, toast, useStore, writePref } from '../state/store'
import { Button, Icon, InlineEdit, Menu, Slider, formatTime, type MenuItem } from './ui'
import { formatDuration } from '../../shared/practice'
import { canExportTrack, EXPORT_TRACKS } from '../../shared/exporting'
import { openExport } from './ExportDialog'
import { useWaveform, Waveform } from './Waveform'
import { revealLabel } from '../platform'

/**
 * Separation status, shown only when there's something to say: progress,
 * waiting, problems. A ready song shows nothing (its mode buttons say it),
 * or a small warning icon when separation left a note (e.g. very little bass).
 */
export function StatusChip({ song }: { song: Song }) {
  if (song.source.missing && song.separation.status !== 'ready')
    return (
      <span className="chip chip-danger" title={`Not found at ${song.source.path}`}>
        <Icon name="alert" size={12} /> File missing
      </span>
    )
  const sep = song.separation
  switch (sep.status) {
    case 'ready':
      return sep.warning ? (
        <span className="status-note" title={sep.warning} aria-label={sep.warning}>
          <Icon name="alert" size={14} />
        </span>
      ) : null
    case 'processing':
      return (
        <span className="chip chip-busy" title={`${STAGE_LABELS[sep.stage ?? ''] ?? 'Separating'} with ${sep.model}`}>
          <span className="spinner" /> {Math.round(sep.progress * 100)}%
        </span>
      )
    case 'queued':
      return <span className="chip chip-muted">Waiting</span>
    case 'pending':
      return <span className="chip chip-muted">Preparing</span>
    case 'failed':
      return (
        <span className="chip chip-danger" title={sep.error}>
          <Icon name="alert" size={12} /> Failed
        </span>
      )
    case 'cancelled':
      return <span className="chip chip-muted">Cancelled</span>
    case 'unavailable':
      return (
        <span className="chip chip-muted" title={sep.error}>
          No separation
        </span>
      )
  }
}

function SongRow({ song, index, selected, dropSide, dragged, onDragStart }: {
  song: Song
  index: number
  selected: boolean
  /** Where the dragged song would land, if next to this row */
  dropSide: 'above' | 'below' | null
  dragged: boolean
  onDragStart: (id: string) => void
}) {
  const playing = useStore((s) => s.player.playing && s.player.songId === song.id)
  const wave = useWaveform(song.source.missing && !song.playbackProxy ? null : song.id, 'original', song.source.hash)
  const [renaming, setRenaming] = useState<'title' | 'artist' | null>(null)
  const [menuAt, setMenuAt] = useState<{ x: number; y: number } | null>(null)
  const sep = song.separation
  const mode = effectiveMode(song)
  const api = window.nota.songs

  const menu: (MenuItem | 'separator')[] = [
    ...(sep.status === 'failed' || sep.status === 'cancelled' || sep.status === 'unavailable'
      ? [{ label: 'Retry separation', icon: 'refresh' as const, onSelect: () => void attempt(() => api.retry(song.id)) }]
      : []),
    ...(sep.status === 'queued' || sep.status === 'processing'
      ? [{ label: 'Cancel separation', icon: 'x' as const, onSelect: () => void attempt(() => api.cancel(song.id)) }]
      : []),
    ...(sep.status === 'ready'
      ? [{ label: 'Separate again', icon: 'refresh' as const, onSelect: () => void attempt(() => api.retry(song.id)) }]
      : []),
    { label: song.source.missing ? 'Relink file…' : 'Replace file…', icon: 'link', onSelect: () => void relink(song.id) },
    { label: 'Rename…', icon: 'edit', onSelect: () => setRenaming('title') },
    { label: song.artist ? 'Edit artist…' : 'Add artist…', icon: 'edit', onSelect: () => setRenaming('artist') },
    { label: revealLabel, icon: 'folder', disabled: song.source.missing, onSelect: () => void attempt(() => api.reveal(song.id)) },
    'separator',
    { label: 'Export…', icon: 'download', disabled: !EXPORT_TRACKS.some((t) => canExportTrack(song, t.value)), onSelect: () => openExport(song.id) },
    'separator',
    { label: 'Remove from playlist', icon: 'trash', danger: true, onSelect: () => void attempt(() => api.remove(song.id)) }
  ]

  return (
    <div
      className={`song${selected ? ' is-selected' : ''}${dropSide ? ` drop-${dropSide}` : ''}${dragged ? ' is-dragged' : ''}`}
      onClick={() => !selected && void attempt(() => api.select(song.id))}
      onContextMenu={(e) => {
        if ((e.target as HTMLElement).closest('input, textarea')) return
        e.preventDefault()
        setMenuAt({ x: e.clientX, y: e.clientY })
        if (!selected) void attempt(() => api.select(song.id))
      }}
    >
      <span
        className="song-grip"
        draggable
        title="Drag to reorder"
        onDragStart={(e) => {
          e.dataTransfer.setData(SONG_DRAG, song.id)
          e.dataTransfer.effectAllowed = 'move'
          const row = (e.currentTarget as HTMLElement).closest('.song')
          if (row) e.dataTransfer.setDragImage(row, 20, 20)
          onDragStart(song.id)
        }}
      >
        <Icon name="grip" size={14} />
      </span>
      <span className="song-index">{index + 1}</span>
      <button
        type="button"
        className={`song-play${playing ? ' is-playing' : ''}`}
        title={playing ? 'Pause (Space)' : 'Play'}
        onClick={(e) => {
          e.stopPropagation()
          playSong(song.id)
        }}
      >
        <Icon name={playing ? 'pause' : 'play'} size={14} />
      </button>
      <div className="song-meta">
        <div className="song-title">
          <InlineEdit
            trigger={selected ? 'click' : 'dblclick'}
            value={song.title}
            placeholder="Title"
            editing={renaming === 'title'}
            onEditingChange={(on) => setRenaming(on ? 'title' : null)}
            onCommit={(title) => title && title !== song.title && void attempt(() => api.update(song.id, { title }))}
          />
        </div>
        <div className="song-sub">
          {(song.artist || renaming === 'artist') && (
            <InlineEdit
              className="song-artist"
              trigger={selected ? 'click' : 'dblclick'}
              value={song.artist ?? ''}
              placeholder="Artist"
              editing={renaming === 'artist'}
              onEditingChange={(on) => setRenaming(on ? 'artist' : null)}
              onCommit={(artist) => artist !== (song.artist ?? '') && void attempt(() => api.update(song.id, { artist: artist || null }))}
            />
          )}
          <span className="song-duration">{formatTime(song.durationSec)}</span>
          {song.speed !== 1 && <span className="song-tag">{Math.round(song.speed * 100)}%</span>}
          {(song.pitch.semitones !== 0 || song.pitch.cents !== 0) && <span className="song-tag" title="Key changed">{formatPitch(song.pitch)}</span>}
          {song.loop?.enabled && <span className="song-tag">Loop</span>}
          {song.cuts.length > 0 && (
            <span className="song-tag" title="Parts cut out: playback skips them">
              {song.cuts.length} {song.cuts.length === 1 ? 'cut' : 'cuts'}
            </span>
          )}
        </div>
      </div>
      <div className="song-wave">
        <Waveform
          compact
          dim={!selected}
          wave={wave}
          duration={song.durationSec}
          getPosition={selected ? () => player.currentTime : null}
          loop={song.loop}
          cuts={song.cuts}
          onSeek={(t) => {
            if (selected) player.seek(t)
            else void attempt(() => api.update(song.id, { position: t })).then(() => api.select(song.id))
          }}
        />
      </div>
      {/* Which mode the song plays in; it's chosen in the deck (or with 1, 2, 3). */}
      <span className="song-mode">{mode ? MODE_LABELS[mode] : ''}</span>
      <div className="song-status">
        <StatusChip song={song} />
        {song.source.missing && (
          <Button size="sm" variant="ghost" onClick={(e) => (e.stopPropagation(), void relink(song.id))}>
            Relink
          </Button>
        )}
        {(sep.status === 'failed' || sep.status === 'cancelled') && !song.source.missing && (
          <Button size="sm" variant="ghost" icon="refresh" title="Retry separation" onClick={(e) => (e.stopPropagation(), void attempt(() => api.retry(song.id)))} />
        )}
      </div>
      <div className="song-volume" title={`This song's volume: ${volumeDb(song.volume)}`} onClick={(e) => e.stopPropagation()}>
        <Icon name="speaker" size={14} />
        <Slider value={song.volume} min={0} max={1.5} title={`This song's volume: ${volumeDb(song.volume)}`} onChange={(v) => void api.update(song.id, { volume: v })} />
        <span className="song-volume-db">{volumeDb(song.volume)}</span>
      </div>
      <div onClick={(e) => e.stopPropagation()}>
        <Menu trigger={() => <Button size="sm" variant="ghost" icon="more" title="Song options (or right-click the song)" />} items={menu} at={menuAt} />
      </div>
    </div>
  )
}

/** A song's volume (linear, 1 = as recorded) in dB. */
function volumeDb(v: number) {
  if (v <= 0) return '−∞ dB'
  const db = Math.round(200 * Math.log10(v)) / 10
  return `${db > 0 ? '+' : db < 0 ? '−' : ''}${Math.abs(db).toFixed(1)} dB`
}

/** "+2 st", "−1 st +20 ¢", "+15 ¢" */
function formatPitch({ semitones, cents }: Song['pitch']) {
  const signed = (n: number, unit: string) => `${n > 0 ? '+' : '−'}${Math.abs(n)} ${unit}`
  return [semitones && signed(semitones, 'st'), cents && signed(cents, '¢')].filter(Boolean).join(' ')
}

const SONG_DRAG = 'application/x-nota-song'

/** How close to the list's top or bottom edge (px) a dragged song starts scrolling it, and how fast at most (px a frame). */
const SCROLL_ZONE = 56
const SCROLL_MAX = 18

/** Stands in for a song id while files from outside are dragged over the window. */
const FILES = '\u0000files'

/** The playlist's rows, while it shows songs */
let rowsEl: HTMLDivElement | null = null

/** The gap (0 = before the first song, n = after the last) nearest to a pointer height. */
function gapAt(rows: HTMLElement, clientY: number) {
  const songs = rows.querySelectorAll<HTMLElement>(':scope > .song')
  for (let i = 0; i < songs.length; i++) {
    const r = songs[i].getBoundingClientRect()
    if (clientY < r.top + r.height / 2) return i
  }
  return songs.length
}

/** The gap a drop at this point lands in, or null when the point isn't over the playlist's rows. */
export function playlistGap(clientX: number, clientY: number): number | null {
  if (!rowsEl) return null
  const r = rowsEl.getBoundingClientRect()
  if (clientX < r.left || clientX > r.right || clientY < r.top || clientY > r.bottom) return null
  return gapAt(rowsEl, clientY)
}

/**
 * Dragging a song by its grip, or audio files in from outside: the list shows
 * the gap they would land in, wherever the pointer is over the list (between
 * rows, or the space below them for the end), and scrolls while the pointer
 * is near or past its top or bottom edge. Dropped files are imported by the
 * window's file drop (App), which asks playlistGap where.
 */
function useListDrag(songs: Song[]) {
  const [dragging, setDragging] = useState<string | null>(null)
  const [gap, setGap] = useState<number | null>(null)
  const live = useRef({ songs, y: null as number | null, x: null as number | null })
  live.current.songs = songs

  // Files dragged over the window, counted in and out like App's file drop does.
  useEffect(() => {
    let depth = 0
    const hasFiles = (e: DragEvent) => !!e.dataTransfer?.types.includes('Files')
    const stop = () => {
      setDragging((d) => (d === FILES ? null : d))
      setGap(null)
    }
    const enter = (e: DragEvent) => {
      if (hasFiles(e) && depth++ === 0) setDragging(FILES)
    }
    const leave = (e: DragEvent) => {
      if (!hasFiles(e)) return
      depth = Math.max(0, depth - 1)
      if (depth === 0) stop()
    }
    const drop = (e: DragEvent) => {
      if (!hasFiles(e)) return
      depth = 0
      stop()
    }
    window.addEventListener('dragenter', enter)
    window.addEventListener('dragleave', leave)
    window.addEventListener('drop', drop)
    return () => {
      window.removeEventListener('dragenter', enter)
      window.removeEventListener('dragleave', leave)
      window.removeEventListener('drop', drop)
    }
  }, [])

  useEffect(() => {
    if (!dragging) return
    const state = live.current
    /** Where the pointer is against the list: the gap it's over, and how far to scroll (px, + is down). */
    const measure = () => {
      const rows = rowsEl
      const { x, y } = state
      if (!rows || x === null || y === null) return { gap: null, scroll: 0 }
      const r = rows.getBoundingClientRect()
      if (x < r.left || x > r.right) return { gap: null, scroll: 0 }
      const zone = Math.min(SCROLL_ZONE, r.height / 4)
      // Faster the deeper into the zone, full speed once past the edge.
      const step = (depth: number) => Math.max(1, Math.round(SCROLL_MAX * Math.min(1, depth / zone) ** 2))
      return {
        gap: y >= r.top && y <= r.bottom ? gapAt(rows, y) : null,
        scroll: y < r.top + zone ? -step(r.top + zone - y) : y > r.bottom - zone ? step(y - (r.bottom - zone)) : 0
      }
    }
    const track = (e: DragEvent) => {
      state.x = e.clientX
      state.y = e.clientY
      setGap(measure().gap)
    }
    // Leaving the window: stop scrolling until the pointer comes back.
    const leave = (e: DragEvent) => {
      if (!e.relatedTarget) state.x = state.y = null
    }
    const end = () => {
      setDragging(null)
      setGap(null)
    }
    let frame = requestAnimationFrame(function tick() {
      const rows = rowsEl
      const { scroll } = measure()
      if (rows && scroll) {
        const was = rows.scrollTop
        rows.scrollTop += scroll
        // The rows move under a still pointer, so the gap is worked out again.
        if (rows.scrollTop !== was) setGap(measure().gap)
      }
      frame = requestAnimationFrame(tick)
    })
    window.addEventListener('dragover', track, true)
    window.addEventListener('dragleave', leave, true)
    window.addEventListener('dragend', end, true)
    window.addEventListener('drop', end, true)
    return () => {
      cancelAnimationFrame(frame)
      state.x = state.y = null
      window.removeEventListener('dragover', track, true)
      window.removeEventListener('dragleave', leave, true)
      window.removeEventListener('dragend', end, true)
      window.removeEventListener('drop', end, true)
    }
  }, [dragging])

  const from = dragging ? songs.findIndex((s) => s.id === dragging) : -1
  // Dropping a song right next to where it already is changes nothing, so there's no line for it.
  const shownGap = gap === null ? null : dragging === FILES ? gap : from >= 0 && gap !== from && gap !== from + 1 ? gap : null

  return {
    dragging,
    /** Which side of row `index` shows the drop line, if any */
    dropSide(index: number): 'above' | 'below' | null {
      if (shownGap === null) return null
      if (shownGap === index) return 'above'
      if (shownGap === songs.length && index === songs.length - 1) return 'below'
      return null
    },
    start: (id: string) => setDragging(id),
    listProps: {
      onDragOver(e: React.DragEvent<HTMLDivElement>) {
        if (!e.dataTransfer.types.includes(SONG_DRAG)) return
        e.preventDefault()
        e.dataTransfer.dropEffect = 'move'
      },
      onDrop(e: React.DragEvent<HTMLDivElement>) {
        if (!e.dataTransfer.types.includes(SONG_DRAG)) return
        e.preventDefault()
        const id = e.dataTransfer.getData(SONG_DRAG) || dragging
        const list = live.current.songs
        const fromIndex = list.findIndex((s) => s.id === id)
        setDragging(null)
        setGap(null)
        if (!id || fromIndex < 0) return
        const to = gapAt(e.currentTarget, e.clientY)
        const target = to > fromIndex ? to - 1 : to
        if (target !== fromIndex) void attempt(() => window.nota.songs.move(id, target))
      }
    }
  }
}

async function relink(id: string) {
  const outcome = await attempt(() => window.nota.songs.relink(id), 'Relink failed')
  if (outcome === 'relinked') toast('File relinked', 'success')
}

export function Playlist() {
  const project = useStore((s) => s.snapshot!.project!)
  const importing = useStore((s) => s.importing)
  const songs = project.songs
  const drag = useListDrag(songs)
  const ready = songs.filter((s) => s.separation.status === 'ready').length
  const totalSec = songs.reduce((sum, s) => sum + s.durationSec, 0)

  // The first time songs go into an empty project, one line on the keys that matter most (once ever).
  const count = songs.length
  const hadSongs = useRef(count > 0)
  useEffect(() => {
    if (!hadSongs.current && count > 0 && !readPref('tipFirstSongs', false)) {
      writePref('tipFirstSongs', true)
      toast('Tip: once a song is separated, press 2 for Bass Solo, 3 for Play Along, and L to loop the part you’re working on.', 'info', 10000)
    }
    hadSongs.current = count > 0
  }, [count])

  if (songs.length === 0)
    return (
      <div className="playlist-empty">
        <div className="dropzone">
          <Icon name="music" size={28} />
          <h2>Add the songs you want to practice</h2>
          <p>Drop audio files here, or pick them from disk. Each song is split into an isolated bass part and a backing track without bass, in the background.</p>
          <Button variant="primary" icon="import" onClick={() => void importViaDialog()}>
            Import songs…
          </Button>
          <span className="dropzone-formats">MP3, WAV, FLAC, AIFF, M4A, OGG</span>
          {importing && (
            <span className="dropzone-formats">
              Importing {importing.done} of {importing.total}…
            </span>
          )}
        </div>
      </div>
    )

  return (
    <div className="playlist">
      <div className="playlist-head">
        <h2>Playlist</h2>
        <span className="playlist-count">
          {songs.length} {songs.length === 1 ? 'song' : 'songs'} · {formatDuration(totalSec)} · {ready} separated
        </span>
        {importing && (
          <span className="playlist-count">
            <span className="spinner" /> Importing {importing.done} of {importing.total}
          </span>
        )}
        <div className="spacer" />
      </div>
      <div className="playlist-rows" ref={(el) => void (rowsEl = el)} {...drag.listProps}>
        {songs.map((song, i) => (
          <SongRow
            key={song.id}
            song={song}
            index={i}
            selected={song.id === project.selectedSongId}
            dropSide={drag.dropSide(i)}
            dragged={drag.dragging === song.id}
            onDragStart={drag.start}
          />
        ))}
        {/* Files can be dropped anywhere on the window; this says so where there's room. */}
        <div className="playlist-drop">
          <Icon name="music" size={14} />
          <span>Drop more songs here, or</span>
          <Button size="sm" variant="ghost" icon="import" onClick={() => void importViaDialog()}>
            Import…
          </Button>
        </div>
      </div>
    </div>
  )
}
